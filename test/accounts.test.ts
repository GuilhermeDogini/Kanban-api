/**
 * Contas, sessões, tokens, ativação, membros e admin — contra o banco de TESTE.
 *
 *   npx tsx --test test/accounts.test.ts   (em apps/api; banco kanban_test já migrado)
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { HttpException } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AccountService } from '../src/account/account.service';
import type { ApiTokensService } from '../src/account/api-tokens.service';
import type { MembersService } from '../src/account/members/members.service';
import type { AdminService } from '../src/admin/admin.service';
import type { ActivationService } from '../src/auth/activation.service';
import type { AuthService } from '../src/auth/auth.service';
import type { AuthContext, AuthUser } from '../src/auth/auth.types';
import type * as Crypto from '../src/auth/crypto';
import type { SessionService } from '../src/auth/session.service';
import type { PrismaService } from '../src/prisma/prisma.service';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://kanban:kanban@localhost:5434/kanban_test?schema=public';
if (!/\/kanban_test(\?|$)/.test(TEST_DATABASE_URL)) throw new Error('os testes só rodam no banco kanban_test');
// src/config lê o ambiente ao carregar: os módulos de src são importados só depois disto.
process.env.DATABASE_URL = TEST_DATABASE_URL;

const PASSWORD = 'senha-forte-123';

let prisma: PrismaService;
let crypto: typeof Crypto;
let sessions: SessionService;
let activation: ActivationService;
let auth: AuthService;
let account: AccountService;
let tokens: ApiTokensService;
let members: MembersService;
let admin: AdminService;

// ------------------------------------------------------------------ apoio

interface FakeResponse {
  res: Response;
  cookies: Map<string, string>;
}

function fakeReq(headers: Record<string, string> = {}, cookies: Record<string, string> = {}): Request {
  const lower = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { get: (name: string) => lower.get(name.toLowerCase()), cookies } as unknown as Request;
}

function fakeRes(): FakeResponse {
  const cookies = new Map<string, string>();
  const res = {
    cookie: (name: string, value: string) => cookies.set(name, value),
    clearCookie: (name: string) => cookies.delete(name),
  } as unknown as Response;
  return { res, cookies };
}

async function rejectsWith(promise: Promise<unknown>, status: number, message?: string): Promise<void> {
  await assert.rejects(promise, (err: unknown) => {
    assert.ok(err instanceof HttpException, `esperava HttpException, veio ${String(err)}`);
    assert.equal(err.getStatus(), status);
    if (message) assert.equal(err.message, message);
    return true;
  });
}

let seq = 0;
const uniqueEmail = (tag: string) => `${tag}-${(seq += 1)}-${Date.now()}@teste.dev`;

async function createActiveUser(opts: { systemRole?: 'admin' | 'user'; name?: string } = {}): Promise<AuthUser> {
  const email = uniqueEmail('user');
  const u = await prisma.user.create({
    data: {
      email,
      name: opts.name ?? 'Pessoa',
      passwordHash: await crypto.hashPassword(PASSWORD),
      status: 'active',
      systemRole: opts.systemRole ?? 'user',
    },
  });
  return { id: u.id, name: u.name, email, status: 'active', systemRole: u.systemRole };
}

/** Faz login de verdade e devolve o contexto como o guard montaria. */
async function loginAs(user: AuthUser): Promise<{ ctx: AuthContext; cookie: string }> {
  const { res, cookies } = fakeRes();
  await auth.login({ email: user.email, password: PASSWORD }, fakeReq({ 'user-agent': 'teste' }), res);
  const cookie = cookies.get('kb_session');
  assert.ok(cookie, 'login deveria gravar o cookie');
  const ctx = await sessions.resolve(fakeReq({}, { kb_session: cookie }));
  assert.ok(ctx);
  return { ctx, cookie };
}

async function createProject(owner: AuthUser, key: string): Promise<string> {
  const project = await prisma.project.create({
    data: {
      key,
      name: `Projeto ${key}`,
      columns: { create: [{ name: 'A fazer', category: 'todo', position: 0 }] },
      members: { create: { userId: owner.id, role: 'admin' } },
    },
  });
  return project.id;
}

