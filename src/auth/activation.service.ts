import { Injectable } from '@nestjs/common';
import type { ActivateInput, ActivationInfo, ActivationLink } from '@kanban/contract';
import { ensureEmailFree, withEmailConflict } from '../account/users';
import { bad, notFound } from '../common/errors';
import { normalizeEmail } from '../common/text';
import { config } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import type { Prisma, User } from '../generated/prisma/client';
import { hashPassword, passwordProblem, randomToken, sha256 } from './crypto';
import { TOKEN_MAX } from './dto/transforms';

const HOUR_MS = 3_600_000;
export const INVALID_LINK = 'link inválido ou expirado';

/** Endereço completo do link, para mostrar ou mandar à pessoa. */
export const activationUrl = (link: Pick<ActivationLink, 'path'>, appUrl: string = config.appUrl): string => `${appUrl}${link.path}`;

/**
 * Gera um link de uso único (só o hash vai para o banco) e descarta os links
 * anteriores ainda não usados da mesma conta: vale sempre o mais recente.
 * Função solta para o script de importação usar a mesma regra.
 */
export async function issueActivation(
  db: Prisma.TransactionClient,
  userId: string,
  createdById: string | null = null,
  hours: number = config.activationHours,
): Promise<ActivationLink> {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + hours * HOUR_MS);
  await db.activationToken.deleteMany({ where: { userId, usedAt: null } });
  await db.activationToken.create({ data: { userId, createdById, tokenHash: sha256(token), expiresAt } });
  return { userId, token, path: `/#/ativar/${token}`, expiresAt: expiresAt.toISOString() };
}

@Injectable()
export class ActivationService {
  constructor(private readonly prisma: PrismaService) {}

  create(userId: string, createdById: string | null = null, db: Prisma.TransactionClient = this.prisma): Promise<ActivationLink> {
    return issueActivation(db, userId, createdById);
  }

  async info(token: string): Promise<ActivationInfo> {
    const row = await this.findValid(this.prisma, token);
    return { name: row.user.name, email: row.user.email, expiresAt: row.expiresAt.toISOString() };
  }

  /**
   * Consome o link: define nome, e-mail e senha, ativa a conta e derruba as
   * sessões antigas (pode ser uma redefinição de senha).
   */
  async activate(input: ActivateInput): Promise<User> {
    const problem = passwordProblem(input.password);
    if (problem) throw bad(problem);
    const name = input.name.trim();
    if (!name) throw bad('informe seu nome');
    const email = normalizeEmail(input.email);

    // Falha cedo antes do scrypt (caro); a validação vale de verdade dentro da transação.
    await this.findValid(this.prisma, input.token);
    const passwordHash = await hashPassword(input.password);

    return withEmailConflict(() =>
      this.prisma.$transaction(async (tx) => {
        const row = await this.findValid(tx, input.token);
        const claimed = await tx.activationToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
        if (claimed.count !== 1) throw notFound(INVALID_LINK);
        await ensureEmailFree(tx, email, row.userId);
        const user = await tx.user.update({ where: { id: row.userId }, data: { name, email, passwordHash, status: 'active' } });
        await tx.activationToken.deleteMany({ where: { userId: user.id, usedAt: null } });
        await tx.session.deleteMany({ where: { userId: user.id } });
        return user;
      }),
    );
  }

  private async findValid(db: Prisma.TransactionClient, token: string) {
    if (typeof token !== 'string' || !token || token.length > TOKEN_MAX) throw notFound(INVALID_LINK);
    const row = await db.activationToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { user: { select: { id: true, name: true, email: true, status: true } } },
    });
    if (!row || row.usedAt || row.expiresAt.getTime() <= Date.now() || row.user.status === 'disabled') throw notFound(INVALID_LINK);
    return row;
  }
}
