/** Token e registro: o Cursor chama do callback (localhost:8787), sem cookie. A prova é o PKCE. */
const OAUTH_CLIENT_PATHS = new Set(['/api/oauth/token', '/api/oauth/register']);

export function isOauthClientPath(path: string): boolean {
  const clean = path.split('?')[0]?.replace(/\/+$/, '') ?? '';
  return OAUTH_CLIENT_PATHS.has(clean);
}