// ------------------------------------------------------------------ setup

before(async () => {
  const [prismaMod, cryptoMod, sessionMod, activationMod, authMod, accessMod, eventsMod, accountMod, tokensMod, membersMod, adminMod] =
    await Promise.all([
      import('../src/prisma/prisma.service'),
      import('../src/auth/crypto'),
      import('../src/auth/session.service'),
      import('../src/auth/activation.service'),
      import('../src/auth/auth.service'),
      import('../src/access/access.service'),
      import('../src/events/events.service'),
      import('../src/account/account.service'),
      import('../src/account/api-tokens.service'),
      import('../src/account/members/members.service'),
      import('../src/admin/admin.service'),
    ]);
  prisma = new prismaMod.PrismaService();
  await prisma.$connect();
  crypto = cryptoMod;
  const events = new eventsMod.EventsService();
  const access = new accessMod.AccessService(prisma);
  sessions = new sessionMod.SessionService(prisma);
  activation = new activationMod.ActivationService(prisma);
  auth = new authMod.AuthService(prisma, sessions, activation, events, access);
  account = new accountMod.AccountService(prisma, events, access);
  tokens = new tokensMod.ApiTokensService(prisma);
  members = new membersMod.MembersService(prisma, access, activation, events);
  admin = new adminMod.AdminService(prisma, activation, events);

  await prisma.$executeRawUnsafe(
    'TRUNCATE "ActivationToken", "ApiToken", "Session", "Activity", "Attachment", "Comment", "IssueLink", "Issue", "Sprint", "Column", "ProjectMember", "Project", "User" CASCADE',
  );
});

after(async () => {
  await prisma?.$disconnect();
});

// ------------------------------------------------------------------ testes

describe('senhas', () => {
  test('hash confere com a senha certa e não com a errada', async () => {
    const hash = await crypto.hashPassword(PASSWORD);
    assert.match(hash, /^scrypt\$/);
    assert.equal(await crypto.verifyPassword(PASSWORD, hash), true);
    assert.equal(await crypto.verifyPassword('outra-senha', hash), false);
    assert.equal(await crypto.verifyPassword(PASSWORD, 'lixo'), false);
  });

  test('regras mínimas', () => {
    assert.equal(crypto.passwordProblem('curta'), 'a senha precisa ter pelo menos 8 caracteres');
    assert.equal(crypto.passwordProblem(PASSWORD), null);
  });
});

describe('login', () => {
  test('sucesso cria sessão e devolve Me sem segredos', async () => {
    const user = await createActiveUser({ name: 'Ana' });
    const { res, cookies } = fakeRes();
    const me = await auth.login({ email: `  ${user.email.toUpperCase()} `, password: PASSWORD }, fakeReq(), res);
    assert.deepEqual(me, { id: user.id, name: 'Ana', email: user.email, status: 'active', systemRole: 'user' });
    const ctx = await sessions.resolve(fakeReq({}, { kb_session: cookies.get('kb_session') ?? '' }));
    assert.equal(ctx?.user.id, user.id);
    assert.equal(ctx?.via, 'session');
  });

  test('senha errada, e-mail inexistente, pendente e desativada dão a mesma resposta', async () => {
    const user = await createActiveUser();
    const wrong = 'e-mail ou senha incorretos';
    await rejectsWith(auth.login({ email: user.email, password: 'errada-123' }, fakeReq(), fakeRes().res), 401, wrong);
    await rejectsWith(auth.login({ email: 'ninguem@teste.dev', password: PASSWORD }, fakeReq(), fakeRes().res), 401, wrong);
    await prisma.user.update({ where: { id: user.id }, data: { status: 'disabled' } });
    await rejectsWith(auth.login({ email: user.email, password: PASSWORD }, fakeReq(), fakeRes().res), 401, wrong);
    const pending = await prisma.user.create({ data: { name: 'P', email: uniqueEmail('pend'), status: 'pending' } });
    await rejectsWith(auth.login({ email: pending.email ?? '', password: PASSWORD }, fakeReq(), fakeRes().res), 401, wrong);
  });

  test('logout encerra a sessão atual e limpa o cookie', async () => {
    const user = await createActiveUser();
    const { ctx, cookie } = await loginAs(user);
    const { res, cookies } = fakeRes();
    cookies.set('kb_session', cookie);
    assert.deepEqual(await auth.logout(ctx, res), { ok: true });
    assert.equal(cookies.has('kb_session'), false);
    assert.equal(await sessions.resolve(fakeReq({}, { kb_session: cookie })), null);
  });
});

