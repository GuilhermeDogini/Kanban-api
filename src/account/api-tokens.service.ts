import { Injectable } from '@nestjs/common';
import type { ApiTokenInfo, CreatedApiToken } from '@kanban/contract';
import type { AuthContext, AuthUser } from '../auth/auth.types';
import { randomToken, sha256 } from '../auth/crypto';
import { API_TOKEN_PREFIX } from '../auth/session.service';
import { bad, forbidden, notFound } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import type { ApiToken } from '../generated/prisma/client';

export const MAX_TOKENS_PER_USER = 20;
const VISIBLE_PREFIX_LENGTH = 10;

const toInfo = (t: Pick<ApiToken, 'id' | 'name' | 'prefix' | 'createdAt' | 'lastUsedAt'>): ApiTokenInfo => ({
  id: t.id,
  name: t.name,
  prefix: t.prefix,
  createdAt: t.createdAt.toISOString(),
  lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
});

/** Tokens pessoais para a CLI e scripts. O token inteiro só aparece na criação. */
@Injectable()
export class ApiTokensService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: AuthUser): Promise<ApiTokenInfo[]> {
    const rows = await this.prisma.apiToken.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      select: { id: true, name: true, prefix: true, createdAt: true, lastUsedAt: true },
    });
    return rows.map(toInfo);
  }

  async create(auth: AuthContext, name: string): Promise<CreatedApiToken> {
    // Um token vazado não pode se multiplicar: token novo só pelo navegador.
    if (auth.via !== 'session') throw forbidden('crie tokens pela interface, logado no navegador');
    const trimmed = name.trim();
    if (!trimmed) throw bad('informe um nome para o token');
    const count = await this.prisma.apiToken.count({ where: { userId: auth.user.id } });
    if (count >= MAX_TOKENS_PER_USER) throw bad(`limite de ${MAX_TOKENS_PER_USER} tokens por conta — revogue algum antes`);
    const token = randomToken(API_TOKEN_PREFIX);
    const row = await this.prisma.apiToken.create({
      data: { userId: auth.user.id, name: trimmed, prefix: token.slice(0, VISIBLE_PREFIX_LENGTH), tokenHash: sha256(token) },
    });
    return { ...toInfo(row), token };
  }

  async revoke(user: AuthUser, tokenId: string): Promise<{ ok: true }> {
    const { count } = await this.prisma.apiToken.deleteMany({ where: { id: tokenId, userId: user.id } });
    if (count === 0) throw notFound('token não encontrado');
    return { ok: true };
  }
}
