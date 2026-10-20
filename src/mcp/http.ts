import { Injectable, Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { json as jsonParser } from 'express';
import { CommentsService } from '../domain/issues/comments.service';
import { IssuesService } from '../domain/issues/issues.service';
import { ProjectsService } from '../domain/projects/projects.service';
import { StateService } from '../domain/state/state.service';
import { bearerChallenge } from './challenge';
import { MCP_PATH } from './constants';
import { mcpOriginAllowed } from './origin';
import { OauthService } from './oauth.service';
import { handleJsonRpc } from './protocol';
import { publicOrigin } from './public-url';
import { callTool } from './tools';

const parseJson = jsonParser({ limit: '1mb' });

function bearer(req: Request): string | null {
  const header = req.get('authorization');
  if (!header?.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

function wantsJsonOrStream(req: Request): boolean {
  const accept = req.get('accept');
  if (!accept) return true;
  const lower = accept.toLowerCase();
  return lower.includes('application/json') || lower.includes('text/event-stream') || lower.includes('*/*');
}

@Injectable()
export class McpHttp {
  private readonly log = new Logger('MCP');

  constructor(
    private readonly oauth: OauthService,
    private readonly state: StateService,
    private readonly issues: IssuesService,
    private readonly comments: CommentsService,
    private readonly projects: ProjectsService,
  ) {}

  /** Middleware Express: /.well-known e /mcp, fora do prefixo /api. */
  middleware = (req: Request, res: Response, next: NextFunction): void => {
    const path = req.path;
    if (path === '/.well-known/oauth-authorization-server') {
      this.sendJson(res, this.oauth.authorizationServerMetadata(req));
      return;
    }
    if (
      path === '/.well-known/oauth-protected-resource' ||
      path === '/.well-known/oauth-protected-resource/mcp'
    ) {
      this.sendJson(res, this.oauth.protectedResourceMetadata(req));
      return;
    }
    if (path !== MCP_PATH) {
      next();
      return;
    }
    void this.handleMcp(req, res);
  };

  private sendJson(res: Response, body: unknown, status = 200): void {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id',
    );
    res.status(status).json(body);
  }

  private challenge(req: Request): string {
    return bearerChallenge(`${publicOrigin(req)}/.well-known/oauth-protected-resource`);
  }

  private unauthorized(req: Request, res: Response): void {
    res.setHeader('WWW-Authenticate', this.challenge(req));
    this.sendJson(res, { error: 'invalid_token', error_description: 'faça login no Kanban para usar o MCP' }, 401);
  }

  private async handleMcp(req: Request, res: Response): Promise<void> {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id',
    );

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    if (!mcpOriginAllowed(req)) {
      res.status(403).json({ error: 'origem não permitida' });
      return;
    }

    const token = bearer(req);
    if (!token) {
      this.unauthorized(req, res);
      return;
    }
    const access = await this.oauth.verifyAccessToken(token);
    if (!access) {
      this.unauthorized(req, res);
      return;
    }
    if (req.method === 'GET' || req.method === 'DELETE') {
      res.status(405).json({ error: 'este MCP não usa sessão SSE — use POST' });
      return;
    }
    if (req.method !== 'POST') {
      res.status(405).json({ error: 'use POST' });
      return;
    }
    if (!wantsJsonOrStream(req)) {
      res.status(406).json({ error: 'Accept deve incluir application/json ou text/event-stream' });
      return;
    }

    parseJson(req, res, (err?: unknown) => {
      if (err) {
        res.status(400).json({ error: 'JSON inválido no corpo da requisição' });
        return;
      }
      void this.dispatch(req, res, access.user);
    });
  }

  private async dispatch(req: Request, res: Response, user: import('../auth/auth.types').AuthUser): Promise<void> {
    try {
      const result = await handleJsonRpc(req.body, (name, args) =>
        callTool(
          { state: this.state, issues: this.issues, comments: this.comments, projects: this.projects },
          user,
          name,
          args,
        ),
      );
      if (result.body === null) {
        res.status(result.status).end();
        return;
      }
      res.status(result.status).json(result.body);
    } catch (err) {
      this.log.error(err instanceof Error ? err.stack ?? err.message : String(err));
      res.status(500).json({ error: 'erro interno do servidor' });
    }
  }
}
