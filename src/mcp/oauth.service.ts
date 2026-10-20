import { createHash, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { McpConnection } from '@kanban/contract';
import { config } from '../config';
import { PrismaService } from '../prisma/prisma.service';
import type { AuthUser } from '../auth/auth.types';
import { randomToken, sha256 } from '../auth/crypto';
import { toAuthUser } from '../auth/session.service';
import { bad, notFound } from '../common/errors';
import {
  ACCESS_PREFIX,
  ACCESS_TTL_SEC,
  CLIENT_ID_PREFIX,
  CODE_PREFIX,
  CODE_TTL_MS,
  OAUTH_SCOPE,
  REFRESH_PREFIX,
  REFRESH_TTL_DAYS,
} from './constants';
import { oauthBad } from './oauth.error';
import { mcpResourceUrl, publicOrigin, sameResource } from './public-url';
import { isAllowedRedirectUri, redirectUrisOf, sameRedirect } from './redirect';

const TOUCH_INTERVAL_MS = 5 * 60_000;
const DAY_MS = 86_400_000;
const CLIENT_NAME_MAX = 80;
const VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;

export interface OauthAccess {
  user: AuthUser;
  clientId: string;
  scopes: string[];
  expiresAt: number;
  resource: string | null;
}

export interface ConsentPreview {
  clientName: string;
  redirectUri: string;
}

export interface ConsentResult {
  redirectTo: string;
}

interface AuthorizeFields {
  clientId: string;
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
  resource: string | null;
  scope: string;
}

function asRecord(body: unknown): Record<string, unknown> {
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

function field(body: unknown, name: string): string | undefined {
  const value = asRecord(body)[name];
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

function equal(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function pkceS256(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

function parseScope(raw: string | undefined): string {
  if (!raw || !raw.trim()) return OAUTH_SCOPE;
  const parts = raw.trim().split(/\s+/);
  if (!parts.includes(OAUTH_SCOPE) || parts.some((p) => p !== OAUTH_SCOPE)) {
    throw bad(`escopo não suportado — use ${OAUTH_SCOPE}`);
  }
  return OAUTH_SCOPE;
}

@Injectable()
export class OauthService {
  constructor(private readonly prisma: PrismaService) {}

  authorizationServerMetadata(req: Request): Record<string, unknown> {
    const issuer = publicOrigin(req);
    return {
      issuer,
      authorization_endpoint: `${issuer}/api/oauth/authorize`,
      token_endpoint: `${issuer}/api/oauth/token`,
      registration_endpoint: `${issuer}/api/oauth/register`,
      scopes_supported: [OAUTH_SCOPE],
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'],
      revocation_endpoint_auth_methods_supported: ['none'],
    };
  }

  protectedResourceMetadata(req: Request): Record<string, unknown> {
    const origin = publicOrigin(req);
    return {
      resource: mcpResourceUrl(req),
      authorization_servers: [origin],
      bearer_methods_supported: ['header'],
      scopes_supported: [OAUTH_SCOPE],
    };
  }

  consentPageUrl(queryString: string): string {
    const qs = queryString.startsWith('?') ? queryString.slice(1) : queryString;
    return `${config.appUrl}/#/autorizar${qs ? `?${qs}` : ''}`;
  }

  async register(body: unknown): Promise<Record<string, unknown>> {
    const data = asRecord(body);
    const uris = redirectUrisOf(data.redirect_uris);
    if (!uris) {
      throw oauthBad(
        'invalid_client_metadata',
        'redirect_uris deve ser uma lista de endereços permitidos (localhost, callback do Cursor/Claude ou o esquema do aplicativo)',
      );
    }
    const nameRaw = field(body, 'client_name')?.trim() || 'Aplicativo MCP';
    const name = nameRaw.slice(0, CLIENT_NAME_MAX);
    const id = randomToken(CLIENT_ID_PREFIX);
    const now = Math.floor(Date.now() / 1000);
    await this.prisma.oauthClient.create({
      data: { id, name, redirectUris: uris, tokenEndpointAuthMethod: 'none' },
    });
    return {
      client_id: id,
      client_id_issued_at: now,
      client_name: name,
      redirect_uris: uris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    };
  }

  async preview(query: Record<string, unknown>): Promise<ConsentPreview> {
    const fields = await this.parseAuthorize(query);
    const client = await this.prisma.oauthClient.findUnique({ where: { id: fields.clientId } });
    if (!client) throw bad('aplicativo desconhecido — faça a conexão de novo pelo Cursor ou pelo Claude');
    return { clientName: client.name, redirectUri: fields.redirectUri };
  }

  async consent(user: AuthUser, query: Record<string, unknown>): Promise<ConsentResult> {
    const fields = await this.parseAuthorize(query);
    const client = await this.prisma.oauthClient.findUnique({ where: { id: fields.clientId } });
    if (!client) throw bad('aplicativo desconhecido — faça a conexão de novo pelo Cursor ou pelo Claude');
    if (!sameRedirect(client.redirectUris, fields.redirectUri)) throw bad('endereço de retorno não confere com o aplicativo');
    const code = randomToken(CODE_PREFIX);
    await this.prisma.oauthAuthorizationCode.create({
      data: {
        codeHash: sha256(code),
        clientId: client.id,
        userId: user.id,
        redirectUri: fields.redirectUri,
        codeChallenge: fields.codeChallenge,
        resource: fields.resource,
        scope: fields.scope,
        expiresAt: new Date(Date.now() + CODE_TTL_MS),
      },
    });
    const url = new URL(fields.redirectUri);
    url.searchParams.set('code', code);
    if (fields.state) url.searchParams.set('state', fields.state);
    return { redirectTo: url.toString() };
  }

  async deny(query: Record<string, unknown>): Promise<ConsentResult> {
    const redirectUri = field(query, 'redirect_uri');
    if (!redirectUri || !isAllowedRedirectUri(redirectUri)) throw bad('endereço de retorno inválido');
    const url = new URL(redirectUri);
    url.searchParams.set('error', 'access_denied');
    const state = field(query, 'state');
    if (state) url.searchParams.set('state', state);
    return { redirectTo: url.toString() };
  }

  async token(req: Request): Promise<Record<string, unknown>> {
    const grant = field(req.body, 'grant_type');
    if (grant === 'authorization_code') return this.issueFromCode(req);
    if (grant === 'refresh_token') return this.issueFromRefresh(req);
    throw oauthBad('unsupported_grant_type', 'use authorization_code ou refresh_token');
  }

  async verifyAccessToken(token: string): Promise<OauthAccess | null> {
    if (!token.startsWith(ACCESS_PREFIX)) return null;
    const row = await this.prisma.oauthAccessToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { user: true },
    });
    if (!row) return null;
    const now = Date.now();
    if (row.expiresAt.getTime() <= now) {
      await this.prisma.oauthAccessToken.deleteMany({ where: { id: row.id } });
      return null;
    }
    const user = toAuthUser(row.user);
    if (!user) return null;
    if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
      await this.prisma.oauthAccessToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date(now) } });
    }
    return {
      user,
      clientId: row.clientId,
      scopes: row.scope.split(/\s+/).filter(Boolean),
      expiresAt: Math.floor(row.expiresAt.getTime() / 1000),
      resource: row.resource,
    };
  }

  async listConnections(user: AuthUser): Promise<McpConnection[]> {
    const rows = await this.prisma.oauthRefreshToken.findMany({
      where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      include: { client: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.client.name,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async revokeConnection(user: AuthUser, id: string): Promise<{ ok: true }> {
    const row = await this.prisma.oauthRefreshToken.findFirst({ where: { id, userId: user.id } });
    if (!row) throw notFound('aplicativo não encontrado');
    await this.prisma.$transaction([
      this.prisma.oauthAccessToken.deleteMany({ where: { refreshId: row.id } }),
      this.prisma.oauthRefreshToken.delete({ where: { id: row.id } }),
    ]);
    return { ok: true };
  }

  private async parseAuthorize(query: Record<string, unknown>): Promise<AuthorizeFields> {
    const responseType = field(query, 'response_type');
    if (responseType && responseType !== 'code') throw bad('este quadro só autoriza o tipo "code"');
    const clientId = field(query, 'client_id');
    const redirectUri = field(query, 'redirect_uri');
    const challenge = field(query, 'code_challenge');
    const method = field(query, 'code_challenge_method') ?? 'S256';
    if (!clientId) throw bad('falta o client_id');
    if (!redirectUri) throw bad('falta o redirect_uri');
    if (!isAllowedRedirectUri(redirectUri)) {
      throw bad('o endereço de retorno precisa ser localhost, o callback do Cursor/Claude ou o esquema do aplicativo');
    }
    if (!challenge) throw bad('falta o code_challenge (PKCE)');
    if (method !== 'S256') throw bad('o code_challenge_method precisa ser S256');
    const client = await this.prisma.oauthClient.findUnique({ where: { id: clientId } });
    if (!client) throw bad('aplicativo desconhecido — faça a conexão de novo pelo Cursor ou pelo Claude');
    if (!sameRedirect(client.redirectUris, redirectUri)) throw bad('endereço de retorno não confere com o aplicativo');
    return {
      clientId,
      redirectUri,
      state: field(query, 'state') ?? null,
      codeChallenge: challenge,
      resource: field(query, 'resource') ?? null,
      scope: parseScope(field(query, 'scope')),
    };
  }

  private async issueFromCode(req: Request): Promise<Record<string, unknown>> {
    const code = field(req.body, 'code');
    const redirectUri = field(req.body, 'redirect_uri');
    const verifier = field(req.body, 'code_verifier');
    const clientId = field(req.body, 'client_id');
    if (!code || !redirectUri || !verifier || !clientId) {
      throw oauthBad('invalid_request', 'informe code, redirect_uri, code_verifier e client_id');
    }
    if (!VERIFIER_RE.test(verifier)) throw oauthBad('invalid_request', 'code_verifier inválido');
    const row = await this.prisma.oauthAuthorizationCode.findUnique({
      where: { codeHash: sha256(code) },
      include: { client: true },
    });
    if (!row || row.expiresAt.getTime() <= Date.now()) {
      if (row) await this.prisma.oauthAuthorizationCode.deleteMany({ where: { id: row.id } });
      throw oauthBad('invalid_grant', 'código inválido ou expirado');
    }
    await this.prisma.oauthAuthorizationCode.deleteMany({ where: { id: row.id } });
    if (row.clientId !== clientId) throw oauthBad('invalid_grant', 'client_id não confere');
    if (row.redirectUri !== redirectUri) throw oauthBad('invalid_grant', 'redirect_uri não confere');
    if (!equal(row.codeChallenge, pkceS256(verifier))) throw oauthBad('invalid_grant', 'code_verifier não confere');
    const resource = field(req.body, 'resource') ?? row.resource ?? mcpResourceUrl(req);
    if (row.resource && !sameResource(row.resource, resource)) {
      throw oauthBad('invalid_target', 'resource não confere com o autorizado');
    }
    return this.issueTokens(row.clientId, row.userId, row.scope, resource);
  }

  private async issueFromRefresh(req: Request): Promise<Record<string, unknown>> {
    const refresh = field(req.body, 'refresh_token');
    const clientId = field(req.body, 'client_id');
    if (!refresh || !clientId) throw oauthBad('invalid_request', 'informe refresh_token e client_id');
    if (!refresh.startsWith(REFRESH_PREFIX)) throw oauthBad('invalid_grant', 'refresh_token inválido');
    const row = await this.prisma.oauthRefreshToken.findUnique({ where: { tokenHash: sha256(refresh) } });
    if (!row || row.revokedAt || row.expiresAt.getTime() <= Date.now()) {
      throw oauthBad('invalid_grant', 'refresh_token inválido ou expirado');
    }
    if (row.clientId !== clientId) throw oauthBad('invalid_grant', 'client_id não confere');
    await this.prisma.$transaction([
      this.prisma.oauthAccessToken.deleteMany({ where: { refreshId: row.id } }),
      this.prisma.oauthRefreshToken.delete({ where: { id: row.id } }),
    ]);
    const resource = field(req.body, 'resource') ?? row.resource;
    return this.issueTokens(row.clientId, row.userId, row.scope, resource);
  }

  private async issueTokens(
    clientId: string,
    userId: string,
    scope: string,
    resource: string | null,
  ): Promise<Record<string, unknown>> {
    await this.prisma.oauthRefreshToken.deleteMany({
      where: { clientId, userId, revokedAt: null },
    });
    const access = randomToken(ACCESS_PREFIX);
    const refresh = randomToken(REFRESH_PREFIX);
    const now = Date.now();
    const refreshRow = await this.prisma.oauthRefreshToken.create({
      data: {
        tokenHash: sha256(refresh),
        clientId,
        userId,
        resource,
        scope,
        expiresAt: new Date(now + REFRESH_TTL_DAYS * DAY_MS),
      },
    });
    await this.prisma.oauthAccessToken.create({
      data: {
        tokenHash: sha256(access),
        clientId,
        userId,
        refreshId: refreshRow.id,
        resource,
        scope,
        expiresAt: new Date(now + ACCESS_TTL_SEC * 1000),
      },
    });
    return {
      access_token: access,
      token_type: 'Bearer',
      expires_in: ACCESS_TTL_SEC,
      refresh_token: refresh,
      scope,
    };
  }
}