describe('cadastro', () => {
  test('cria conta ativa, sem projetos, e já entra', async () => {
    const email = uniqueEmail('novo');
    const { res, cookies } = fakeRes();
    const me = await auth.register({ name: '  Primo  ', email: `  ${email.toUpperCase()} `, password: PASSWORD }, fakeReq(), res);
    assert.equal(me.name, 'Primo');
    assert.equal(me.email, email);
    assert.equal(me.status, 'active');
    assert.equal(me.systemRole, 'user');
    const ctx = await sessions.resolve(fakeReq({}, { kb_session: cookies.get('kb_session') ?? '' }));
    assert.equal(ctx?.user.id, me.id);
    assert.equal(await prisma.projectMember.count({ where: { userId: me.id } }), 0);
    await loginAs({ id: me.id, name: me.name, email, status: 'active', systemRole: 'user' });
  });

  test('e-mail já usado é recusado, inclusive o de um convite pendente', async () => {
    const user = await createActiveUser();
    const taken = 'esse e-mail já está cadastrado — entre com ele ou use o link de convite que você recebeu';
    await rejectsWith(auth.register({ name: 'X', email: user.email, password: PASSWORD }, fakeReq(), fakeRes().res), 409, taken);
    const invitedEmail = uniqueEmail('convidado');
    await prisma.user.create({ data: { name: 'Convidado', email: invitedEmail, status: 'pending' } });
    await rejectsWith(auth.register({ name: 'Intruso', email: invitedEmail, password: PASSWORD }, fakeReq(), fakeRes().res), 409, taken);
    const invited = await prisma.user.findUniqueOrThrow({ where: { email: invitedEmail } });
    assert.equal(invited.status, 'pending');
    assert.equal(invited.passwordHash, null);
  });

  test('senha fraca é recusada', async () => {
    await rejectsWith(auth.register({ name: 'X', email: uniqueEmail('fraca'), password: 'curta' }, fakeReq(), fakeRes().res), 400);
  });

  test('com REGISTRATION=closed o cadastro dá 403', async () => {
    const { config } = await import('../src/config');
    config.registrationOpen = false;
    try {
      assert.deepEqual(auth.authConfig(), { registration: false });
      await rejectsWith(auth.register({ name: 'X', email: uniqueEmail('fechado'), password: PASSWORD }, fakeReq(), fakeRes().res), 403);
    } finally {
      config.registrationOpen = true;
    }
    assert.deepEqual(auth.authConfig(), { registration: true });
  });
});

