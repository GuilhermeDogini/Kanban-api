const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const BLOCKED_SCHEMES = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'about:']);

function hostAllowed(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (LOOPBACK.has(host)) return true;
  return (
    host === 'cursor.com' ||
    host.endsWith('.cursor.com') ||
    host === 'claude.ai' ||
    host.endsWith('.claude.ai') ||
    host === 'anthropic.com' ||
    host.endsWith('.anthropic.com')
  );
}

/** Redirect de volta do OAuth: loopback, callback oficial do Cursor/Claude, ou esquema do aplicativo. */
export function isAllowedRedirectUri(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (BLOCKED_SCHEMES.has(url.protocol)) return false;
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    if (url.protocol === 'http:' && !LOOPBACK.has(url.hostname.toLowerCase())) return false;
    return hostAllowed(url.hostname);
  }
  return /^[a-z][a-z0-9+.-]*:$/.test(url.protocol);
}

export function redirectUrisOf(input: unknown): string[] | null {
  if (!Array.isArray(input) || input.length === 0) return null;
  const uris: string[] = [];
  for (const item of input) {
    if (typeof item !== 'string' || !item.trim()) return null;
    const uri = item.trim();
    if (!isAllowedRedirectUri(uri)) return null;
    uris.push(uri);
  }
  return uris;
}

export function sameRedirect(registered: readonly string[], candidate: string): boolean {
  return registered.includes(candidate);
}
