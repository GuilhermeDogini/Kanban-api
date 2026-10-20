import type { Request } from 'express';
import { config } from '../config';
import { MCP_PATH } from './constants';

/** Origem pública desta API, a partir do Host (e do proxy, em produção). */
export function publicOrigin(req: Request): string {
  const forwardedHost = req.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || req.get('host') || `localhost:${config.port}`;
  const forwardedProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const proto = forwardedProto || (config.cookieSecure ? 'https' : 'http');
  return `${proto}://${host}`.replace(/\/+$/, '');
}

export function mcpResourceUrl(req: Request): string {
  return `${publicOrigin(req)}${MCP_PATH}`;
}

export function normalizeHost(hostname: string): string {
  const host = hostname.toLowerCase();
  if (host === '127.0.0.1' || host === '[::1]' || host === '::1') return 'localhost';
  return host;
}

export function sameResource(left: string, right: string): boolean {
  try {
    const a = new URL(left);
    const b = new URL(right);
    const pathA = a.pathname.replace(/\/+$/, '') || '/';
    const pathB = b.pathname.replace(/\/+$/, '') || '/';
    return normalizeHost(a.hostname) === normalizeHost(b.hostname) && pathA === pathB;
  } catch {
    return left.replace(/\/+$/, '') === right.replace(/\/+$/, '');
  }
}
