import type { Me } from '@kanban/contract';

/** Quem está fazendo a requisição (sempre uma conta ativa). */
export interface AuthUser extends Me {
  email: string;
}

export interface AuthContext {
  user: AuthUser;
  /** Como se autenticou: cookie do navegador ou token pessoal (CLI). */
  via: 'session' | 'token';
  /** Id da sessão atual, quando via cookie. */
  sessionId: string | null;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}
