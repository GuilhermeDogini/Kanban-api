/**
 * Regras do quadro que não dependem do banco: validação dos campos,
 * chaves de projeto, colunas, pessoas, ordem (rank) e histórico legível.
 *
 * Convenção de entrada: `undefined` = campo não enviado (não mexe); `null` = limpar.
 */
import type { Category, IssueType, LinkType, Priority } from '@kanban/contract';
import { bad } from '../common/errors';
import { fold, isCalendarDate } from '../common/text';

export const ISSUE_TYPES: readonly IssueType[] = ['epic', 'story', 'task', 'bug', 'subtask'];
export const TYPE_LABEL: Readonly<Record<IssueType, string>> = {
  epic: 'Épico',
  story: 'História',
  task: 'Tarefa',
  bug: 'Bug',
  subtask: 'Subtarefa',
};
export const PRIORITIES: readonly Priority[] = ['highest', 'high', 'medium', 'low', 'lowest'];
export const PRIORITY_LABEL: Readonly<Record<Priority, string>> = {
  highest: 'Mais alta',
  high: 'Alta',
  medium: 'Média',
  low: 'Baixa',
  lowest: 'Mais baixa',
};
export const CATEGORIES: readonly Category[] = ['todo', 'doing', 'done'];
export const LINK_TYPES: readonly LinkType[] = ['blocks', 'relates', 'duplicates'];
export const LINK_LABEL: Readonly<Record<LinkType, string>> = {
  blocks: 'bloqueia',
  relates: 'relaciona-se com',
  duplicates: 'duplica',
};

export const RANK_STEP = 1024;
export const MIN_RANK_GAP = 1e-6;
export const MAX_COLUMNS = 12;
export const MAX_LABELS = 15;

export const PROJECT_KEY = /^[A-Z][A-Z0-9]{1,9}$/;
export const ISSUE_KEY = /^([A-Z][A-Z0-9]{1,9})-(\d+)$/;
const THEME_ID = /^[a-z0-9-]{1,40}$/;
const ACCENTS = /\p{M}/gu;

export const isIssueType = (v: unknown): v is IssueType => typeof v === 'string' && (ISSUE_TYPES as readonly string[]).includes(v);
export const isPriority = (v: unknown): v is Priority => typeof v === 'string' && (PRIORITIES as readonly string[]).includes(v);
export const isLinkType = (v: unknown): v is LinkType => typeof v === 'string' && (LINK_TYPES as readonly string[]).includes(v);

// ---------------------------------------------------------------- validação

export function optText(v: unknown, field: string, max: number): string | undefined {
  if (v === undefined) return undefined;
  if (v === null) return '';
  if (typeof v !== 'string') throw bad(`"${field}" deve ser texto`);
  const s = v.trim();
  if (s.length > max) throw bad(`"${field}" passa de ${max} caracteres`);
  return s;
}

/** Texto longo (descrição, comentário): preserva a indentação, só apara o fim. */
export function optBlock(v: unknown, field: string, max = 50000): string | undefined {
  if (v === undefined) return undefined;
  if (v === null) return '';
  if (typeof v !== 'string') throw bad(`"${field}" deve ser texto`);
  const s = v.replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  if (s.length > max) throw bad(`"${field}" passa de ${max} caracteres`);
  return s;
}

export function optEnum<T extends string>(v: unknown, field: string, allowed: readonly T[]): T | undefined {
  if (v === undefined) return undefined;
  const hit = allowed.find((a) => a === v);
  if (hit === undefined) throw bad(`"${field}" inválido — use: ${allowed.join(', ')}`);
  return hit;
}

export function optDate(v: unknown, field: string): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw bad(`"${field}" deve ser uma data AAAA-MM-DD`);
  if (!isCalendarDate(v)) throw bad(`"${field}" não é uma data válida`);
  return v;
}

export function optPoints(v: unknown): number | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = typeof v === 'string' ? Number(v.trim().replace(',', '.')) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 999) throw bad('"points" deve ser um número entre 0 e 999');
  return Math.round(n * 10) / 10;
}