describe('ativação', () => {
  test('convite: info, ativação, uso único e sessão nova', async () => {
    const root = await createActiveUser({ systemRole: 'admin' });
    const created = await admin.create(root, { name: 'Primo', email: uniqueEmail('primo') });
    assert.equal(created.user.status, 'pending');
    assert.match(created.activation.path, /^\/#\/ativar\//);

    const info = await auth.activationInfo(created.activation.token);
    assert.equal(info.name, 'Primo');

    const newEmail = uniqueEmail('primo-novo');
    const { res, cookies } = fakeRes();
    const me = await auth.activate(
      { token: created.activation.token, name: '  Primo Silva ', email: newEmail.toUpperCase(), password: PASSWORD },
      fakeReq(),
      res,
    );
    assert.equal(me.status, 'active');
    assert.equal(me.name, 'Primo Silva');
    assert.equal(me.email, newEmail);
    assert.ok(cookies.get('kb_session'));

    const row = await prisma.activationToken.findFirstOrThrow({ where: { userId: me.id } });
    assert.notEqual(row.tokenHash, created.activation.token, 'só o hash vai para o banco');

    await rejectsWith(auth.activationInfo(created.activation.token), 404, 'link inválido ou expirado');
    await rejectsWith(
      auth.activate({ token: created.activation.token, name: 'X', email: uniqueEmail('x'), password: PASSWORD }, fakeReq(), fakeRes().res),
      404,
      'link inválido ou expirado',
    );
  });

  test('link expirado é recusado', async () => {
    const pending = await prisma.user.create({ data: { name: 'Expira', status: 'pending' } });
    const link = await activation.create(pending.id);
    await prisma.activationToken.updateMany({ where: { userId: pending.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await rejectsWith(auth.activationInfo(link.token), 404, 'link inválido ou expirado');
  });

  test('link novo invalida o anterior', async () => {
    const pending = await prisma.user.create({ data: { name: 'Dois links', status: 'pending' } });
    const first = await activation.create(pending.id);
    const second = await activation.create(pending.id);
    await rejectsWith(auth.activationInfo(first.token), 404);
    assert.equal((await auth.activationInfo(second.token)).name, 'Dois links');
  });

  test('e-mail já usado dá 409 e não consome o link', async () => {
    const other = await createActiveUser();
    const pending = await prisma.user.create({ data: { name: 'Conflito', status: 'pending' } });
    const link = await activation.create(pending.id);
    await rejectsWith(
      auth.activate({ token: link.token, name: 'C', email: other.email, password: PASSWORD }, fakeReq(), fakeRes().res),
      409,
      'esse e-mail já está em uso',
    );
    assert.equal((await auth.activationInfo(link.token)).name, 'Conflito');
  });

  test('redefinição de senha derruba as sessões antigas', async () => {
    const root = await createActiveUser({ systemRole: 'admin' });
    const user = await createActiveUser();
    const { cookie } = await loginAs(user);
    const link = await admin.activationLink(root, user.id);
    await auth.activate({ token: link.token, name: user.name, email: user.email, password: 'nova-senha-456' }, fakeReq(), fakeRes().res);
    assert.equal(await sessions.resolve(fakeReq({}, { kb_session: cookie })), null);
    await auth.verifyCredentials(user.email, 'nova-senha-456');
  });
});

describe('conta', () => {
  test('troca de senha encerra as outras sessões e mantém a atual', async () => {
    const user = await createActiveUser();
    const a = await loginAs(user);
    const b = await loginAs(user);
    await rejectsWith(account.changePassword(a.ctx, { currentPassword: 'errada-000', newPassword: 'nova-senha-789' }), 400, 'a senha atual está incorreta');
    await rejectsWith(account.changePassword(a.ctx, { currentPassword: PASSWORD, newPassword: 'curta' }), 400);
    assert.deepEqual(await account.changePassword(a.ctx, { currentPassword: PASSWORD, newPassword: 'nova-senha-789' }), { ok: true });
    assert.ok(await sessions.resolve(fakeReq({}, { kb_session: a.cookie })));
    assert.equal(await sessions.resolve(fakeReq({}, { kb_session: b.cookie })), null);
  });

  test('sessões: lista marca a atual; só encerra as próprias', async () => {
    const user = await createActiveUser();
    const stranger = await createActiveUser();
    const a = await loginAs(user);
    const b = await loginAs(user);
    const s = await loginAs(stranger);
    const list = await account.listSessions(a.ctx);
    assert.equal(list.length, 2);
    assert.equal(list.find((x) => x.current)?.id, a.ctx.sessionId);
    await rejectsWith(account.endSession(a.ctx, s.ctx.sessionId ?? ''), 404);
    assert.equal(await account.endSession(a.ctx, b.ctx.sessionId ?? ''), false);
    assert.deepEqual(await account.endOtherSessions(a.ctx), { ok: true, ended: 0 });
  });

  test('e-mail repetido no perfil dá 409', async () => {
    const user = await createActiveUser();
    const other = await createActiveUser();
    await rejectsWith(account.update(user, { email: other.email }), 409, 'esse e-mail já está em uso');
    const me = await account.update(user, { name: '  Novo nome ' });
    assert.equal(me.name, 'Novo nome');
  });
});

describe('tokens de API', () => {
  test('token autentica via Bearer e para de valer ao revogar', async () => {
    const user = await createActiveUser();
    const { ctx } = await loginAs(user);
    const created = await tokens.create(ctx, 'CLI');
    assert.ok(created.token.startsWith('kb_'));
    assert.equal(created.prefix, created.token.slice(0, 10));

    const viaToken = await sessions.resolve(fakeReq({ authorization: `Bearer ${created.token}` }));
    assert.equal(viaToken?.user.id, user.id);
    assert.equal(viaToken?.via, 'token');
    assert.equal(viaToken?.sessionId, null);

    const listed = await tokens.list(user);
    assert.equal(listed.length, 1);
    assert.equal('token' in (listed[0] ?? {}), false, 'a lista nunca devolve o token inteiro');

    if (!viaToken) throw new Error('token deveria autenticar');
    await rejectsWith(tokens.create(viaToken, 'outro'), 403);

    await tokens.revoke(user, created.id);
    assert.equal(await sessions.resolve(fakeReq({ authorization: `Bearer ${created.token}` })), null);
  });
});

describe('membros', () => {
  test('convite por e-mail cria conta pendente com link; repetido dá 409', async () => {
    const owner = await createActiveUser();
    await createProject(owner, 'MEMA');
    await rejectsWith(members.add(owner, 'MEMA', { email: uniqueEmail('novo') }), 400, 'informe o nome da pessoa');

    const email = uniqueEmail('novo');
    const added = await members.add(owner, 'mema', { email, name: 'Gleidson' });
    assert.equal(added.user.status, 'pending');
    assert.equal(added.user.email, email);
    assert.equal(added.member.role, 'member');
    assert.ok(added.activation);
    assert.equal((await auth.activationInfo(added.activation.token)).name, 'Gleidson');

    await rejectsWith(members.add(owner, 'MEMA', { email }), 409, 'essa pessoa já é membro do projeto');

    const existing = await createActiveUser();
    const byEmail = await members.add(owner, 'MEMA', { email: existing.email });
    assert.equal(byEmail.activation, null);
    assert.equal(byEmail.user.id, existing.id);

    const list = await members.list(existing, 'MEMA');
    assert.equal(list.length, 3);
    assert.equal(list[0]?.role, 'admin');
  });

  test('membro comum não gerencia; quem não é membro recebe 404', async () => {
    const owner = await createActiveUser();
    const member = await createActiveUser();
    const outsider = await createActiveUser();
    await createProject(owner, 'MEMB');
    await members.add(owner, 'MEMB', { userId: member.id });
    await rejectsWith(members.add(member, 'MEMB', { userId: outsider.id }), 403);
    await rejectsWith(members.remove(member, 'MEMB', owner.id), 403);
    await rejectsWith(members.list(outsider, 'MEMB'), 404);
    assert.deepEqual(await members.remove(member, 'MEMB', member.id), { ok: true });
  });

  test('o projeto nunca fica sem admin', async () => {
    const owner = await createActiveUser();
    const other = await createActiveUser();
    await createProject(owner, 'MEMC');
    const last = 'o projeto precisa de pelo menos um admin';
    await rejectsWith(members.updateRole(owner, 'MEMC', owner.id, 'member'), 400, last);
    await rejectsWith(members.remove(owner, 'MEMC', owner.id), 400, last);

    await members.add(owner, 'MEMC', { userId: other.id });
    await members.updateRole(owner, 'MEMC', other.id, 'admin');
    assert.deepEqual(await members.updateRole(owner, 'MEMC', owner.id, 'member'), { userId: owner.id, role: 'member' });
    await rejectsWith(members.remove(other, 'MEMC', other.id), 400, last);
  });
});

describe('admin do sistema', () => {
  test('não desativa nem rebaixa a si mesmo', async () => {
    const root = await createActiveUser({ systemRole: 'admin' });
    await rejectsWith(admin.update(root, root.id, { status: 'disabled' }), 400);
    await rejectsWith(admin.update(root, root.id, { systemRole: 'user' }), 400);
  });

  test('sempre sobra um admin ativo', async () => {
    await prisma.user.updateMany({ where: { systemRole: 'admin' }, data: { systemRole: 'user' } });
    const onlyAdmin = await createActiveUser({ systemRole: 'admin' });
    // Contexto desatualizado: quem pede já não é admin no banco (rebaixado em outra aba).
    const stale = await createActiveUser({ systemRole: 'user' });
    const staleCtx: AuthUser = { ...stale, systemRole: 'admin' };
    await rejectsWith(admin.update(staleCtx, onlyAdmin.id, { status: 'disabled' }), 400, 'o sistema precisa de pelo menos um admin ativo');
    await rejectsWith(admin.update(staleCtx, onlyAdmin.id, { systemRole: 'user' }), 400, 'o sistema precisa de pelo menos um admin ativo');
  });

  test('desativar apaga sessões e tokens; reativar volta a ativa', async () => {
    const root = await createActiveUser({ systemRole: 'admin' });
    const user = await createActiveUser();
    const { ctx, cookie } = await loginAs(user);
    const token = await tokens.create(ctx, 'CLI');
    const disabled = await admin.update(root, user.id, { status: 'disabled' });
    assert.equal(disabled.status, 'disabled');
    assert.equal(await sessions.resolve(fakeReq({}, { kb_session: cookie })), null);
    assert.equal(await prisma.apiToken.count({ where: { id: token.id } }), 0);
    await rejectsWith(admin.activationLink(root, user.id), 400);
    assert.equal((await admin.update(root, user.id, { status: 'active' })).status, 'active');
  });

  test('conta sem senha não fica ativa', async () => {
    const root = await createActiveUser({ systemRole: 'admin' });
    const created = await admin.create(root, { name: 'Sem senha', email: uniqueEmail('semsenha') });
    await rejectsWith(admin.update(root, created.user.id, { status: 'active' }), 400, 'essa conta ainda não foi ativada — gere um link de ativação');
    await admin.update(root, created.user.id, { status: 'disabled' });
    assert.equal((await admin.update(root, created.user.id, { status: 'active' })).status, 'pending');
    await rejectsWith(admin.create(root, { name: 'Dup', email: created.user.email ?? '' }), 409, 'esse e-mail já está em uso');
  });

  test('lista conta os projetos de cada pessoa', async () => {
    const root = await createActiveUser({ systemRole: 'admin' });
    await createProject(root, 'ADML');
    const row = (await admin.list()).find((u) => u.id === root.id);
    assert.equal(row?.projectCount, 1);
    assert.equal('passwordHash' in (row ?? {}), false);
  });
});

describe('validação dos DTOs', () => {
  test('mensagens em português e normalização', async () => {
    const { plainToInstance } = await import('class-transformer');
    const { validate } = await import('class-validator');
    const { ActivateDto } = await import('../src/auth/dto/activate.dto');
    const dto = plainToInstance(ActivateDto, { token: 't', name: '  Ana ', email: ' ANA@Teste.dev ', password: 'curta' });
    assert.equal(dto.name, 'Ana');
    assert.equal(dto.email, 'ana@teste.dev');
    const errors = await validate(dto, { stopAtFirstError: true });
    assert.deepEqual(errors.flatMap((e) => Object.values(e.constraints ?? {})), ['a senha precisa ter pelo menos 8 caracteres']);
  });

  test('campo ausente mostra a mensagem do tipo, não a de tamanho', async () => {
    const { plainToInstance } = await import('class-transformer');
    const { validate } = await import('class-validator');
    const { LoginDto } = await import('../src/auth/dto/login.dto');
    const { AddMemberDto } = await import('../src/account/members/dto/add-member.dto');
    const messages = async (cls: new () => object, body: object) =>
      (await validate(plainToInstance(cls, body), { stopAtFirstError: true })).flatMap((e) => Object.values(e.constraints ?? {}));
    assert.deepEqual(await messages(LoginDto, { email: 'a@b.dev' }), ['informe a senha']);
    assert.deepEqual(await messages(LoginDto, { email: 'a@b.dev', password: 'x' }), []);
    assert.deepEqual(await messages(AddMemberDto, { email: 'nao-e-email', role: 'dono' }), ['e-mail inválido', 'papel inválido — use admin ou member']);
  });
});
