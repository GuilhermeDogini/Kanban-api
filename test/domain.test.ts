/**
 * Regras do domínio (projetos, issues, sprints, vínculos, comentários, estado).
 * Rodar em apps/api: npx tsx --test test/domain.test.ts
 * Usa SÓ o banco de teste (kanban_test) e limpa as tabelas no começo de cada teste.
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe as group, test } from 'node:test';
import 'reflect-metadata';
import { HttpException, ValidationPipe } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import type { AccessService } from '../src/access/access.service';
import type { AuthUser } from '../src/auth/auth.types';
import type { EventsService } from '../src/events/events.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import type { CommentsService } from '../src/domain/issues/comments.service';
import type { IssuesService } from '../src/domain/issues/issues.service';
import type { LinksService } from '../src/domain/issues/links.service';
import type { ProjectsService } from '../src/domain/projects/projects.service';
import type { SprintsService } from '../src/domain/sprints/sprints.service';
import type { StateService } from '../src/domain/state/state.service';
import {
  deriveKey,
  describe,
  normalizeKey,
  optDate,
  optLabels,
  optPoints,
  partitionSprintIssues,
  planColumns,
  rankBetween,
  resolveColumn,
  resolvePerson,
  type DescribeLookup,
} from '../src/domain/rules';
import { addDays, localDate } from '../src/common/text';
import { CommentInputDto, IssueInputDto, LinkInputDto } from '../src/domain/issues/issue.dto';
import { ProjectInputDto } from '../src/domain/projects/project.dto';

const TEST_DB = 'postgresql://kanban:kanban@localhost:5434/kanban_test?schema=public';
// Antes de qualquer import que leia a configuração (o PrismaService lê DATABASE_URL ao carregar).
process.env.DATABASE_URL = TEST_DB;

/** A mensagem que o HttpErrorFilter mandaria em { error } (o ValidationPipe põe uma lista em response.message). */
function errorText(err: HttpException): string {
  const res = err.getResponse();
  const msg = typeof res === 'object' && res !== null && 'message' in res ? res.message : undefined;
  return Array.isArray(msg) ? msg.map(String).join('; ') : err.message;
}

async function expectHttp(p: Promise<unknown>, status: number, message?: RegExp): Promise<void> {
  await assert.rejects(p, (err: unknown) => {
    assert.ok(err instanceof HttpException, `esperava HttpException, veio ${String(err)}`);
    assert.equal(err.getStatus(), status, errorText(err));
    if (message) assert.match(errorText(err), message);
    return true;
  });
}

const expectBad = (fn: () => unknown, message?: RegExp) =>
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof HttpException);
    assert.equal(err.getStatus(), 400);
    if (message) assert.match(err.message, message);
    return true;
  });

// ------------------------------------------------------------ regras puras