export function optLabels(v: unknown): string[] | undefined {
  if (v === undefined) return undefined;
  if (v === null) return [];
  const list: unknown[] = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [v];
  const out: string[] = [];
  for (const raw of list) {
    if (typeof raw !== 'string') throw bad('"labels" deve ser uma lista de textos');
    const label = raw.trim().replace(/\s+/g, '-').slice(0, 40);
    if (label && !out.includes(label)) out.push(label);
  }
  if (out.length > MAX_LABELS) throw bad(`no máximo ${MAX_LABELS} etiquetas por issue`);
  return out;
}

/**
 * Id da paleta de cores do projeto. A API não conhece a lista de temas (ela vive
 * na interface); só garante um formato seguro. Id desconhecido cai no tema padrão.
 */
export function optTheme(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (typeof v !== 'string' || !THEME_ID.test(v)) throw bad('"theme" deve ser o id de um tema (ex.: ambar)');
  return v;
}

/** Referência a outra entidade (id, chave, "active"…): '' vale como null. */
export function optRef(v: unknown, field: string): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== 'string') throw bad(`"${field}" deve ser texto`);
  return v.trim() || null;
}

// ------------------------------------------------------------------ projeto

export function normalizeKey(v: unknown): string {
  if (typeof v !== 'string') throw bad('"key" deve ser texto');
  const k = v.trim().toUpperCase();
  if (!PROJECT_KEY.test(k)) throw bad('a chave do projeto deve ter de 2 a 10 letras ou números e começar com letra (ex.: OCK)');
  return k;
}

/** Iniciais do nome (ou a palavra, se for uma só), sem acentos, até 6 letras; número no fim se colidir. */
export function deriveKey(name: string, taken: ReadonlySet<string>): string {
  const plain = name.normalize('NFD').replace(ACCENTS, '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').trim();
  const words = plain.split(/\s+/).filter(Boolean);
  let base = (words.length > 1 ? words.map((w) => w[0]).join('') : words[0] ?? '').replace(/^[0-9]+/, '');
  if (base.length < 2) base = (words.join('').replace(/^[0-9]+/, '') + 'PRJ').slice(0, 4);
  base = base.slice(0, 6);
  let key = base;
  for (let n = 2; taken.has(key); n += 1) key = `${base}${n}`.slice(0, 10);
  return key;
}

export interface ColumnSpec {
  name: string;
  category: Category;
  wipLimit: number | null;
}

export const DEFAULT_COLUMNS: readonly ColumnSpec[] = [
  { name: 'A fazer', category: 'todo', wipLimit: null },
  { name: 'Em progresso', category: 'doing', wipLimit: 3 },
  { name: 'Em revisão', category: 'doing', wipLimit: null },
  { name: 'Concluído', category: 'done', wipLimit: null },
];

export interface PlannedColumn extends ColumnSpec {
  /** null = coluna nova. */
  id: string | null;
}

/** Valida a lista completa de colunas (na ordem) enviada na edição do projeto. */
export function planColumns(existingIds: ReadonlySet<string>, cols: unknown): PlannedColumn[] {
  if (!Array.isArray(cols) || cols.length === 0) throw bad('o quadro precisa de pelo menos uma coluna');
  if (cols.length > MAX_COLUMNS) throw bad(`no máximo ${MAX_COLUMNS} colunas`);
  const seen = new Set<string>();
  const names = new Set<string>();
  return cols.map((c: unknown, i): PlannedColumn => {
    if (!c || typeof c !== 'object' || Array.isArray(c)) throw bad(`coluna ${i + 1} inválida`);
    const col = c as Record<string, unknown>;
    const name = optText(col.name, `columns[${i}].name`, 40);
    if (!name) throw bad(`a coluna ${i + 1} está sem nome`);
    // Nome repetido deixaria ambíguo o "status" por nome (CLI e API).
    if (names.has(fold(name))) throw bad(`já existe uma coluna chamada "${name}"`);
    names.add(fold(name));
    const id = typeof col.id === 'string' && existingIds.has(col.id) ? col.id : null;
    if (id !== null) {
      if (seen.has(id)) throw bad('a mesma coluna aparece duas vezes');
      seen.add(id);
    }
    const raw = col.wipLimit;
    const wip = raw === null || raw === undefined || raw === '' ? null : Number(raw);
    if (wip !== null && (!Number.isInteger(wip) || wip < 1 || wip > 99)) {
      throw bad(`limite WIP inválido na coluna "${name}" (use 1 a 99 ou vazio)`);
    }
    const category = optEnum(col.category ?? 'doing', `columns[${i}].category`, CATEGORIES) ?? 'doing';
    return { id, name, category, wipLimit: wip };
  });
}

