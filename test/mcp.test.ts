/**
 * OAuth + MCP — contra o banco de TESTE (kanban_test).
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { HttpException } from '@nestjs/common';
import type { Request } from 'express';
import type { AuthUser } from '../src/auth/auth.types';
import type { CommentsService } from '../src/domain/issues/comments.service';
import type { IssuesService } from '../src/domain/issues/issues.service';
import type { ProjectsService } from '../src/domain/projects/projects.service';
import type { StateService } from '../src/domain/state/state.service';
import { OauthError } from '../src/mcp/oauth.error';
import type { OauthService } from '../src/mcp/oauth.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import { handleJsonRpc } from '../src/mcp/protocol';
import { queryWithErro } from '../src/mcp/oauth-return';
import { bearerChallenge } from '../src/mcp/challenge';
import { isOauthClientPath } from '../src/mcp/oauth-paths';
import { isAllowedRedirectUri } from '../src/mcp/redirect';
import { MCP_TOOLS, callTool } from '../src/mcp/tools';

const TEST_DB = 'postgresql://kanban:kanban@localhost:5434/kanban_test?schema=public';
process.env.DATABASE_URL = TEST_DB;

function verifier(): string {
  return randomBytes(32).toString('base64url');
}

function challengeOf(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

function fakeReq(body: Record<string, string>, host = 'localhost:3737'): Request {
  return {
    body,
    get: (name: string) => (name.toLowerCase() === 'host' ? host : undefined),
  } as unknown as Request;
}

async function expectHttp(p: Promise<unknown>, status: number, message?: RegExp): Promise<void> {
  await assert.rejects(p, (err: unknown) => {
    assert.ok(err instanceof HttpException, `esperava HttpException, veio ${String(err)}`);
    assert.equal(err.getStatus(), status, err.message);
    if (message) assert.match(err.message, message);
    return true;
  });
}

describe('redirect URI', () => {
  test('aceita loopback, callback do Cursor e esquema do aplicativo; recusa site aberto', () => {
    assert.equal(isAllowedRedirectUri('http://127.0.0.1:9/cb'), true);
    assert.equal(isAllowedRedirectUri('http://localhost:8787/callback'), true);
    assert.equal(isAllowedRedirectUri('cursor://anysphere.cursor-mcp/oauth/callback'), true);
    assert.equal(isAllowedRedirectUri('https://www.cursor.com/agents/mcp/oauth/callback'), true);
    assert.equal(isAllowedRedirectUri('https://evil.example/cb'), false);
    assert.equal(isAllowedRedirectUri('http://evil.example/cb'), false);
    assert.equal(isAllowedRedirectUri('javascript:alert(1)'), false);
  });

  test('erro do formulário volta na query sem apagar o pedido', () => {
    const q = new URLSearchParams(
      queryWithErro({ client_id: 'kbc_x', redirect_uri: 'cursor://app/cb', erro: 'antigo' }, 'endereço inválido'),
    );
    assert.equal(q.get('client_id'), 'kbc_x');
    assert.equal(q.get('redirect_uri'), 'cursor://app/cb');
    assert.equal(q.get('erro'), 'endereço inválido');
  });

  test('WWW-Authenticate é só ASCII', () => {
    assert.match(bearerChallenge('http://localhost:3737/.well-known/oauth-protected-resource'), /^[\x20-\x7e]+$/);
  });

  test('token e registro são chamadas do aplicativo, não do site', () => {
    assert.equal(isOauthClientPath('/api/oauth/token'), true);
    assert.equal(isOauthClientPath('/api/oauth/register?x=1'), true);
    assert.equal(isOauthClientPath('/api/oauth/consent'), false);
  });
});

describe('protocolo JSON-RPC', () => {
  test('initialize e tools/list', async () => {
    const init = await handleJsonRpc(
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
      async () => ({ content: [] }),
    );
    assert.equal(init.status, 200);
    const result = (init.body as { result: { protocolVersion: string; capabilities: { tools: unknown } } }).result;
    assert.equal(result.protocolVersion, '2025-03-26');
    assert.ok(result.capabilities.tools);

    const list = await handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, async () => ({ content: [] }));
    const tools = (list.body as { result: { tools: Array<{ name: string }> } }).result.tools;
    assert.deepEqual(
      tools.map((t) => t.name),
      MCP_TOOLS.map((t) => t.name),
    );
  });

  test('notificação devolve 202 sem corpo', async () => {
    const out = await handleJsonRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, async () => ({ content: [] }));
    assert.equal(out.status, 202);
    assert.equal(out.body, null);
  });

  test('tools/call encaminha argumentos', async () => {
    const out = await handleJsonRpc(
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'ping-tool', arguments: { x: 1 } } },
      async (name, args) => {
        assert.equal(name, 'ping-tool');
        assert.deepEqual(args, { x: 1 });
        return { content: [{ type: 'text', text: 'ok' }] };
      },
    );
    assert.equal(out.status, 200);
    assert.deepEqual((out.body as { result: unknown }).result, { content: [{ type: 'text', text: 'ok' }] });
  });
});

describe('oauth e ferramentas', () => {
  let prisma: PrismaService;
  let oauth: OauthService;
  let issues: IssuesService;
  let comments: CommentsService;
  let state: StateService;
  let projects: ProjectsService;

  before(async () => {
    const [prismaMod, eventsMod, accessMod, oauthMod, p, i, c, st] = await Promise.all([
      import('../src/prisma/prisma.service'),
      import('../src/events/events.service'),
      import('../src/access/access.service'),
      import('../src/mcp/oauth.service'),
      import('../src/domain/projects/projects.service'),
      import('../src/domain/issues/issues.service'),
      import('../src/domain/issues/comments.service'),
      import('../src/domain/state/state.service'),
    ]);
    const { config } = await import('../src/config');
    assert.equal(config.databaseUrl, TEST_DB);
    const { DisabledStorage } = await import('../src/storage/disabled.storage');
    const storage = new DisabledStorage();
    prisma = new prismaMod.PrismaService();
    await prisma.$connect();
    const events = new eventsMod.EventsService();
    const access = new accessMod.AccessService(prisma);
    oauth = new oauthMod.OauthService(prisma);
    projects = new p.ProjectsService(prisma, access, events, storage);
    issues = new i.IssuesService(prisma, access, events, storage);
    comments = new c.CommentsService(prisma, access, events, storage);
    state = new st.StateService(prisma, events);
  });

  after(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE "OauthAccessToken", "OauthRefreshToken", "OauthAuthorizationCode", "OauthClient", "Activity", "Attachment", "Comment", "IssueLink", "Issue", "Sprint", "Column", "ProjectMember", "Project", "User" CASCADE',
    );
  });

  async function user(name: string, email: string): Promise<AuthUser> {
    const row = await prisma.user.create({ data: { name, email, status: 'active', systemRole: 'user' } });
    return { id: row.id, name: row.name, email, status: 'active', systemRole: 'user' };
  }

  async function connect(owner: AuthUser): Promise<{ access: string; clientId: string }> {
    const v = verifier();
    const registered = await oauth.register({
      client_name: 'Cursor de teste',
      redirect_uris: ['http://127.0.0.1:9/cb'],
    });
    const clientId = String(registered.client_id);
    const query = {
      client_id: clientId,
      redirect_uri: 'http://127.0.0.1:9/cb',
      response_type: 'code',
      code_challenge: challengeOf(v),
      code_challenge_method: 'S256',
      state: 'abc',
    };
    const preview = await oauth.preview(query);
    assert.equal(preview.clientName, 'Cursor de teste');
    const consented = await oauth.consent(owner, query);
    const code = new URL(consented.redirectTo).searchParams.get('code');
    assert.ok(code);
    const tokens = await oauth.token(
      fakeReq({
        grant_type: 'authorization_code',
        code,
        redirect_uri: 'http://127.0.0.1:9/cb',
        code_verifier: v,
        client_id: clientId,
      }),
    );
    return { access: String(tokens.access_token), clientId };
  }

  test('registro recusa redirect de fora da lista', async () => {
    await expectHttp(
      oauth.register({ client_name: 'X', redirect_uris: ['https://evil.example/cb'] }),
      400,
    );
  });

  test('registro aceita os três retornos que o Cursor manda juntos', async () => {
    const registered = await oauth.register({
      client_name: 'Cursor',
      redirect_uris: [
        'cursor://anysphere.cursor-mcp/oauth/callback',
        'https://www.cursor.com/agents/mcp/oauth/callback',
        'http://localhost:8787/callback',
      ],
    });
    assert.equal(registered.client_name, 'Cursor');
    assert.equal((registered.redirect_uris as string[]).length, 3);
  });

  test('confirmação sem PKCE é recusada', async () => {
    const owner = await user('Ana', 'ana@teste.dev');
    const registered = await oauth.register({
      client_name: 'App',
      redirect_uris: ['http://127.0.0.1:9/cb'],
    });
    await expectHttp(
      oauth.preview({
        client_id: String(registered.client_id),
        redirect_uri: 'http://127.0.0.1:9/cb',
        response_type: 'code',
      }),
      400,
      /code_challenge/,
    );
    await expectHttp(
      oauth.consent(owner, {
        client_id: String(registered.client_id),
        redirect_uri: 'http://127.0.0.1:9/cb',
        response_type: 'code',
        code_challenge: 'abc',
        code_challenge_method: 'plain',
      }),
      400,
      /S256/,
    );
  });

  test('código troca por acesso e a ferramenta age como a pessoa', async () => {
    const owner = await user('Ana', 'ana@teste.dev');
    const project = await projects.create(owner, { name: 'Pessoal', key: 'PES' });
    const { access } = await connect(owner);
    const ctx = await oauth.verifyAccessToken(access);
    assert.ok(ctx);
    assert.equal(ctx.user.id, owner.id);
    const listed = await callTool({ state, issues, comments, projects }, ctx.user, 'list_projects', {});
    assert.equal(listed.isError, undefined);
    assert.match(listed.content[0]?.text ?? '', /"PES"/);
    const created = await callTool(
      { state, issues, comments, projects },
      ctx.user,
      'create_issue',
      { project: project.key, title: 'Card via MCP' },
    );
    assert.match(created.content[0]?.text ?? '', /PES-\d+/);
  });

  test('criar projeto pelo MCP deixa a pessoa como dona e nasce com as colunas padrão', async () => {
    const owner = await user('Ana', 'ana@teste.dev');
    const created = await callTool({ state, issues, comments, projects }, owner, 'create_project', {
      name: 'Aniversário',
      key: 'NIVER',
    });
    assert.equal(created.isError, undefined);
    assert.match(created.content[0]?.text ?? '', /"NIVER"/);
    assert.match(created.content[0]?.text ?? '', /A fazer/);
    const listed = await callTool({ state, issues, comments, projects }, owner, 'list_projects', {});
    assert.match(listed.content[0]?.text ?? '', /"NIVER"/);
    const again = await callTool({ state, issues, comments, projects }, owner, 'create_project', {
      name: 'Outro',
      key: 'NIVER',
    });
    assert.equal(again.isError, true);
    assert.match(again.content[0]?.text ?? '', /já existe/);
  });

  test('update_project troca, renomeia e protege as colunas com cards', async () => {
    const services = { state, issues, comments, projects };
    const owner = await user('Ana', 'ana@teste.dev');
    const other = await user('Beto', 'beto@teste.dev');
    const project = await projects.create(owner, { name: 'Presentes', key: 'PRE' });
    const names = async () => (await state.state(owner)).projects[0]?.columns.map((c) => c.name);

    const people = ['Mavi', 'Ghost'].map((name) => ({ name, category: 'todo' }));
    const swapped = await callTool(services, owner, 'update_project', { project: 'pre', columns: people });
    assert.equal(swapped.isError, undefined);
    assert.deepEqual(await names(), ['Mavi', 'Ghost']);

    const issue = await issues.create(owner, { project: project.key, title: 'Caneca', status: 'Ghost' });
    const blocked = await callTool(services, owner, 'update_project', { project: 'PRE', columns: [{ name: 'Mavi' }] });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0]?.text ?? '', /Ghost/);
    assert.deepEqual(await names(), ['Mavi', 'Ghost']);

    const renamed = await callTool(services, owner, 'update_project', {
      project: 'PRE',
      columns: [{ name: 'Mari', from: 'Ghost' }, { name: 'Mavi' }],
    });
    assert.equal(renamed.isError, undefined);
    const after = await state.state(owner);
    const mari = after.projects[0]?.columns[0];
    assert.equal(mari?.name, 'Mari');
    assert.equal(mari?.category, 'todo');
    assert.equal(after.issues.find((i) => i.key === issue.key)?.status, mari?.id);

    const moved = await callTool(services, owner, 'update_project', {
      project: 'PRE',
      columns: [{ name: 'Mavi' }],
      moveCards: true,
    });
    assert.equal(moved.isError, undefined);
    const end = await state.state(owner);
    assert.equal(end.issues[0]?.status, end.projects[0]?.columns[0]?.id);

    const denied = await callTool(services, other, 'update_project', { project: 'PRE', name: 'Invadido' });
    assert.equal(denied.isError, true);
    assert.match(denied.content[0]?.text ?? '', /não encontrad/);
  });

  test('quem não é membro recebe erro da ferramenta, sem vazar o projeto', async () => {
    const owner = await user('Ana', 'ana@teste.dev');
    const other = await user('Beto', 'beto@teste.dev');
    const project = await projects.create(owner, { name: 'Pessoal', key: 'PES' });
    const issue = await issues.create(owner, { project: project.key, title: 'Segredo' });
    const listed = await callTool({ state, issues, comments, projects }, other, 'list_projects', {});
    assert.equal(listed.content[0]?.text, '[]');
    const got = await callTool({ state, issues, comments, projects }, other, 'get_issue', { issue: issue.key });
    assert.equal(got.isError, true);
    assert.match(got.content[0]?.text ?? '', /não encontrad/);
  });

  test('apagar remove o card da pessoa membro', async () => {
    const owner = await user('Ana', 'ana@teste.dev');
    const project = await projects.create(owner, { name: 'Pessoal', key: 'PES' });
    const issue = await issues.create(owner, { project: project.key, title: 'Vai sair' });
    const deleted = await callTool({ state, issues, comments, projects }, owner, 'delete_issue', { issue: issue.key });
    assert.equal(deleted.isError, undefined);
    const got = await callTool({ state, issues, comments, projects }, owner, 'get_issue', { issue: issue.key });
    assert.equal(got.isError, true);
  });

  test('encerrar na conta invalida o acesso', async () => {
    const owner = await user('Ana', 'ana@teste.dev');
    const { access } = await connect(owner);
    const [app] = await oauth.listConnections(owner);
    assert.ok(app);
    await oauth.revokeConnection(owner, app.id);
    assert.equal(await oauth.verifyAccessToken(access), null);
    assert.deepEqual(await oauth.listConnections(owner), []);
  });

  test('token recusa code_verifier errado', async () => {
    const owner = await user('Ana', 'ana@teste.dev');
    const v = verifier();
    const registered = await oauth.register({
      client_name: 'App',
      redirect_uris: ['http://127.0.0.1:9/cb'],
    });
    const query = {
      client_id: String(registered.client_id),
      redirect_uri: 'http://127.0.0.1:9/cb',
      response_type: 'code',
      code_challenge: challengeOf(v),
      code_challenge_method: 'S256',
    };
    const consented = await oauth.consent(owner, query);
    const code = new URL(consented.redirectTo).searchParams.get('code');
    assert.ok(code);
    await assert.rejects(
      oauth.token(
        fakeReq({
          grant_type: 'authorization_code',
          code,
          redirect_uri: 'http://127.0.0.1:9/cb',
          code_verifier: verifier(),
          client_id: String(registered.client_id),
        }),
      ),
      (err: unknown) => err instanceof OauthError && err.code === 'invalid_grant',
    );
  });
});
