import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { config } from '../config';
import { forbidden, unauthorized } from '../common/errors';
import { isOauthClientPath } from '../mcp/oauth-paths';
import { IS_PUBLIC, IS_SYSTEM_ADMIN } from './decorators';
import { SessionService } from './session.service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Origem de quem chamou (Origin, ou o Referer quando o navegador omite o Origin). */
function originOf(req: Request): string | null {
  const origin = req.get('origin');
  if (origin) return origin.replace(/\/+$/, '');
  const referer = req.get('referer');
  if (!referer) return null;
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}

/**
 * Guarda global. Toda rota exige login, exceto as marcadas com @Public().
 *
 * CSRF: o cookie é SameSite=Lax, e além disso qualquer requisição que mude
 * algo e venha de um navegador precisa ter Origin na lista WEB_ORIGINS.
 * /oauth/token e /oauth/register ficam de fora: o Cursor chama do callback
 * (localhost:8787) e a prova é o PKCE, não o cookie.
 * Requisição sem Origin só passa autenticada por token (CLI, scripts).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const targets = [ctx.getHandler(), ctx.getClass()];
    const mutating = !SAFE_METHODS.has(req.method);
    const origin = originOf(req);

    const oauthClient = isOauthClientPath(req.originalUrl || req.path);
    if (mutating && origin && !oauthClient && !config.webOrigins.includes(origin)) {
      throw forbidden('origem não permitida');
    }

    const auth = await this.sessions.resolve(req);
    if (auth) req.auth = auth;

    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    if (!auth) throw unauthorized();
    if (mutating && auth.via === 'session' && !origin) throw forbidden('origem não informada');
    if (this.reflector.getAllAndOverride<boolean>(IS_SYSTEM_ADMIN, targets) && auth.user.systemRole !== 'admin') {
      throw forbidden('só o administrador do sistema pode fazer isso');
    }
    return true;
  }
}