export interface NamedColumn {
  id: string;
  name: string;
  category: Category;
}

/**
 * Coluna por id ou por nome, sem diferenciar maiúsculas nem acentos. Aceita nome
 * exato, começo ou trecho ("prog" acha "Em progresso"), mas só se apontar para UMA coluna.
 */
export function resolveColumn<C extends NamedColumn>(columns: readonly C[], ref: unknown): C {
  if (typeof ref !== 'string' || !ref.trim()) throw bad('"status" inválido');
  const byId = columns.find((c) => c.id === ref);
  if (byId) return byId;
  const q = fold(ref);
  const named = columns.map((c) => ({ c, n: fold(c.name) }));
  const tests: Array<(n: string) => boolean> = [(n) => n === q, (n) => n.startsWith(q), (n) => n.includes(q)];
  for (const test of tests) {
    const hits = named.filter(({ n }) => test(n)).map(({ c }) => c);
    if (hits.length === 1 && hits[0]) return hits[0];
    if (hits.length > 1) {
      throw bad(`"${ref}" serve para mais de uma coluna (${hits.map((c) => c.name).join(', ')}) — seja mais específico`);
    }
  }
  throw bad(`coluna "${ref}" não existe — colunas: ${columns.map((c) => c.name).join(', ')}`);
}

/** Onde cai issue nova (e as de coluna removida): primeira coluna "todo", ou a primeira que houver. */
export function entryColumn<C extends { category: Category }>(columns: readonly C[]): C {
  const col = columns.find((c) => c.category === 'todo') ?? columns[0];
  if (!col) throw bad('o projeto não tem colunas');
  return col;
}

export const doneColumnIds = (columns: readonly { id: string; category: Category }[]): Set<string> =>
  new Set(columns.filter((c) => c.category === 'done').map((c) => c.id));

/** resolvedAt acompanha a coluna: preenchido ao entrar em "done", limpo ao sair. */
export function resolvedAtFor(isDone: boolean, current: Date | null, now: Date): Date | null {
  if (!isDone) return null;
  return current ?? now;
}

// ------------------------------------------------------------------ pessoas

export interface MemberPerson {
  id: string;
  name: string;
  email: string | null;
}

/** Membro do projeto por id, e-mail (sem maiúsculas), nome (sem acento, se único) ou "@me". */
export function resolvePerson(ref: unknown, field: string, members: readonly MemberPerson[], callerId: string): string | null | undefined {
  if (ref === undefined) return undefined;
  if (ref === null) return null;
  if (typeof ref !== 'string') throw bad(`"${field}" deve ser texto`);
  const q = ref.trim();
  if (!q) return null;
  const notMember = () => bad(`"${q}" não é membro do projeto`);
  if (q === '@me') {
    if (!members.some((m) => m.id === callerId)) throw notMember();
    return callerId;
  }
  const byId = members.find((m) => m.id === q);
  if (byId) return byId.id;
  const email = q.toLowerCase();
  const byEmail = members.find((m) => m.email !== null && m.email.toLowerCase() === email);
  if (byEmail) return byEmail.id;
  const name = fold(q);
  const byName = members.filter((m) => fold(m.name) === name);
  if (byName.length === 1 && byName[0]) return byName[0].id;
  if (byName.length > 1) throw bad(`"${q}" é o nome de mais de um membro do projeto — use o e-mail`);
  throw notMember();
}

