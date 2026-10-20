import { Injectable } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { config } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import type { User } from '../generated/prisma/client';
import type { AuthContext, AuthUser } from './auth.types';
import { randomToken, sha256 } from './crypto';

export const SESSION_COOKIE = 'kb_session';
export const API_TOKEN_PREFIX = 'kb_';
const DAY_MS = 86_400_000;
/** Não regrava lastSeenAt a cada requisição: no máximo a cada 5 minutos. */
const TOUCH_INTERVAL_MS = 5 * 60_000;

export function toAuthUser(u: User): AuthUser | null {
  if (u.status !== 'active' || !u.email) return null;
  return { id: u.id, name: u.name, email: u.email, status: u.status, systemRole: u.systemRole };
}

@Injectable()
export class SessionService {
  constructor(private readonly prisma: PrismaService) {}

  private cookieOptions(): CookieOptions {
    return {
      httpOnly: true,
      secure: config.cookieSecure,
      sameSite: 'lax',
      domain: config.cookieDomain,
      path: '/',
    };
  }

  /** Cria a sessão e grava o cookie na resposta. */
  async start(userId: string, req: Request, res: Response): Promise<string> {
    const token = randomToken();
    const expiresAt = new Date(Date.now() + config.sessionDays * DAY_MS);
    const session = await this.prisma.session.create({
      data: { userId, tokenHash: sha256(token), expiresAt, userAgent: req.get('user-agent')?.slice(0, 300) ?? null },
    });
    res.cookie(SESSION_COOKIE, token, { ...this.cookieOptions(), expires: expiresAt });
    return session.id;
  }

  clearCookie(res: Response): void {
    res.clearCookie(SESSION_COOKIE, this.cookieOptions());
  }

  async end(sessionId: string): Promise<void> {
    await this.prisma.session.deleteMany({ where: { id: sessionId } });
  }

  /** Cookie ou Bearer → contexto de autenticação; null se ausente ou inválido. */
  async resolve(req: Request): Promise<AuthContext | null> {
    const header = req.get('authorization');
    if (header?.startsWith('Bearer ')) return this.resolveToken(header.slice(7).trim());
    const cookie: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof cookie === 'string' && cookie) return this.resolveSession(cookie);
    return null;
  }

  private async resolveSession(token: string): Promise<AuthContext | null> {
    const session = await this.prisma.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!session) return null;
    const now = Date.now();
    if (session.expiresAt.getTime() <= now) {
      await this.prisma.session.deleteMany({ where: { id: session.id } });
      return null;
    }
    const user = toAuthUser(session.user);
    if (!user) return null;
    if (now - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
      await this.prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date(now) } });
    }
    return { user, via: 'session', sessionId: session.id };
  }

  private async resolveToken(token: string): Promise<AuthContext | null> {
    if (!token.startsWith(API_TOKEN_PREFIX)) return null;
    const row = await this.prisma.apiToken.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!row) return null;
    const user = toAuthUser(row.user);
    if (!user) return null;
    const now = Date.now();
    if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
      await this.prisma.apiToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date(now) } });
    }
    return { user, via: 'token', sessionId: null };
  }
}
