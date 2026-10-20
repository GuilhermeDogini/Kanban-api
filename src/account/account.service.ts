import { Injectable } from '@nestjs/common';
import type { AccountInput, Me, PasswordChangeInput, SessionInfo } from '@kanban/contract';
import { AccessService } from '../access/access.service';
import type { AuthContext, AuthUser } from '../auth/auth.types';
import { hashPassword, passwordProblem, verifyPassword } from '../auth/crypto';
import { bad, notFound, unauthorized } from '../common/errors';
import { normalizeEmail } from '../common/text';
import { EventsService } from '../events/events.service';
import { PrismaService } from '../prisma/prisma.service';
import { ensureEmailFree, toMe, withEmailConflict } from './users';

/** Perfil, senha e sessões de quem está logado. */
@Injectable()
export class AccountService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly access: AccessService,
  ) {}

  async update(me: AuthUser, input: AccountInput): Promise<Me> {
    const data: { name?: string; email?: string } = {};
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name) throw bad('o nome não pode ficar vazio');
      data.name = name;
    }
    if (input.email !== undefined) data.email = normalizeEmail(input.email);
    if (data.name === undefined && data.email === undefined) return toMe(me);

    const user = await withEmailConflict(async () => {
      if (data.email !== undefined) await ensureEmailFree(this.prisma, data.email, me.id);
      return this.prisma.user.update({ where: { id: me.id }, data });
    });
    const projectIds = await this.access.visibleProjectIds(me.id);
    this.events.changed({ userIds: [me.id], projectIds });
    return toMe(user);
  }

  /** Troca a senha e encerra as outras sessões; a atual continua valendo. */
  async changePassword(auth: AuthContext, input: PasswordChangeInput): Promise<{ ok: true }> {
    const user = await this.prisma.user.findUnique({ where: { id: auth.user.id }, select: { passwordHash: true } });
    if (!user) throw unauthorized();
    // 400 e não 401: a interface trata 401 como "sessão caiu" e desloga.
    if (!user.passwordHash || !(await verifyPassword(input.currentPassword, user.passwordHash))) {
      throw bad('a senha atual está incorreta');
    }
    const problem = passwordProblem(input.newPassword);
    if (problem) throw bad(problem);
    const passwordHash = await hashPassword(input.newPassword);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: auth.user.id }, data: { passwordHash } }),
      this.prisma.session.deleteMany({ where: { userId: auth.user.id, ...this.exceptCurrent(auth) } }),
    ]);
    return { ok: true };
  }

  async listSessions(auth: AuthContext): Promise<SessionInfo[]> {
    const rows = await this.prisma.session.findMany({
      where: { userId: auth.user.id, expiresAt: { gt: new Date() } },
      orderBy: { lastSeenAt: 'desc' },
      select: { id: true, createdAt: true, lastSeenAt: true, userAgent: true },
    });
    return rows.map((s) => ({
      id: s.id,
      createdAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
      userAgent: s.userAgent,
      current: s.id === auth.sessionId,
    }));
  }

  /** Encerra uma sessão própria; devolve true se era a sessão atual (o cookie deve sair também). */
  async endSession(auth: AuthContext, sessionId: string): Promise<boolean> {
    const { count } = await this.prisma.session.deleteMany({ where: { id: sessionId, userId: auth.user.id } });
    if (count === 0) throw notFound('sessão não encontrada');
    return sessionId === auth.sessionId;
  }

  async endOtherSessions(auth: AuthContext): Promise<{ ok: true; ended: number }> {
    const { count } = await this.prisma.session.deleteMany({ where: { userId: auth.user.id, ...this.exceptCurrent(auth) } });
    return { ok: true, ended: count };
  }

  private exceptCurrent(auth: AuthContext): { NOT?: { id: string } } {
    return auth.sessionId ? { NOT: { id: auth.sessionId } } : {};
  }
}