group('rules', () => {
  test('deriveKey: iniciais, palavra única, sem acento, colisão com número', () => {
    assert.equal(deriveKey('Meu Projeto Legal', new Set()), 'MPL');
    assert.equal(deriveKey('Hyläa', new Set()), 'HYLAA');
    assert.equal(deriveKey('Ação', new Set()), 'ACAO');
    assert.equal(deriveKey('Meu Projeto Legal', new Set(['MPL'])), 'MPL2');
    assert.equal(deriveKey('Meu Projeto Legal', new Set(['MPL', 'MPL2'])), 'MPL3');
    assert.equal(deriveKey('X', new Set()), 'XPRJ');
    assert.equal(deriveKey('Organização Completa De Todo Kanban Extra Longo', new Set()), 'OCDTKE');
  });

  test('normalizeKey', () => {
    assert.equal(normalizeKey(' ock '), 'OCK');
    expectBad(() => normalizeKey('1AB'), /chave do projeto/);
    expectBad(() => normalizeKey('A'), /chave do projeto/);
    expectBad(() => normalizeKey(3), /"key" deve ser texto/);
  });

  const cols = [
    { id: 'c1', name: 'A fazer', category: 'todo' as const },
    { id: 'c2', name: 'Em progresso', category: 'doing' as const },
    { id: 'c3', name: 'Em revisão', category: 'doing' as const },
    { id: 'c4', name: 'Concluído', category: 'done' as const },
  ];

  test('resolveColumn: id, exato, começo, trecho, sem acento, ambíguo', () => {
    assert.equal(resolveColumn(cols, 'c3').id, 'c3');
    assert.equal(resolveColumn(cols, 'concluido').id, 'c4');
    assert.equal(resolveColumn(cols, 'CONC').id, 'c4');
    assert.equal(resolveColumn(cols, 'prog').id, 'c2');
    assert.equal(resolveColumn(cols, 'revisao').id, 'c3');
    expectBad(() => resolveColumn(cols, 'em'), /mais de uma coluna \(Em progresso, Em revisão\)/);
    expectBad(() => resolveColumn(cols, 'xyz'), /coluna "xyz" não existe — colunas: A fazer, Em progresso/);
    expectBad(() => resolveColumn(cols, '  '), /"status" inválido/);
  });

  test('planColumns: nomes únicos sem acento, WIP, ids desconhecidos viram novos', () => {
    const plan = planColumns(new Set(['c1']), [
      { id: 'c1', name: 'Fila', category: 'todo', wipLimit: null },
      { id: 'zzz', name: 'Feito', category: 'done', wipLimit: '5' },
      { name: 'Meio' },
    ]);
    assert.deepEqual(plan, [
      { id: 'c1', name: 'Fila', category: 'todo', wipLimit: null },
      { id: null, name: 'Feito', category: 'done', wipLimit: 5 },
      { id: null, name: 'Meio', category: 'doing', wipLimit: null },
    ]);
    expectBad(() => planColumns(new Set(), []), /pelo menos uma coluna/);
    expectBad(() => planColumns(new Set(), [{ name: 'Revisão' }, { name: 'revisao' }]), /já existe uma coluna chamada "revisao"/);
    expectBad(() => planColumns(new Set(['c1']), [{ id: 'c1', name: 'A' }, { id: 'c1', name: 'B' }]), /aparece duas vezes/);
    expectBad(() => planColumns(new Set(), [{ name: 'A', wipLimit: 0 }]), /limite WIP inválido/);
    expectBad(() => planColumns(new Set(), [{ name: '' }]), /sem nome/);
    expectBad(() => planColumns(new Set(), Array.from({ length: 13 }, (_, i) => ({ name: `c${i}` }))), /no máximo 12/);
  });

  test('pontos, etiquetas e datas', () => {
    assert.equal(optPoints('3,5'), 3.5);
    assert.equal(optPoints(2.26), 2.3);
    assert.equal(optPoints(''), null);
    assert.equal(optPoints(undefined), undefined);
    expectBad(() => optPoints(1000), /entre 0 e 999/);
    expectBad(() => optPoints('abc'), /entre 0 e 999/);
    assert.deepEqual(optLabels('front end, api,api'), ['front-end', 'api']);
    assert.deepEqual(optLabels(null), []);
    expectBad(() => optLabels(Array.from({ length: 16 }, (_, i) => `l${i}`)), /no máximo 15/);
    assert.equal(optDate('2026-02-28', 'dueDate'), '2026-02-28');
    assert.equal(optDate(null, 'dueDate'), null);
    expectBad(() => optDate('2026-02-31', 'dueDate'), /não é uma data válida/);
    expectBad(() => optDate('28/02/2026', 'dueDate'), /AAAA-MM-DD/);
  });

  test('rankBetween: meio entre vizinhas, pontas e vão pequeno', () => {
    const peers = [
      { id: 'a', rank: 1024 },
      { id: 'b', rank: 2048 },
    ];
    assert.equal(rankBetween(peers, 'a', 'b'), 1536);
    assert.equal(rankBetween(peers, 'b', null), 2048 + 1024);
    assert.equal(rankBetween(peers, null, 'a'), 0);
    assert.equal(rankBetween(peers, 'a', null), 1536);
    assert.equal(rankBetween([{ id: 'a', rank: 1 }, { id: 'b', rank: 1 + 1e-7 }], 'a', 'b'), null);
  });

  test('resolvePerson: id, e-mail, nome sem acento, @me, não membro, nome repetido', () => {
    const members = [
      { id: 'u1', name: 'Ána Souza', email: 'ana@x.com' },
      { id: 'u2', name: 'Bruno', email: null },
      { id: 'u3', name: 'Carla', email: 'carla@x.com' },
      { id: 'u4', name: 'carla', email: 'carla2@x.com' },
    ];
    assert.equal(resolvePerson('u2', 'assignee', members, 'u1'), 'u2');
    assert.equal(resolvePerson('ANA@X.COM', 'assignee', members, 'u1'), 'u1');
    assert.equal(resolvePerson('ana souza', 'assignee', members, 'u2'), 'u1');
    assert.equal(resolvePerson('@me', 'assignee', members, 'u2'), 'u2');
    assert.equal(resolvePerson(null, 'assignee', members, 'u2'), null);
    assert.equal(resolvePerson('', 'assignee', members, 'u2'), null);
    assert.equal(resolvePerson(undefined, 'assignee', members, 'u2'), undefined);
    expectBad(() => resolvePerson('Zé', 'assignee', members, 'u1'), /"Zé" não é membro do projeto/);
    expectBad(() => resolvePerson('Carla', 'assignee', members, 'u1'), /mais de um membro/);
  });

  test('describe: valores legíveis do momento', () => {
    const lookup: DescribeLookup = {
      column: (id) => (id === 'c1' ? 'A fazer' : undefined),
      sprint: () => undefined,
      issue: (id) => (id === 'i1' ? 'MPL-1 Épico' : undefined),
      user: (id) => (id === 'u1' ? 'Ana' : undefined),
    };
    assert.equal(describe('status', 'c1', lookup), 'A fazer');
    assert.equal(describe('status', 'cX', lookup), '(coluna removida)');
    assert.equal(describe('sprintId', null, lookup), 'Backlog');
    assert.equal(describe('sprintId', 's9', lookup), '(sprint removida)');
    assert.equal(describe('epicId', 'i1', lookup), 'MPL-1 Épico');
    assert.equal(describe('assignee', 'u1', lookup), 'Ana');
    assert.equal(describe('assignee', null, lookup), null);
    assert.equal(describe('type', 'bug', lookup), 'Bug');
    assert.equal(describe('priority', 'highest', lookup), 'Mais alta');
    assert.equal(describe('labels', ['a', 'b'], lookup), 'a, b');
    assert.equal(describe('description', 'texto longo', lookup), null);
    assert.equal(describe('points', 3.5, lookup), '3.5');
  });

  test('partitionSprintIssues: feita só com subtarefas feitas', () => {
    const done = new Set(['D']);
    const { done: ok, open } = partitionSprintIssues(
      [
        { id: 1, statusId: 'D', points: 3, subtasks: [] },
        { id: 2, statusId: 'D', points: 2, subtasks: [{ statusId: 'T' }] },
        { id: 3, statusId: 'T', points: null, subtasks: [] },
      ],
      done,
    );
    assert.deepEqual(ok.map((i) => i.id), [1]);
    assert.deepEqual(open.map((i) => i.id), [2, 3]);
  });
});

