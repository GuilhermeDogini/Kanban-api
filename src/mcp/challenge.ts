/** Cabeçalho HTTP só aceita ASCII: um "ç" aqui derruba o cliente MCP do Cursor. */
export const CHALLENGE_DESCRIPTION = 'entre no Kanban para usar o MCP';

export function bearerChallenge(resourceMetadataUrl: string): string {
  return `Bearer error="invalid_token", error_description="${CHALLENGE_DESCRIPTION}", resource_metadata="${resourceMetadataUrl}"`;
}
