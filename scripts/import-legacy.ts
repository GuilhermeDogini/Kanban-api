/**
 * Importa o quadro antigo (um JSON, uma pessoa só) para um banco VAZIO.
 *
 *   npm run import:legacy -- --file data/kanban.json --admin-email voce@exemplo.com --admin-password "senha forte"
 *
 * Opções: --admin-name (padrão: settings.me do arquivo). Caminhos relativos a apps/api.
 * O arquivo só é lido. Tudo roda numa transação: ou entra tudo, ou nada.
 *
 * Cada nome de pessoa do arquivo vira uma conta: quem é "eu" vira o admin do
 * sistema (com o e-mail e a senha informados); as outras ficam pendentes, sem
 * e-mail, e recebem um link de ativação impresso no fim.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { config as loadEnv } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import type { ActivationLink } from '@kanban/contract';
import { Category, IssueType, LinkType, Prisma, PrismaClient, Priority, SprintState } from '../src/generated/prisma/client';
import { hashPassword, passwordProblem } from '../src/auth/crypto';
import { fold, isCalendarDate, normalizeEmail } from '../src/common/text';

loadEnv({ path: resolve(__dirname, '../.env'), quiet: true });

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;
/** Nomes que o quadro antigo usava quando não havia "eu" definido. */
const PLACEHOLDERS = new Set(['alguem', 'anonimo']);
const NAME_MAX = 60;
const TX_TIMEOUT_MS = 120_000;

// ------------------------------------------------------------ formato antigo

interface LegacyColumn {
  id: string;
  name: string;
  category: Category;
  wipLimit: number | null;
}

interface LegacyProject {
  id: string;
  key: string;
  name: string;
  description: string;
  theme: string | null;
  nextNumber: number;
  createdAt: Date;
  columns: LegacyColumn[];
}

interface LegacyIssue {
  id: string;
  projectId: string;
  number: number;
  title: string;
  description: string;
  type: IssueType;
  priority: Priority;
  status: string;
  assignee: string | null;
  reporter: string | null;
  labels: string[];
  points: number | null;
  dueDate: string | null;
  epicId: string | null;
  parentId: string | null;
  sprintId: string | null;
  links: Array<{ type: LinkType; targetId: string }>;
  rank: number;
  createdAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
}

interface LegacySprint {
  id: string;
  projectId: string;
  name: string;
  goal: string;
  state: SprintState;
  startDate: string | null;
  endDate: string | null;
  completedAt: Date | null;
  report: { done: number; notDone: number; donePoints: number; notDonePoints: number } | null;
  createdAt: Date;
}

interface LegacyComment {
  id: string;
  issueId: string;
  author: string | null;
  body: string;
  createdAt: Date;
  updatedAt: Date | null;
}

interface LegacyActivity {
  id: string;
  issueId: string;
  at: Date;
  actor: string | null;
  field: string;
  from: string | null;
  to: string | null;
}

interface LegacyData {
  people: string[];
  me: string | null;
  projects: LegacyProject[];
  issues: LegacyIssue[];
  sprints: LegacySprint[];
  comments: LegacyComment[];
  activity: LegacyActivity[];
}

type Raw = Record<string, unknown>;