// ------------------------------------------------------------------- issues

/** O que chega no corpo de POST/PATCH /issues, antes de interpretar. */
export interface RawIssueFields {
  title?: unknown;
  description?: unknown;
  type?: unknown;
  priority?: unknown;
  status?: unknown;
  assignee?: unknown;
  reporter?: unknown;
  labels?: unknown;
  points?: unknown;
  dueDate?: unknown;
  epicId?: unknown;
  epic?: unknown;
  parentId?: unknown;
  parent?: unknown;
  sprintId?: unknown;
  sprint?: unknown;
}

export interface IssueFields {
  title?: string;
  description?: string;
  type?: IssueType;
  priority?: Priority;
  statusId?: string;
  assigneeId?: string | null;
  reporterId?: string | null;
  labels?: string[];
  points?: number | null;
  dueDate?: string | null;
  /** Referências ainda não resolvidas (id ou chave; sprint aceita "active"/"backlog"). */
  epicRef?: string | null;
  parentRef?: string | null;
  sprintRef?: string | null;
}

export interface IssueFieldContext {
  columns: readonly NamedColumn[];
  members: readonly MemberPerson[];
  callerId: string;
}

/** Aceita também os nomes curtos (epic/parent/sprint) — mais fácil via curl e CLI. */
const aliased = (main: unknown, alias: unknown): unknown => (main !== undefined ? main : alias);

export function parseIssueFields(input: RawIssueFields, ctx: IssueFieldContext): IssueFields {
  const f: IssueFields = {};
  if (input.title !== undefined) {
    const title = optText(input.title, 'title', 255);
    if (!title) throw bad('o resumo ("title") não pode ficar vazio');
    f.title = title;
  }
  f.description = optBlock(input.description, 'description');
  f.type = optEnum(input.type, 'type', ISSUE_TYPES);
  f.priority = optEnum(input.priority, 'priority', PRIORITIES);
  f.assigneeId = resolvePerson(input.assignee, 'assignee', ctx.members, ctx.callerId);
  f.reporterId = resolvePerson(input.reporter, 'reporter', ctx.members, ctx.callerId);
  f.labels = optLabels(input.labels);
  f.points = optPoints(input.points);
  f.dueDate = optDate(input.dueDate, 'dueDate');
  if (input.status !== undefined) f.statusId = resolveColumn(ctx.columns, input.status).id;
  f.epicRef = optRef(aliased(input.epicId, input.epic), 'epicId');
  f.parentRef = optRef(aliased(input.parentId, input.parent), 'parentId');
  f.sprintRef = optRef(aliased(input.sprintId, input.sprint), 'sprintId');
  return f;
}

// --------------------------------------------------------------------- rank

export interface RankedPeer {
  id: string;
  rank: number;
}

/**
 * Ordem manual: a issue vai para o meio do caminho entre as vizinhas. `peers` são
 * as outras issues do projeto, em ordem. Devolve null quando o vão ficou menor que
 * MIN_RANK_GAP — aí é preciso rebalancear e calcular de novo.
 */
export function rankBetween(peers: readonly RankedPeer[], aboveId: string | null, belowId: string | null): number | null {
  const sorted = [...peers].sort((x, y) => x.rank - y.rank);
  const ia = aboveId ? sorted.findIndex((p) => p.id === aboveId) : -1;
  const ib = belowId ? sorted.findIndex((p) => p.id === belowId) : -1;
  const a = sorted[ia];
  const b = sorted[ib];
  let lo: number;
  let hi: number;
  if (a && b) [lo, hi] = a.rank <= b.rank ? [a.rank, b.rank] : [b.rank, a.rank];
  else if (a) [lo, hi] = [a.rank, sorted[ia + 1]?.rank ?? a.rank + 2 * RANK_STEP];
  else if (b) [lo, hi] = [sorted[ib - 1]?.rank ?? b.rank - 2 * RANK_STEP, b.rank];
  else throw new Error('rankBetween: nenhuma vizinha encontrada entre as issues do projeto');
  if (hi - lo < MIN_RANK_GAP) return null;
  return (lo + hi) / 2;
}