// ------------------------------------------------------------------- DTOs

group('DTOs (mesmo ValidationPipe do main.ts)', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true, stopAtFirstError: true });
  const run = (metatype: new () => object, value: unknown) => pipe.transform(value, { type: 'body', metatype });

  test('IssueInput: aceita tipos flexíveis e apelidos, descarta o resto', async () => {
    const out = await run(IssueInputDto, {
      title: 'x',
      points: '3,5',
      labels: 'a, b',
      epic: 'MPL-1',
      sprint: 'active',
      assignee: null,
      hack: 'fora',
    });
    assert.ok(out instanceof IssueInputDto);
    assert.equal(out.points, '3,5');
    assert.equal(out.labels, 'a, b');
    assert.equal(out.epic, 'MPL-1');
    assert.equal(out.sprint, 'active');
    assert.equal(out.assignee, null);
    assert.equal('hack' in out, false);
    assert.deepEqual((await run(IssueInputDto, { labels: ['a', 'b'], points: 2 })).labels, ['a', 'b']);
  });

  test('IssueInput: mensagens em português', async () => {
    await expectHttp(run(IssueInputDto, { type: 'saga' }), 400, /"type" inválido — use: epic, story/);
    await expectHttp(run(IssueInputDto, { points: true }), 400, /"points" deve ser um número entre 0 e 999/);
    await expectHttp(run(IssueInputDto, { labels: [1] }), 400, /"labels" deve ser uma lista de textos/);
    await expectHttp(run(IssueInputDto, { title: 5 }), 400, /"title" deve ser texto/);
  });

  test('Project/Link/Comment', async () => {
    const p = await run(ProjectInputDto, { columns: [{ id: null, name: 'A', category: 'todo', wipLimit: '' }] });
    assert.ok(p instanceof ProjectInputDto);
    await expectHttp(run(ProjectInputDto, { columns: 'x' }), 400, /"columns" deve ser a lista completa/);
    await expectHttp(run(ProjectInputDto, { columns: [{ name: 'A', category: 'feito' }] }), 400, /"category" inválido/);
    await expectHttp(run(LinkInputDto, { target: 'MPL-1' }), 400, /"type" é obrigatório/);
    await expectHttp(run(LinkInputDto, { type: 'causes', target: 'MPL-1' }), 400, /"type" inválido — use: blocks, relates, duplicates/);
    await expectHttp(run(CommentInputDto, {}), 400, /o comentário está vazio/);
  });
});

// ------------------------------------------------------- serviços + banco

interface Services {
  prisma: PrismaService;
  events: EventsService;
  access: AccessService;
  projects: ProjectsService;
  issues: IssuesService;
  comments: CommentsService;
  links: LinksService;
  sprints: SprintsService;
  state: StateService;
}

let s: Services;

before(async () => {
  const [{ PrismaService }, { EventsService }, { AccessService }, p, i, c, l, sp, st] = await Promise.all([
    import('../src/prisma/prisma.service'),
    import('../src/events/events.service'),
    import('../src/access/access.service'),
    import('../src/domain/projects/projects.service'),
    import('../src/domain/issues/issues.service'),
    import('../src/domain/issues/comments.service'),
    import('../src/domain/issues/links.service'),
    import('../src/domain/sprints/sprints.service'),
    import('../src/domain/state/state.service'),
  ]);
  const { config } = await import('../src/config');
  assert.equal(config.databaseUrl, TEST_DB, 'os testes só rodam no banco kanban_test');
  const { DisabledStorage } = await import('../src/storage/disabled.storage');
  const storage = new DisabledStorage();
  const prisma = new PrismaService();
  await prisma.$connect();
  const events = new EventsService();
  const access = new AccessService(prisma);
  s = {
    prisma,
    events,
    access,
    projects: new p.ProjectsService(prisma, access, events, storage),
    issues: new i.IssuesService(prisma, access, events, storage),
    comments: new c.CommentsService(prisma, access, events, storage),
    links: new l.LinksService(prisma, access, events),
    sprints: new sp.SprintsService(prisma, access, events),
    state: new st.StateService(prisma, events),
  };
});

