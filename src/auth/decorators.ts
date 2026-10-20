import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import { unauthorized } from '../common/errors';
import type { AuthContext, AuthUser } from './auth.types';

export const IS_PUBLIC = 'kanban:public';
export const IS_SYSTEM_ADMIN = 'kanban:system-admin';

/** Rota acessível sem login (login, ativação). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Só o admin do sistema (gestão de contas). */
export const SystemAdminOnly = () => SetMetadata(IS_SYSTEM_ADMIN, true);

function authOf(ctx: ExecutionContext): AuthContext {
  const auth = ctx.switchToHttp().getRequest<Request>().auth;
  if (!auth) throw unauthorized();
  return auth;
}

/** A conta logada. */
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => authOf(ctx).user);

/** Conta + forma de autenticação (sessão ou token). */
export const CurrentAuth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => authOf(ctx));
