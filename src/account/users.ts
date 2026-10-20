import type { AdminUser, Me, SystemRole, UserStatus, UserSummary } from '@kanban/contract';
import { conflict } from '../common/errors';
import { Prisma } from '../generated/prisma/client';

export const EMAIL_TAKEN = 'esse e-mail já está em uso';

/** Campos públicos de uma conta — nunca inclui passwordHash. */
export const USER_SUMMARY_SELECT = { id: true, name: true, email: true, status: true } as const;

interface UserLike {
  id: string;
  name: string;
  email: string | null;
  status: UserStatus;
}

export const toUserSummary = (u: UserLike): UserSummary => ({ id: u.id, name: u.name, email: u.email, status: u.status });

export const toMe = (u: UserLike & { systemRole: SystemRole }): Me => ({ ...toUserSummary(u), systemRole: u.systemRole });

export const toAdminUser = (u: UserLike & { systemRole: SystemRole; createdAt: Date }, projectCount: number): AdminUser => ({
  ...toMe(u),
  createdAt: u.createdAt.toISOString(),
  projectCount,
});

export const isUniqueViolation = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/** 409 se o e-mail já pertence a outra conta. */
export async function ensureEmailFree(db: Prisma.TransactionClient, email: string, exceptUserId?: string): Promise<void> {
  const taken = await db.user.findFirst({
    where: { email, ...(exceptUserId ? { NOT: { id: exceptUserId } } : {}) },
    select: { id: true },
  });
  if (taken) throw conflict(EMAIL_TAKEN);
}

/** Traduz a violação de unicidade de e-mail (corrida entre duas requisições) para a mensagem certa. */
export async function withEmailConflict<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict(EMAIL_TAKEN);
    throw err;
  }
}
