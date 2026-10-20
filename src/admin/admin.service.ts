import { Injectable } from '@nestjs/common';
import type { ActivationLink, AdminUser, CreateUserInput, CreatedUser, UpdateUserInput, UserStatus } from '@kanban/contract';
import { ensureEmailFree, toAdminUser, withEmailConflict } from '../account/users';
import { ActivationService } from '../auth/activation.service';
import type { AuthUser } from '../auth/auth.types';
import { bad, notFound } from '../common/errors';
import { normalizeEmail } from '../common/text';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import type { Prisma } from '../generated/prisma/client';

export const LAST_SYSTEM_ADMIN = 'o sistema precisa de pelo menos um admin ativo';
export const NOT_ACTIVATED = 'essa conta ainda não foi ativada — gere um link de ativação';
const USER_NOT_FOUND = 'conta não encontrada';
const WITH_PROJECT_COUNT = { _count: { select: { memberships: true } } } as const;

/** Gestão de contas pelo admin do sistema. */
@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly activation: ActivationService,
    private readonly events: EventsService,
  ) {}

  async list(): Promise<AdminUser[]> {
    const rows = await this.prisma.user.findMany({ orderBy: { createdAt: 'asc' }, include: WITH_PROJECT_COUNT });
    return rows.map((u) => toAdminUser(u, u._count.memberships));
  }

  async create(actor: AuthUser, input: CreateUserInput): Promise<CreatedUser> {
    const name = input.name.trim();
    if (!name) throw bad('informe o nome da pessoa');
    const email = normalizeEmail(input.email);
    const result = await withEmailConflict(() =>
      this.prisma.$transaction(async (tx) => {
        await ensureEmailFree(tx, email);
        const user = await tx.user.create({ data: { name, email, systemRole: input.systemRole ?? 'user', status: 'pending' } });
        const activation = await this.activation.create(user.id, actor.id, tx);
        return { user: toAdminUser(user, 0), activation };
      }),
    );
    this.events.changed({ userIds: [actor.id, result.user.id] });
    return result;
  }

  async update(actor: AuthUser, userId: string, input: UpdateUserInput): Promise<AdminUser> {
    const isSelf = userId === actor.id;
    if (isSelf && input.status === 'disabled') throw bad('você não pode desativar a própria conta');
    if (isSelf && input.systemRole === 'user') throw bad('você não pode tirar o próprio acesso de admin');

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lockAdmins(tx);
      const target = await tx.user.findUnique({ where: { id: userId } });
      if (!target) throw notFound(USER_NOT_FOUND);

      const status = this.nextStatus(target, input.status);
      const systemRole = input.systemRole ?? target.systemRole;
      const wasActiveAdmin = target.systemRole === 'admin' && target.status === 'active';
      const staysActiveAdmin = systemRole === 'admin' && status === 'active';
      if (wasActiveAdmin && !staysActiveAdmin) {
        const others = await tx.user.count({ where: { systemRole: 'admin', status: 'active', NOT: { id: userId } } });
        if (others === 0) throw bad(LAST_SYSTEM_ADMIN);
      }

      const user = await tx.user.update({
        where: { id: userId },
        data: { name: input.name?.trim() || undefined, systemRole, status },
        include: WITH_PROJECT_COUNT,
      });
      if (status === 'disabled' && target.status !== 'disabled') {
        await tx.session.deleteMany({ where: { userId } });
        await tx.apiToken.deleteMany({ where: { userId } });
        await tx.activationToken.deleteMany({ where: { userId, usedAt: null } });
      }
      return user;
    });

    const memberships = await this.prisma.projectMember.findMany({ where: { userId }, select: { projectId: true } });
    this.events.changed({ userIds: [userId, actor.id], projectIds: memberships.map((m) => m.projectId) });
    return toAdminUser(updated, updated._count.memberships);
  }

  /** Convite (conta pendente) ou redefinição de senha (conta ativa). */
  async activationLink(actor: AuthUser, userId: string): Promise<ActivationLink> {
    const target = await this.prisma.user.findUnique({ where: { id: userId }, select: { status: true } });
    if (!target) throw notFound(USER_NOT_FOUND);
    if (target.status === 'disabled') throw bad('essa conta está desativada — reative antes de gerar o link');
    return this.activation.create(userId, actor.id);
  }

  /**
   * 'active' exige senha definida. Conta desativada que nunca foi ativada volta
   * a 'pending' (convite); conta pendente continua pendente e recebe o aviso.
   */
  private nextStatus(target: { status: UserStatus; passwordHash: string | null; email: string | null }, wanted?: 'active' | 'disabled'): UserStatus {
    if (wanted === undefined || wanted === target.status) return target.status;
    if (wanted === 'disabled') return 'disabled';
    if (target.passwordHash && target.email) return 'active';
    if (target.status === 'disabled') return 'pending';
    throw bad(NOT_ACTIVATED);
  }

  /** Serializa mudanças de admins do sistema (evita dois rebaixamentos simultâneos zerarem os admins). */
  private async lockAdmins(tx: Prisma.TransactionClient): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7316001)`;
  }
}