// ------------------------------------------------------------------ sprints

export interface SprintTopIssue {
  statusId: string;
  points: number | null;
  subtasks: readonly { statusId: string }[];
}

/** Feita = está numa coluna "done" e todas as subtarefas também. */
export function partitionSprintIssues<T extends SprintTopIssue>(tops: readonly T[], doneIds: ReadonlySet<string>): { done: T[]; open: T[] } {
  const done: T[] = [];
  const open: T[] = [];
  for (const i of tops) {
    const allDone = doneIds.has(i.statusId) && i.subtasks.every((k) => doneIds.has(k.statusId));
    (allDone ? done : open).push(i);
  }
  return { done, open };
}

export const sumPoints = (list: readonly { points: number | null }[]): number =>
  Math.round(list.reduce((acc, i) => acc + (i.points ?? 0), 0) * 10) / 10;

// ---------------------------------------------------------------- histórico

export const TRACKED_FIELDS = [
  'title',
  'description',
  'type',
  'priority',
  'status',
  'assignee',
  'reporter',
  'labels',
  'points',
  'dueDate',
  'epicId',
  'parentId',
  'sprintId',
] as const;
export type TrackedField = (typeof TRACKED_FIELDS)[number];
export type TrackedValue = string | number | readonly string[] | null;
export type TrackedValues = Record<TrackedField, TrackedValue>;

export interface TrackedSource {
  title: string;
  description: string;
  type: IssueType;
  priority: Priority;
  statusId: string;
  assigneeId: string | null;
  reporterId: string | null;
  labels: readonly string[];
  points: number | null;
  dueDate: string | null;
  epicId: string | null;
  parentId: string | null;
  sprintId: string | null;
}

export const trackedValues = (i: TrackedSource): TrackedValues => ({
  title: i.title,
  description: i.description,
  type: i.type,
  priority: i.priority,
  status: i.statusId,
  assignee: i.assigneeId,
  reporter: i.reporterId,
  labels: i.labels,
  points: i.points,
  dueDate: i.dueDate,
  epicId: i.epicId,
  parentId: i.parentId,
  sprintId: i.sprintId,
});

export function sameValue(a: TrackedValue, b: TrackedValue): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => v === b[i]);
  return a === b;
}

export function changedFields(before: TrackedValues, after: TrackedValues): TrackedField[] {
  return TRACKED_FIELDS.filter((k) => !sameValue(before[k], after[k]));
}

/** Nomes do momento, para o histórico não guardar ids. */
export interface DescribeLookup {
  column(id: string): string | undefined;
  sprint(id: string): string | undefined;
  /** "CHAVE-n Título". */
  issue(id: string): string | undefined;
  user(id: string): string | undefined;
}

/** Valor legível do momento — o histórico não muda se a coluna (ou a conta) for renomeada depois. */
export function describe(field: TrackedField, v: TrackedValue, lookup: DescribeLookup): string | null {
  if (field === 'sprintId' && !v) return 'Backlog';
  if (v === null || v === '' || (Array.isArray(v) && v.length === 0)) return null;
  const s = Array.isArray(v) ? v.join(', ') : String(v);
  switch (field) {
    case 'status':
      return lookup.column(s) ?? '(coluna removida)';
    case 'sprintId':
      return lookup.sprint(s) ?? '(sprint removida)';
    case 'epicId':
    case 'parentId':
      return lookup.issue(s) ?? '(removida)';
    case 'assignee':
    case 'reporter':
      return lookup.user(s) ?? '(conta removida)';
    case 'type':
      return isIssueType(s) ? TYPE_LABEL[s] : s;
    case 'priority':
      return isPriority(s) ? PRIORITY_LABEL[s] : s;
    case 'description':
      return null;
    default:
      return s;
  }
}
