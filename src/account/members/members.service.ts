import { Injectable } from '@nestjs/common';
import type { ActivationLink, AddMemberInput, AddMemberResult, ProjectMember, ProjectRole, UserSummary } from '@kanban/contract';
import { AccessService } from '../../access/access.service';
import { ActivationService } from '../../auth/activation.service';
import type { AuthUser } from '../../auth/auth.types';
import { bad, conflict, forbidden, notFound } from '../../common/errors';
import { normalizeEmail } from '../../common/text';
import { EventsService } from '../../events/events.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { Prisma } from '../../generated/prisma/client';
import { USER_SUMMARY_SELECT, isUniqueViolation, toUserSummary } from '../users';

export interface MemberWithUser extends ProjectMember {
  user: UserSummary;
}

export const LAST_PROJECT_ADMIN = 'o projeto precisa de pelo menos um admin';
const ALREADY_MEMBER = 'essa pessoa já é membro do projeto';
const NOT_MEMBER = 'essa pessoa não é membro do projeto';

/** Membros de um projeto: os admins do projeto gerenciam; qualquer membro pode sair. */
@Injectable()
export class MembersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly activation: ActivationService,
    private readonly events: EventsService,
  ) {}

  async list(user: AuthUser, ref: string): Promise<MemberWithUser[]> {
    const { project } = await this.access.project(user, ref);
    const rows = await this.prisma.projectMember.findMany({
      where: { projectId: project.id },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      include: { user: { select: USER_SUMMARY_SELECT } },
    });
    return rows.map((m) => ({ userId: m.userId, role: m.role, user: toUserSummary(m.user) }));
  }

  async add(actor: AuthUser, ref: string, input: AddMemberInput): Promise<AddMemberResult> {
    const project = await this.access.projectAsAdmin(actor, ref);
    const role: ProjectRole = input.role ?? 'member';
    const hasEmail = typeof input.email === 'string' && input.email.trim() !== '';
    const hasUserId = typeof input.userId === 'string' && input.userId.trim() !== '';
    if (hasEmail === hasUserId) throw bad('informe o e-mail ou o id da pessoa (só um dos dois)');

    const result = await this.translateRace(project.id, input, () =>
      this.prisma.$transaction(async (tx) => {
        let activation: ActivationLink | null = null;
        let target = hasUserId
          ? await tx.user.findUnique({ where: { id: input.userId }, select: USER_SUMMARY_SELECT })
          : await tx.user.findUnique({ where: { email: normalizeEmail(input.email ?? '') }, select: USER_SUMMARY_SELECT });

        if (hasUserId && (!target || target.status === 'disabled')) throw notFound('pessoa não encontrada');
        if (target?.status === 'disabled') throw bad('essa conta está desativada — fale com o administrador do sistema');

        if (!target) {
          const name = input.name?.trim();
          if (!name) throw bad('informe o nome da pessoa');
          target = await tx.user.create({
            data: { name, email: normalizeEmail(input.email ?? ''), status: 'pending' },
            select: USER_SUMMARY_SELECT,
          });
          activation = await this.activation.create(target.id, actor.id, tx);
        }

        const existing = await tx.projectMember.findUnique({ where: { projectId_userId: { projectId: project.id, userId: target.id } } });
        if (existing) throw conflict(ALREADY_MEMBER);
        const member = await tx.projectMember.create({ data: { projectId: project.id, userId: target.id, role } });
        return { member: { userId: member.userId, role: member.role }, user: toUserSummary(target), activation };
      }),
    );

    this.events.changed({ projectIds: [project.id], userIds: [result.user.id] });
    return result;
  }

  async updateRole(actor: AuthUser, ref: string, userId: string, role: ProjectRole): Promise<ProjectMember> {
    const project = await this.access.projectAsAdmin(actor, ref);
    const member = await this.prisma.$transaction(async (tx) => {
      await this.lockProject(tx, project.id);
      const current = await tx.projectMember.findUnique({ where: { projectId_userId: { projectId: project.id, userId } } });
      if (!current) throw notFound(NOT_MEMBER);
      if (current.role === role) return current;
      if (current.role === 'admin') await this.ensureAnotherAdmin(tx, project.id, userId);
      return tx.projectMember.update({ where: { projectId_userId: { projectId: project.id, userId } }, data: { role } });
    });
    this.events.changed({ projectIds: [project.id], userIds: [userId] });
    return { userId: member.userId, role: member.role };
  }

  /** Admin do projeto remove qualquer um; membro comum só remove a si mesmo (sair do projeto). */
  async remove(actor: AuthUser, ref: string, userId: string): Promise<{ ok: true }> {
    const { project, role } = await this.access.project(actor, ref);
    if (userId !== actor.id && role !== 'admin') throw forbidden('só um admin do projeto pode remover outras pessoas');
    await this.prisma.$transaction(async (tx) => {
      await this.lockProject(tx, project.id);
      const current = await tx.projectMember.findUnique({ where: { projectId_userId: { projectId: project.id, userId } } });
      if (!current) throw notFound(NOT_MEMBER);
      if (current.role === 'admin') await this.ensureAnotherAdmin(tx, project.id, userId);
      await tx.projectMember.delete({ where: { projectId_userId: { projectId: project.id, userId } } });
    });
    this.events.changed({ projectIds: [project.id], userIds: [userId] });
    return { ok: true };
  }

  /** Duas inclusões simultâneas da mesma pessoa esbarram numa chave única: devolve a mensagem certa. */
  private async translateRace<T>(projectId: string, input: AddMemberInput, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      const where = input.userId ? { id: input.userId } : { email: normalizeEmail(input.email ?? '') };
      const already = await this.prisma.projectMember.count({ where: { projectId, user: where } });
      throw conflict(already ? ALREADY_MEMBER : 'essa conta acabou de ser criada por outra pessoa — tente de novo');
    }
  }

  /** Serializa mudanças de papel no mesmo projeto: dois admins não se rebaixam ao mesmo tempo. */
  private async lockProject(tx: Prisma.TransactionClient, projectId: string): Promise<void> {
    await tx.$executeRaw`SELECT 1 FROM "Project" WHERE "id" = ${projectId} FOR UPDATE`;
  }

  private async ensureAnotherAdmin(tx: Prisma.TransactionClient, projectId: string, leavingUserId: string): Promise<void> {
    const others = await tx.projectMember.count({ where: { projectId, role: 'admin', NOT: { userId: leavingUserId } } });
    if (others === 0) throw bad(LAST_PROJECT_ADMIN);
  }
}