after(async () => {
  await s?.prisma.$disconnect();
});

async function reset(): Promise<void> {
  await s.prisma.$executeRawUnsafe(
    'TRUNCATE "Activity", "Attachment", "Comment", "IssueLink", "Issue", "Sprint", "Column", "ProjectMember", "Project", "User" CASCADE',
  );
}

async function makeUser(name: string, email: string): Promise<AuthUser> {
  const u = await s.prisma.user.create({ data: { name, email, status: 'active' } });
  return { id: u.id, name: u.name, email, status: 'active', systemRole: 'user' };
}

async function addMember(project: Api.Project, user: AuthUser, role: Api.ProjectRole = 'member'): Promise<void> {
  await s.prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role } });
}

const col = (p: Api.Project, name: string): Api.Column => {
  const c = p.columns.find((x) => x.name === name);
  assert.ok(c, `coluna ${name}`);
  return c;
};

group('domínio com banco', () => {
  let ana: AuthUser;
  let bia: AuthUser;
  let zed: AuthUser;
  let proj: Api.Project;

  beforeEach(async () => {
    await reset();
    ana = await makeUser('Ana', 'ana@test.dev');
    bia = await makeUser('Bia Lima', 'bia@test.dev');
    zed = await makeUser('Zed', 'zed@test.dev');
    proj = await s.projects.create(ana, { name: 'Meu Projeto Legal' });
    await addMember(proj, bia);
  });

  test('criar projeto: chave derivada, colunas padrão, quem cria é admin', async () => {
    assert.equal(proj.key, 'MPL');
    assert.equal(proj.myRole, 'admin');
    assert.deepEqual(proj.members, [{ userId: ana.id, role: 'admin' }]);
    assert.deepEqual(
      proj.columns.map((c) => [c.name, c.category, c.wipLimit]),
      [
        ['A fazer', 'todo', null],
        ['Em progresso', 'doing', 3],
        ['Em revisão', 'doing', null],
        ['Concluído', 'done', null],
      ],
    );
    const second = await s.projects.create(bia, { name: 'Meu Projeto Legal', theme: 'neon' });
    assert.equal(second.key, 'MPL2');
    assert.equal(second.theme, 'neon');
    await expectHttp(s.projects.create(bia, { name: 'Outro', key: 'mpl' }), 409, /já existe um projeto com a chave MPL/);
    await expectHttp(s.projects.create(bia, { name: '  ' }), 400, /"name"\) é obrigatório/);
    await expectHttp(s.projects.create(bia, { name: 'T', theme: 'Tema Ruim' }), 400, /"theme"/);
  });

  test('criar issue: coluna todo, relator = quem cria, fim da fila, número e histórico', async () => {
    const a = await s.issues.create(ana, { title: '  Primeira  ' });
    const b = await s.issues.create(bia, { project: 'mpl', title: 'Segunda', points: '2,5', labels: 'x y, z' });
    assert.equal(a.key, 'MPL-1');
    assert.equal(a.title, 'Primeira');
    assert.equal(a.status, col(proj, 'A fazer').id);
    assert.equal(a.reporterId, ana.id);
    assert.equal(a.type, 'task');
    assert.equal(a.priority, 'medium');
    assert.equal(a.rank, 1024);
    assert.equal(b.key, 'MPL-2');
    assert.equal(b.rank, 2048);
    assert.equal(b.reporterId, bia.id);
    assert.equal(b.points, 2.5);
    assert.deepEqual(b.labels, ['x-y', 'z']);
    const detail = await s.issues.get(ana, 'mpl-1');
    assert.deepEqual(detail.activity.map((x) => [x.field, x.actorName]), [['created', 'Ana']]);
    await expectHttp(s.issues.create(ana, { project: 'MPL' }), 400, /o resumo \("title"\) é obrigatório/);
    await expectHttp(s.issues.create(ana, { project: 'MPL', title: 'x', dueDate: '2026-02-30' }), 400, /não é uma data válida/);
  });

  test('criar issue sem "project": único projeto ou projeto da pai; com mais de um precisa informar', async () => {
    const parent = await s.issues.create(ana, { title: 'Pai' });
    await s.projects.create(ana, { name: 'Segundo' });
    await expectHttp(s.issues.create(ana, { title: 'Sem projeto' }), 400, /informe "project"/);
    const sub = await s.issues.create(ana, { title: 'Filha', type: 'subtask', parent: parent.key });
    assert.equal(sub.projectId, proj.id);
    assert.equal(sub.parentId, parent.id);
  });

  test('status por trecho do nome, ambiguidade e resolvedAt', async () => {
    const i = await s.issues.create(ana, { title: 'Mover', status: 'prog' });
    assert.equal(i.status, col(proj, 'Em progresso').id);
    await expectHttp(s.issues.update(ana, i.key, { status: 'em' }), 400, /mais de uma coluna \(Em progresso, Em revisão\)/);
    const done = await s.issues.update(ana, i.key, { status: 'conclu' });
    assert.ok(done.resolvedAt);
    const again = await s.issues.update(ana, i.key, { status: col(proj, 'Concluído').id, title: 'Mover 2' });
    assert.equal(again.resolvedAt, done.resolvedAt, 'continua em done: mantém a data');
    const back = await s.issues.update(ana, i.key, { status: 'a fazer' });
    assert.equal(back.resolvedAt, null);
    const created = await s.issues.create(ana, { title: 'Já feita', status: 'Concluído' });
    assert.ok(created.resolvedAt);
    const { activity } = await s.issues.get(ana, i.id);
    assert.deepEqual(
      activity.filter((a) => a.field === 'status').map((a) => [a.from, a.to]),
      [
        ['Em progresso', 'Concluído'],
        ['Concluído', 'A fazer'],
      ],
    );
  });

  test('rank: meio entre vizinhas, rebalanceamento e reordenar não conta como edição', async () => {
    const a = await s.issues.create(ana, { title: 'A' });
    const b = await s.issues.create(ana, { title: 'B' });
    const c = await s.issues.create(ana, { title: 'C' });
    const moved = await s.issues.update(ana, c.key, { aboveId: a.id, belowId: b.key });
    assert.equal(moved.rank, 1536);
    assert.equal(moved.updatedAt, c.updatedAt);
    assert.equal((await s.issues.get(ana, c.id)).activity.length, 1, 'reordenar não gera histórico');

    await s.prisma.issue.update({ where: { id: a.id }, data: { rank: 1 } });
    await s.prisma.issue.update({ where: { id: b.id }, data: { rank: 1 + 1e-7 } });
    const tight = await s.issues.update(ana, c.key, { aboveId: a.id, belowId: b.id });
    const ranks = await s.prisma.issue.findMany({ where: { projectId: proj.id }, orderBy: { rank: 'asc' }, select: { title: true, rank: true } });
    assert.deepEqual(ranks.map((r) => r.title), ['A', 'C', 'B']);
    assert.equal(ranks[0]?.rank, 1024);
    assert.equal(ranks[2]?.rank, 2048);
    assert.equal(tight.rank, 1536);

    const top = await s.issues.update(ana, b.key, { belowId: a.key });
    assert.ok(top.rank < 1024);
    const zOther = await s.projects.create(ana, { name: 'Outro' });
    const foreign = await s.issues.create(ana, { project: zOther.key, title: 'Fora' });
    await expectHttp(s.issues.update(ana, a.key, { aboveId: foreign.key }), 400, /mesmo projeto/);
  });

  test('épicos e subtarefas', async () => {
    const sprint = await s.sprints.create(ana, { project: 'MPL' });
    const epic = await s.issues.create(ana, { title: 'Épico', type: 'epic' });
    await expectHttp(s.issues.create(ana, { title: 'x', type: 'epic', sprint: sprint.id }), 400, /épicos não entram em sprint/);
    await expectHttp(s.issues.create(ana, { title: 'x', type: 'epic', epic: epic.id }), 400, /épico não pode ficar dentro/);
    await expectHttp(s.issues.create(ana, { title: 'x', type: 'subtask' }), 400, /subtarefa precisa de uma issue pai/);
    await expectHttp(s.issues.create(ana, { title: 'x', type: 'subtask', parent: epic.key }), 400, /história, tarefa ou bug/);
    await expectHttp(s.issues.create(ana, { title: 'x', parentId: epic.key }), 400, /só subtarefas têm issue pai/);

    const story = await s.issues.create(ana, { title: 'História', type: 'story', epic: epic.key, sprint: sprint.id });
    assert.equal(story.epicId, epic.id);
    assert.equal(story.sprintId, sprint.id);
    await expectHttp(s.issues.create(ana, { title: 'x', epicId: story.id }), 400, /precisa ser um épico do mesmo projeto/);

    const sub = await s.issues.create(ana, { title: 'Sub', type: 'subtask', parentId: story.key, sprint: 'backlog', epic: epic.id });
    assert.equal(sub.parentId, story.id);
    assert.equal(sub.sprintId, sprint.id, 'herda a sprint da pai');
    assert.equal(sub.epicId, null, 'não tem épico próprio');

    await expectHttp(s.issues.update(ana, story.key, { type: 'epic' }), 400, /tem 1 subtarefa\(s\).*épico/);
    await expectHttp(s.issues.update(ana, sub.key, { parentId: sub.id }), 400, /pai de si mesma/);

    const toBacklog = await s.issues.update(ana, story.key, { sprintId: null });
    assert.equal(toBacklog.sprintId, null);
    const subNow = await s.prisma.issue.findUniqueOrThrow({ where: { id: sub.id } });
    assert.equal(subNow.sprintId, null, 'subtarefa acompanha a sprint da pai');

    await s.issues.update(ana, epic.key, { type: 'story' });
    const storyNow = await s.prisma.issue.findUniqueOrThrow({ where: { id: story.id } });
    assert.equal(storyNow.epicId, null, 'épico que deixa de ser épico solta as issues');

    const { activity } = await s.issues.get(ana, story.key);
    const sprintLog = activity.find((a) => a.field === 'sprintId');
    assert.deepEqual([sprintLog?.from, sprintLog?.to], ['MPL Sprint 1', 'Backlog']);
  });

  test('responsável precisa ser membro; aceita e-mail, nome sem acento e @me', async () => {
    const i = await s.issues.create(ana, { title: 'Quem', assignee: 'BIA@test.dev' });
    assert.equal(i.assigneeId, bia.id);
    const byName = await s.issues.update(ana, i.key, { assignee: 'bia lima' });
    assert.equal(byName.assigneeId, bia.id);
    const me = await s.issues.update(bia, i.key, { assignee: '@me', reporter: null });
    assert.equal(me.assigneeId, bia.id);
    assert.equal(me.reporterId, null);
    await expectHttp(s.issues.update(ana, i.key, { assignee: 'zed@test.dev' }), 400, /"zed@test.dev" não é membro do projeto/);
    const cleared = await s.issues.update(ana, i.key, { assignee: null });
    assert.equal(cleared.assigneeId, null);
    const log = (await s.issues.get(ana, i.key)).activity.filter((a) => a.field === 'reporter');
    assert.deepEqual(log.map((a) => [a.from, a.to]), [['Ana', null]]);
  });

  test('sprint: iniciar com datas padrão, uma ativa por vez, concluir movendo abertas com subtarefas', async () => {
    const s1 = await s.sprints.create(ana, { project: proj.id, goal: 'Meta' });
    assert.equal(s1.name, 'MPL Sprint 1');
    const s2 = await s.sprints.create(bia, { project: 'MPL', name: 'Próxima' });
    const started = await s.sprints.start(ana, s1.id, {});
    assert.equal(started.state, 'active');
    assert.equal(started.startDate, localDate());
    assert.equal(started.endDate, addDays(localDate(), 14));
    await expectHttp(s.sprints.start(ana, s2.id, {}), 409, /já existe uma sprint ativa: MPL Sprint 1/);
    await expectHttp(s.sprints.start(ana, s1.id, {}), 400, /só dá para iniciar uma sprint futura/);
    await expectHttp(s.sprints.update(ana, s2.id, { startDate: '2026-05-10', endDate: '2026-05-01' }), 400, /fim vem antes/);

    const doneCol = col(proj, 'Concluído').id;
    const feita = await s.issues.create(ana, { title: 'Feita', sprint: 'active', status: doneCol, points: 3 });
    const meio = await s.issues.create(ana, { title: 'Feita mas sub aberta', sprint: 'active', status: doneCol, points: 2 });
    const meioSub = await s.issues.create(ana, { title: 'Sub aberta', type: 'subtask', parent: meio.key });
    const aberta = await s.issues.create(ana, { title: 'Aberta', sprint: 'active', points: 1.5 });
    assert.equal(meioSub.sprintId, s1.id);

    await expectHttp(s.sprints.complete(ana, s1.id, { moveTo: s1.id }), 400, /destino inválido/);
    const result = await s.sprints.complete(ana, s1.id, { moveTo: 'new' });
    assert.equal(result.done, 1);
    assert.equal(result.notDone, 2);
    assert.equal(result.movedTo, 'MPL Sprint 3');
    assert.equal(result.sprint.state, 'closed');
    assert.ok(result.sprint.completedAt);
    assert.deepEqual(result.sprint.report, { done: 1, notDone: 2, donePoints: 3, notDonePoints: 3.5 });

    const rows = await s.prisma.issue.findMany({ where: { projectId: proj.id }, include: { sprint: true } });
    const sprintOf = (id: string) => rows.find((r) => r.id === id)?.sprint?.name ?? null;
    assert.equal(sprintOf(feita.id), 'MPL Sprint 1');
    assert.equal(sprintOf(meio.id), 'MPL Sprint 3');
    assert.equal(sprintOf(meioSub.id), 'MPL Sprint 3');
    assert.equal(sprintOf(aberta.id), 'MPL Sprint 3');

    await expectHttp(s.issues.update(ana, feita.key, { sprint: s1.id }), 400, /sprint encerrada/);
    await expectHttp(s.issues.update(ana, feita.key, { sprint: 'active' }), 400, /não há sprint ativa/);
    const log = (await s.issues.get(ana, aberta.key)).activity.find((a) => a.field === 'sprintId' && a.from === 'MPL Sprint 1');
    assert.equal(log?.to, 'MPL Sprint 3');

    const s3 = await s.prisma.sprint.findFirstOrThrow({ where: { name: 'MPL Sprint 3' } });
    const removed = await s.sprints.remove(ana, s3.id);
    assert.equal(removed.deleted, 'MPL Sprint 3');
    assert.equal(removed.movedToBacklog, 3);
  });

  test('vínculos: repetido recusado (relates nos dois sentidos), auto-vínculo e remoção', async () => {
    const a = await s.issues.create(ana, { title: 'A' });
    const b = await s.issues.create(ana, { title: 'B' });
    const linked = await s.links.add(ana, a.key, { type: 'blocks', target: b.key });
    assert.deepEqual(linked.links, [{ type: 'blocks', targetId: b.id }]);
    await expectHttp(s.links.add(ana, a.key, { type: 'blocks', target: b.id }), 409, /esse vínculo já existe/);
    const reverse = await s.links.add(ana, b.key, { type: 'blocks', target: a.key });
    assert.equal(reverse.links.length, 1);
    await s.links.add(ana, a.key, { type: 'relates', target: b.key });
    await expectHttp(s.links.add(ana, b.key, { type: 'relates', target: a.key }), 409, /esse vínculo já existe/);
    await expectHttp(s.links.add(ana, a.key, { type: 'duplicates', target: a.key }), 400, /ela mesma/);

    const other = await s.projects.create(zed, { name: 'Do Zed' });
    const hidden = await s.issues.create(zed, { project: other.key, title: 'Escondida' });
    await expectHttp(s.links.add(ana, a.key, { type: 'relates', target: hidden.key }), 404);

    const after = await s.links.remove(ana, a.key, 'blocks', b.key);
    assert.deepEqual(after.links, [{ type: 'relates', targetId: b.id }]);
    await expectHttp(s.links.remove(ana, a.key, 'blocks', b.key), 404, /vínculo não encontrado/);
    const log = (await s.issues.get(ana, a.key)).activity.filter((x) => x.field === 'link').map((x) => [x.from, x.to]);
    assert.deepEqual(log, [
      [null, 'bloqueia MPL-2'],
      [null, 'relaciona-se com MPL-2'],
      ['bloqueia MPL-2', null],
    ]);
  });

  test('exclusão em cascata: issue leva subtarefas, comentários e vínculos; épico solta itens; projeto leva tudo', async () => {
    const epic = await s.issues.create(ana, { title: 'Épico', type: 'epic' });
    const parent = await s.issues.create(ana, { title: 'Pai', epic: epic.key });
    await s.issues.create(ana, { title: 'Sub', type: 'subtask', parent: parent.key });
    const other = await s.issues.create(ana, { title: 'Outra', epic: epic.key });
    await s.comments.add(bia, parent.key, { body: 'olá' });
    await s.links.add(ana, other.key, { type: 'blocks', target: parent.key });

    assert.deepEqual(await s.issues.remove(ana, parent.key), { deleted: 'MPL-2', count: 2 });
    assert.equal(await s.prisma.comment.count(), 0);
    assert.equal(await s.prisma.issueLink.count(), 0);
    assert.equal(await s.prisma.issue.count({ where: { projectId: proj.id } }), 2);

    await s.issues.remove(ana, epic.key);
    const otherNow = await s.prisma.issue.findUniqueOrThrow({ where: { id: other.id } });
    assert.equal(otherNow.epicId, null);

    const second = await s.projects.create(ana, { name: 'Segundo' });
    const fromSecond = await s.issues.create(ana, { project: second.key, title: 'Aponta para MPL' });
    await s.links.add(ana, fromSecond.key, { type: 'relates', target: other.key });
    await s.sprints.create(ana, { project: 'MPL' });
    await expectHttp(s.projects.remove(bia, 'MPL'), 403, /só um admin do projeto/);
    assert.deepEqual(await s.projects.remove(ana, 'MPL'), { deleted: 'MPL', issues: 1 });
    assert.equal(await s.prisma.issueLink.count(), 0);
    assert.equal(await s.prisma.sprint.count(), 0);
    assert.equal(await s.prisma.column.count({ where: { projectId: proj.id } }), 0);
  });

  test('não membro recebe 404; membro comum não edita o projeto (403); comentário só autor ou admin', async () => {
    const i = await s.issues.create(ana, { title: 'Privada' });
    const sprint = await s.sprints.create(ana, { project: 'MPL' });
    const comment = await s.comments.add(bia, i.key, { body: 'da Bia\n  indentado  \n\n' });
    assert.equal(comment.body, 'da Bia\n  indentado');
    assert.equal(comment.authorName, 'Bia Lima');

    await expectHttp(s.issues.get(zed, i.key), 404, /não encontrada/);
    await expectHttp(s.issues.update(zed, i.id, { title: 'x' }), 404);
    await expectHttp(s.issues.create(zed, { project: 'MPL', title: 'x' }), 404, /projeto "MPL" não encontrado/);
    await expectHttp(s.projects.update(zed, 'MPL', { name: 'x' }), 404);
    await expectHttp(s.sprints.update(zed, sprint.id, { name: 'x' }), 404, /sprint não encontrada/);
    await expectHttp(s.comments.update(zed, comment.id, { body: 'x' }), 404, /comentário não encontrado/);

    await expectHttp(s.projects.update(bia, 'MPL', { name: 'Renomeado' }), 403, /só um admin do projeto/);
    const ownComment = await s.comments.add(ana, i.key, { body: 'da Ana' });
    await expectHttp(s.comments.update(bia, ownComment.id, { body: 'editado' }), 403, /só quem escreveu/);
    const edited = await s.comments.update(bia, comment.id, { body: 'editado pela Bia' });
    assert.ok(edited.updatedAt);
    assert.deepEqual(await s.comments.remove(ana, comment.id), { ok: true }, 'admin do projeto pode apagar');
    const empty = await s.comments.add(bia, i.key, { body: '   ' });
    assert.equal(empty.body, '');
    assert.deepEqual(empty.attachments, []);
  });

  test('editar projeto: chave nova mantém números, colunas removidas mandam issues para a primeira todo', async () => {
    const i = await s.issues.create(ana, { title: 'Em revisão', status: 'revis' });
    const finished = await s.issues.create(ana, { title: 'Feita', status: 'conclu' });
    const cols = proj.columns;
    const updated = await s.projects.update(ana, 'MPL', {
      key: 'novo',
      theme: null,
      columns: [
        { id: cols[3]?.id, name: 'Pronto', category: 'doing', wipLimit: null },
        { id: null, name: 'Fila', category: 'todo', wipLimit: null },
        { id: cols[1]?.id, name: 'Fazendo', category: 'doing', wipLimit: 2 },
      ],
    });
    assert.equal(updated.key, 'NOVO');
    assert.deepEqual(updated.columns.map((c) => c.name), ['Pronto', 'Fila', 'Fazendo']);
    const fila = col(updated, 'Fila');
    const moved = await s.issues.get(ana, i.id);
    assert.equal(moved.issue.key, 'NOVO-1');
    assert.equal(moved.issue.status, fila.id);
    const wasDone = await s.issues.get(ana, 'novo-2');
    assert.equal(wasDone.issue.status, col(updated, 'Pronto').id);
    assert.equal(wasDone.issue.resolvedAt, null, '"Pronto" deixou de ser done');
    assert.equal(finished.number, 2);

    await expectHttp(
      s.projects.update(ana, 'NOVO', { columns: [{ name: 'Igual' }, { name: 'igual' }] }),
      400,
      /já existe uma coluna chamada/,
    );
    await expectHttp(s.projects.update(ana, 'NOVO', { name: '' }), 400, /não pode ficar vazio/);
    const next = await s.issues.create(ana, { project: 'NOVO', title: 'Depois' });
    assert.equal(next.key, 'NOVO-3');
  });

  test('estado: só projetos de que é membro, papel, usuários citados e vínculos visíveis', async () => {
    const mine = await s.issues.create(ana, { title: 'Minha', assignee: 'bia@test.dev' });
    const other = await s.projects.create(zed, { name: 'Do Zed' });
    await addMember(other, ana);
    const zedIssue = await s.issues.create(zed, { project: other.key, title: 'Do Zed' });
    await s.links.add(ana, mine.key, { type: 'relates', target: zedIssue.key });
    await s.comments.add(ana, mine.key, { body: 'oi' });

    const forAna = await s.state.state(ana);
    assert.equal(forAna.me.id, ana.id);
    assert.equal(forAna.rev, s.events.rev);
    assert.deepEqual(forAna.projects.map((p) => [p.key, p.myRole]), [
      ['MPL', 'admin'],
      [other.key, 'member'],
    ]);
    assert.deepEqual(forAna.users.map((u) => u.name).sort(), ['Ana', 'Bia Lima', 'Zed']);
    const mineView = forAna.issues.find((x) => x.id === mine.id);
    assert.equal(mineView?.commentCount, 1);
    assert.equal(mineView?.key, 'MPL-1');
    assert.deepEqual(mineView?.links, [{ type: 'relates', targetId: zedIssue.id }]);

    const forBia = await s.state.state(bia);
    assert.deepEqual(forBia.projects.map((p) => p.key), ['MPL']);
    assert.deepEqual(forBia.issues.find((x) => x.id === mine.id)?.links, [], 'vínculo para issue invisível some');

    const forZedBefore = await s.state.state(zed);
    assert.equal(forZedBefore.issues.length, 1);

    const exported = await s.state.export(ana);
    assert.equal(exported.issues.length, 2);
    assert.equal(exported.comments.length, 1);
    assert.ok(exported.activity.length >= 3);
  });
});
