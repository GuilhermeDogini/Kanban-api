import type { Request } from 'express';
import { config } from '../config';

function loopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

function originHost(origin: string): string | null {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Origin de navegador no /mcp: recusa DNS rebinding. Sem Origin (Cursor, Claude) passa.
 * http(s) só em loopback ou nas origens do front.
 */
export function mcpOriginAllowed(req: Request): boolean {
  const origin = req.get('origin');
  if (!origin) return true;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
  if (loopbackHost(url.hostname)) return true;
  const normalized = origin.replace(/\/+$/, '');
  if (config.webOrigins.includes(normalized)) return true;
  const host = originHost(normalized);
  return host !== null && config.webOrigins.some((allowed) => originHost(allowed) === host);
}
