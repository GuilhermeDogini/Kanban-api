import type * as Api from '@kanban/contract';
import type { Issue, Prisma } from '../generated/prisma/client';
import { toIssue, toProject } from './mappers';
import { ISSUE_KEY, RANK_STEP, type MemberPerson } from './rules';

/** Cliente do Prisma ou a transação em andamento — as consultas abaixo servem para os dois. */
export type Db = Prisma.TransactionClient;

/** Issues de projetos de que a pessoa é membro. */
export const visibleTo = (userId: string) => ({ project: { members: { some: { userId } } } }) satisfies Prisma.IssueWhereInput;

/** O que a visão de uma issue precisa: vínculos (só para issues que quem vê enxerga) e contagem de comentários. */
export const issueInclude = (viewerId: string) =>
  ({
    linksOut: {
      where: { target: visibleTo(viewerId) },
      select: { type: true, targetId: true },
      orderBy: { createdAt: 'asc' },
    },
    _count: { select: { comments: true, attachments: { where: { status: 'ready' } } } },
  }) satisfies Prisma.IssueInclude;

export const projectInclude = {
  columns: { orderBy: { position: 'asc' } },
  members: { select: { userId: true, role: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.ProjectInclude;

/** Anexos prontos do comentário, na ordem em que chegaram. */
export const commentInclude = {
  attachments: {
    where: { status: 'ready' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.CommentInclude;

export async function loadIssue(db: Db, issueId: string, viewerId: string): Promise<Api.Issue> {
  const row = await db.issue.findUniqueOrThrow({
    where: { id: issueId },
    include: { ...issueInclude(viewerId), project: { select: { key: true } } },
  });
  return toIssue(row, row.project.key);
}

export async function loadProject(db: Db, projectId: string, myRole: Api.ProjectRole): Promise<Api.Project> {
  const row = await db.project.findUniqueOrThrow({ where: { id: projectId }, include: projectInclude });
  return toProject(row, myRole);
}

/** Issue por id ou chave (PROJ-12). Com `viewerId`, só entre as que a pessoa pode ver. */
export async function findIssueByRef(db: Db, ref: string, viewerId?: string): Promise<Issue | null> {
  const ref0 = ref.trim();
  if (!ref0) return null;
  const membership = viewerId ? { members: { some: { userId: viewerId } } } : {};
  const byId = await db.issue.findFirst({ where: { id: ref0, project: membership } });
  if (byId) return byId;
  const m = ref0.toUpperCase().match(ISSUE_KEY);
  if (!m) return null;
  return db.issue.findFirst({ where: { number: Number(m[2]), project: { key: m[1], ...membership } } });
}

export async function projectMembers(db: Db, projectId: string): Promise<MemberPerson[]> {
  const rows = await db.projectMember.findMany({
    where: { projectId },
    select: { user: { select: { id: true, name: true, email: true } } },
  });
  return rows.map((r) => r.user);
}

/** Serializa mudanças concorrentes no mesmo projeto (ex.: duas sprints iniciadas ao mesmo tempo). */
export async function lockProject(db: Db, projectId: string): Promise<void> {
  await db.$queryRaw`SELECT id FROM "Project" WHERE id = ${projectId} FOR UPDATE`;
}

/** Fim da fila: maior rank do projeto + RANK_STEP. */
export async function bottomRank(db: Db, projectId: string): Promise<number> {
  const agg = await db.issue.aggregate({ where: { projectId }, _max: { rank: true } });
  return Math.max(agg._max.rank ?? 0, 0) + RANK_STEP;
}

/** Renumera as issues do projeto de RANK_STEP em RANK_STEP, preservando a ordem. */
export async function rebalanceRanks(db: Db, projectId: string): Promise<void> {
  await db.$executeRaw`
    UPDATE "Issue" AS i
    SET "rank" = (r.n * ${RANK_STEP})::double precision
    FROM (
      SELECT id, ROW_NUMBER() OVER (ORDER BY "rank", "number") AS n
      FROM "Issue"
      WHERE "projectId" = ${projectId}
    ) AS r
    WHERE i.id = r.id`;
}

export const unique = <T>(list: readonly T[]): T[] => [...new Set(list)];