const isRecord = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const records = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter(isRecord) : []);
const text = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const optText = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const id = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !v) throw new Error(`${what} sem id no arquivo`);
  return v;
};
const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const optNum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const optDate = (v: unknown): Date | null => {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const date = (v: unknown, fallback: Date): Date => optDate(v) ?? fallback;
const calendarDate = (v: unknown): string | null => (typeof v === 'string' && isCalendarDate(v) ? v : null);
function oneOf<T extends string>(v: unknown, allowed: Record<string, T>, fallback: T): T {
  const values: string[] = Object.values(allowed);
  return typeof v === 'string' && values.includes(v) ? (v as T) : fallback;
}

function parseLegacy(json: unknown): LegacyData {
  if (!isRecord(json) || !Array.isArray(json.projects) || !Array.isArray(json.issues)) {
    throw new Error('o arquivo não parece o quadro antigo (faltam "projects" e "issues")');
  }
  const now = new Date();
  const settings = isRecord(json.settings) ? json.settings : {};
  return {
    people: Array.isArray(settings.people) ? settings.people.filter((p): p is string => typeof p === 'string') : [],
    me: optText(settings.me),
    projects: records(json.projects).map((p) => ({
      id: id(p.id, 'projeto'),
      key: text(p.key).trim().toUpperCase(),
      name: text(p.name, 'Projeto').trim() || 'Projeto',
      description: text(p.description),
      theme: optText(p.theme),
      nextNumber: Math.max(1, Math.trunc(num(p.nextNumber, 1))),
      createdAt: date(p.createdAt, now),
      columns: records(p.columns).map((c) => ({
        id: id(c.id, 'coluna'),
        name: text(c.name, 'Coluna').trim() || 'Coluna',
        category: oneOf(c.category, Category, Category.doing),
        wipLimit: optNum(c.wipLimit),
      })),
    })),
    issues: records(json.issues).map((i) => ({
      id: id(i.id, 'issue'),
      projectId: text(i.projectId),
      number: Math.trunc(num(i.number, 0)),
      title: text(i.title, '(sem título)').trim() || '(sem título)',
      description: text(i.description),
      type: oneOf(i.type, IssueType, IssueType.task),
      priority: oneOf(i.priority, Priority, Priority.medium),
      status: text(i.status),
      assignee: optText(i.assignee),
      reporter: optText(i.reporter),
      labels: Array.isArray(i.labels) ? i.labels.filter((l): l is string => typeof l === 'string') : [],
      points: optNum(i.points),
      dueDate: calendarDate(i.dueDate),
      epicId: optText(i.epicId),
      parentId: optText(i.parentId),
      sprintId: optText(i.sprintId),
      links: records(i.links).map((l) => ({ type: oneOf(l.type, LinkType, LinkType.relates), targetId: text(l.targetId) })),
      rank: num(i.rank, 0),
      createdAt: date(i.createdAt, now),
      updatedAt: date(i.updatedAt, date(i.createdAt, now)),
      resolvedAt: optDate(i.resolvedAt),
    })),
    sprints: records(json.sprints).map((s) => {
      const r = isRecord(s.report) ? s.report : null;
      return {
        id: id(s.id, 'sprint'),
        projectId: text(s.projectId),
        name: text(s.name, 'Sprint').trim() || 'Sprint',
        goal: text(s.goal),
        state: oneOf(s.state, SprintState, SprintState.future),
        startDate: calendarDate(s.startDate),
        endDate: calendarDate(s.endDate),
        completedAt: optDate(s.completedAt),
        report: r
          ? { done: num(r.done, 0), notDone: num(r.notDone, 0), donePoints: num(r.donePoints, 0), notDonePoints: num(r.notDonePoints, 0) }
          : null,
        createdAt: date(s.createdAt, now),
      };
    }),
    comments: records(json.comments).map((c) => ({
      id: id(c.id, 'comentário'),
      issueId: text(c.issueId),
      author: optText(c.author),
      body: text(c.body),
      createdAt: date(c.createdAt, now),
      updatedAt: optDate(c.updatedAt),
    })),
    activity: records(json.activity).map((a) => ({
      id: id(a.id, 'histórico'),
      issueId: text(a.issueId),
      at: date(a.at, now),
      actor: optText(a.actor),
      field: text(a.field, 'created'),
      from: typeof a.from === 'string' ? a.from : null,
      to: typeof a.to === 'string' ? a.to : null,
    })),
  };
}

// ------------------------------------------------------------------ pessoas

/** Nome → chave (sem maiúscula nem acento); placeholders e vazios não viram conta. */
function personKey(name: string | null): string | null {
  const trimmed = name?.trim();
  if (!trimmed) return null;
  const key = fold(trimmed);
  return PLACEHOLDERS.has(key) ? null : key;
}

interface People {
  adminKey: string;
  /** chave → nome de exibição */
  names: Map<string, string>;
  /** chave → projetos onde a pessoa aparece */
  projects: Map<string, Set<string>>;
}

function collectPeople(data: LegacyData, adminName: string): People {
  const names = new Map<string, string>();
  const projects = new Map<string, Set<string>>();
  const add = (name: string | null, projectId?: string): void => {
    const key = personKey(name);
    if (!key || !name) return;
    if (!names.has(key)) names.set(key, name.trim().slice(0, NAME_MAX));
    if (!projectId) return;
    const set = projects.get(key) ?? new Set<string>();
    set.add(projectId);
    projects.set(key, set);
  };
  const adminKey = personKey(adminName);
  if (!adminKey) throw new Error(`"${adminName}" não pode ser o nome do admin`);
  names.set(adminKey, adminName.trim().slice(0, NAME_MAX));

  for (const p of data.people) add(p);
  const projectOfIssue = new Map(data.issues.map((i) => [i.id, i.projectId]));
  for (const i of data.issues) {
    add(i.assignee, i.projectId);
    add(i.reporter, i.projectId);
  }
  for (const c of data.comments) add(c.author, projectOfIssue.get(c.issueId));
  for (const a of data.activity) add(a.actor, projectOfIssue.get(a.issueId));
  return { adminKey, names, projects };
}

// ------------------------------------------------------------------- import

interface Args {
  file: string;
  adminEmail: string;
  adminPassword: string;
  adminName: string | null;
}

function fail(message: string): never {
  console.error(`✖ ${message}`);
  process.exit(1);
}

function readArgs(): Args {
  const { values } = parseArgs({
    options: {
      file: { type: 'string' },
      'admin-email': { type: 'string' },
      'admin-password': { type: 'string' },
      'admin-name': { type: 'string' },
    },
    strict: true,
  });
  const adminEmail = normalizeEmail(values['admin-email'] ?? '');
  if (!EMAIL_PATTERN.test(adminEmail)) fail('informe o e-mail do admin: --admin-email voce@exemplo.com');
  const adminPassword = values['admin-password'] ?? '';
  const problem = passwordProblem(adminPassword);
  if (problem) fail(`--admin-password: ${problem}`);
  return {
    file: values.file ? resolve(process.cwd(), values.file) : resolve(__dirname, '../data/kanban.json'),
    adminEmail,
    adminPassword,
    adminName: values['admin-name']?.trim() || null,
  };
}

interface Summary {
  users: number;
  projects: number;
  columns: number;
  members: number;
  issues: number;
  links: number;
  sprints: number;
  comments: number;
  activity: number;
  pending: Array<{ name: string; link: ActivationLink }>;
  warnings: string[];
}

type IssueActivation = (db: Prisma.TransactionClient, userId: string, createdById: string | null) => Promise<ActivationLink>;

async function importAll(prisma: PrismaClient, data: LegacyData, args: Args, issueActivation: IssueActivation): Promise<Summary> {
  const adminName = args.adminName ?? data.me ?? data.people[0] ?? 'Admin';
  const people = collectPeople(data, adminName);
  const passwordHash = await hashPassword(args.adminPassword);
  const warnings: string[] = [];

  return prisma.$transaction(
    async (tx) => {
      const existingProjects = await tx.project.count();
      if (existingProjects > 0) {
        throw new Error(`o banco já tem ${existingProjects} projeto(s) — a importação só roda num banco vazio`);
      }

      // Contas: admin (pode já existir, criado pelo create-admin) e pendentes.
      const userIds = new Map<string, string>();
      const admin = await tx.user.upsert({
        where: { email: args.adminEmail },
        create: { email: args.adminEmail, name: adminName, passwordHash, systemRole: 'admin', status: 'active' },
        update: { name: adminName, passwordHash, systemRole: 'admin', status: 'active' },
      });
      userIds.set(people.adminKey, admin.id);
      for (const [key, name] of people.names) {
        if (key === people.adminKey) continue;
        const user = await tx.user.create({ data: { name, email: null, status: 'pending' } });
        userIds.set(key, user.id);
      }
      const userOf = (name: string | null): string | null => {
        const key = personKey(name);
        return key ? (userIds.get(key) ?? null) : null;
      };

      // Projetos e colunas.
      const columnsByProject = new Map<string, Set<string>>();
      const firstColumn = new Map<string, string>();
      const maxNumber = new Map<string, number>();
      for (const i of data.issues) maxNumber.set(i.projectId, Math.max(maxNumber.get(i.projectId) ?? 0, i.number));
      let columns = 0;
      for (const p of data.projects) {
        if (!PROJECT_KEY.test(p.key)) throw new Error(`chave de projeto inválida no arquivo: "${p.key}"`);
        if (!p.columns.length) throw new Error(`o projeto ${p.key} não tem colunas`);
        await tx.project.create({
          data: {
            id: p.id,
            key: p.key,
            name: p.name,
            description: p.description,
            theme: p.theme,
            nextNumber: Math.max(p.nextNumber, (maxNumber.get(p.id) ?? 0) + 1),
            createdAt: p.createdAt,
            columns: {
              createMany: {
                data: p.columns.map((c, position) => ({
                  id: c.id,
                  name: c.name,
                  category: c.category,
                  wipLimit: c.wipLimit,
                  position,
                })),
              },
            },
          },
        });
        columns += p.columns.length;
        columnsByProject.set(p.id, new Set(p.columns.map((c) => c.id)));
        const todo = p.columns.find((c) => c.category === 'todo') ?? p.columns[0];
        if (todo) firstColumn.set(p.id, todo.id);
      }
      const projectIds = new Set(data.projects.map((p) => p.id));

      // Membros: o admin em todos; as outras pessoas onde aparecem.
      const members: Prisma.ProjectMemberCreateManyInput[] = data.projects.map((p) => ({ projectId: p.id, userId: admin.id, role: 'admin' }));
      for (const [key, projects] of people.projects) {
        const userId = userIds.get(key);
        if (!userId || key === people.adminKey) continue;
        for (const projectId of projects) if (projectIds.has(projectId)) members.push({ projectId, userId, role: 'member' });
      }
      await tx.projectMember.createMany({ data: members });

      // Sprints antes das issues (FK sprintId).
      const sprints = data.sprints.filter((s) => {
        if (projectIds.has(s.projectId)) return true;
        warnings.push(`sprint "${s.name}" ignorada: projeto inexistente`);
        return false;
      });
      await tx.sprint.createMany({
        data: sprints.map((s) => ({
          id: s.id,
          projectId: s.projectId,
          name: s.name,
          goal: s.goal,
          state: s.state,
          startDate: s.startDate,
          endDate: s.endDate,
          completedAt: s.completedAt,
          report: s.report ?? Prisma.DbNull,
          createdAt: s.createdAt,
        })),
      });
      const sprintProject = new Map(sprints.map((s) => [s.id, s.projectId]));

      // Issues: épico e pai ficam para a segunda passada (a ordem do arquivo não respeita FK).
      const issues = data.issues.filter((i) => {
        if (projectIds.has(i.projectId) && i.number > 0) return true;
        warnings.push(`issue ${i.id} ignorada: projeto inexistente ou sem número`);
        return false;
      });
      await tx.issue.createMany({
        data: issues.map((i) => {
          let statusId = i.status;
          if (!columnsByProject.get(i.projectId)?.has(statusId)) {
            statusId = firstColumn.get(i.projectId) ?? statusId;
            warnings.push(`issue ${i.id}: coluna "${i.status}" não existe — foi para a primeira coluna`);
          }
          const sprintId = i.sprintId && sprintProject.get(i.sprintId) === i.projectId ? i.sprintId : null;
          return {
            id: i.id,
            projectId: i.projectId,
            number: i.number,
            title: i.title,
            description: i.description,
            type: i.type,
            priority: i.priority,
            statusId,
            assigneeId: userOf(i.assignee),
            reporterId: userOf(i.reporter),
            labels: i.labels,
            points: i.points,
            dueDate: i.dueDate,
            sprintId,
            rank: i.rank,
            createdAt: i.createdAt,
            updatedAt: i.updatedAt,
            resolvedAt: i.resolvedAt,
          };
        }),
      });
      const issueProject = new Map(issues.map((i) => [i.id, i.projectId]));
      const sameProject = (a: string, b: string | null): b is string => !!b && issueProject.get(b) === issueProject.get(a);
      for (const i of issues) {
        const epicId = sameProject(i.id, i.epicId) ? i.epicId : null;
        const parentId = sameProject(i.id, i.parentId) ? i.parentId : null;
        if (epicId || parentId) await tx.issue.update({ where: { id: i.id }, data: { epicId, parentId } });
      }

      const links: Prisma.IssueLinkCreateManyInput[] = [];
      for (const i of issues) {
        for (const l of i.links) {
          if (l.targetId !== i.id && issueProject.has(l.targetId)) links.push({ sourceId: i.id, targetId: l.targetId, type: l.type });
        }
      }
      const createdLinks = await tx.issueLink.createMany({ data: links, skipDuplicates: true });

      const comments = data.comments.filter((c) => issueProject.has(c.issueId) && c.body.trim());
      await tx.comment.createMany({
        data: comments.map((c) => ({
          id: c.id,
          issueId: c.issueId,
          authorId: userOf(c.author),
          authorName: c.author?.trim() || 'Anônimo',
          body: c.body,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
        })),
      });

      const activity = data.activity.filter((a) => issueProject.has(a.issueId));
      await tx.activity.createMany({
        data: activity.map((a) => ({
          id: a.id,
          issueId: a.issueId,
          at: a.at,
          actorId: userOf(a.actor),
          actorName: a.actor?.trim() || 'Alguém',
          field: a.field,
          from: a.from,
          to: a.to,
        })),
      });

      const pending: Summary['pending'] = [];
      for (const [key, name] of people.names) {
        const userId = userIds.get(key);
        if (!userId || key === people.adminKey) continue;
        pending.push({ name, link: await issueActivation(tx, userId, admin.id) });
      }

      return {
        users: userIds.size,
        projects: data.projects.length,
        columns,
        members: members.length,
        issues: issues.length,
        links: createdLinks.count,
        sprints: sprints.length,
        comments: comments.length,
        activity: activity.length,
        pending,
        warnings,
      };
    },
    { timeout: TX_TIMEOUT_MS, maxWait: 10_000 },
  );
}

async function main(): Promise<void> {
  const args = readArgs();
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) fail('DATABASE_URL não definida (veja apps/api/.env.example)');
  const appUrl = (process.env.APP_URL?.trim() || 'http://localhost:5180').replace(/\/+$/, '');

  let raw: string;
  try {
    raw = readFileSync(args.file, 'utf8');
  } catch (err) {
    fail(`não consegui ler ${args.file}: ${err instanceof Error ? err.message : String(err)}`);
  }
  let data: LegacyData;
  try {
    data = parseLegacy(JSON.parse(raw));
  } catch (err) {
    fail(`${args.file}: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Importado só agora: src/config lê o ambiente ao carregar, depois do .env acima.
  const { issueActivation, activationUrl } = await import('../src/auth/activation.service');

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    const s = await importAll(prisma, data, args, (db, userId, createdById) => issueActivation(db, userId, createdById));
    console.log(`✔ importado de ${args.file}`);
    console.log(`  contas: ${s.users} (1 admin + ${s.pending.length} pendente(s))`);
    console.log(`  projetos: ${s.projects} · colunas: ${s.columns} · membros: ${s.members}`);
    console.log(`  issues: ${s.issues} · vínculos: ${s.links} · sprints: ${s.sprints}`);
    console.log(`  comentários: ${s.comments} · histórico: ${s.activity}`);
    for (const w of s.warnings) console.log(`  ⚠ ${w}`);
    if (s.pending.length) {
      console.log('\nLinks de ativação (mande para cada pessoa; uso único):');
      for (const p of s.pending) {
        console.log(`  ${p.name}: ${activationUrl(p.link, appUrl)}  (vale até ${new Date(p.link.expiresAt).toLocaleString('pt-BR')})`);
      }
    }
    console.log(`\nEntre com ${args.adminEmail}.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => fail(err instanceof Error ? err.message : String(err)));
