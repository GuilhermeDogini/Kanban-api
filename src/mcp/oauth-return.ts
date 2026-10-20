import { HttpException } from '@nestjs/common';
import type { Request, Response } from 'express';

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function isFormPost(req: Request): boolean {
  return Boolean(req.is('application/x-www-form-urlencoded'));
}

export function formErrorMessage(err: unknown): string {
  if (err instanceof HttpException) return err.message;
  return 'não foi possível concluir a autorização';
}

export function queryWithErro(body: Record<string, string>, message: string): string {
  const q = new URLSearchParams();
  for (const [key, value] of Object.entries(body)) {
    if (key === 'erro' || typeof value !== 'string') continue;
    q.set(key, value);
  }
  q.set('erro', message);
  return q.toString();
}

/**
 * 302 + HTML com link. O POST do formulário preserva o clique; o Chrome então
 * aceita abrir `cursor://`. Se o esquema for bloqueado, o link ainda funciona.
 */
export function sendOauthReturn(res: Response, redirectTo: string): void {
  const href = escapeHtml(redirectTo);
  const js = JSON.stringify(redirectTo);
  res
    .status(302)
    .setHeader('Location', redirectTo)
    .setHeader('Content-Type', 'text/html; charset=utf-8')
    .send(
      `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${href}"><title>kanban</title></head><body style="font-family:sans-serif;padding:2rem"><p>Voltando ao aplicativo…</p><p><a href="${href}">Clique aqui se não voltar sozinho</a></p><script>location.replace(${js})</script></body></html>`,
    );
}
