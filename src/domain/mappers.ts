import type * as Api from '@kanban/contract';
import type { AuthUser } from '../auth/auth.types';
import type { Activity, Attachment, Column, Comment, Issue, Prisma, Project, Sprint, User } from '../generated/prisma/client';

/** Linhas do banco → objetos do contrato (@kanban/contract). */

const isoOrNull = (d: Date | null): string | null => (d ? d.toISOString() : null);

export const toUserSummary = (u: Pick<User, 'id' | 'name' | 'email' | 'status'>): Api.UserSummary => ({
  id: u.id,
  name: u.name,
  email: u.email,
  status: u.status,
});

export const toMe = (u: AuthUser): Api.Me => ({
  id: u.id,
  name: u.name,
  email: u.email,
  status: u.status,
  systemRole: u.systemRole,
});

export const toColumn = (c: Column): Api.Column => ({
  id: c.id,
  name: c.name,
  category: c.category,
  wipLimit: c.wipLimit,
});

export interface ProjectRow extends Project {
  columns: Column[];
  members: { userId: string; role: Api.ProjectRole }[];
}

export const toProject = (p: ProjectRow, myRole: Api.ProjectRole): Api.Project => ({
  id: p.id,
  key: p.key,
  name: p.name,
  description: p.description,
  theme: p.theme,
  nextNumber: p.nextNumber,
  columns: [...p.columns].sort((a, b) => a.position - b.position).map(toColumn),
  createdAt: p.createdAt.toISOString(),
  members: p.members.map((m) => ({ userId: m.userId, role: m.role })),
  myRole,
});

export interface IssueRow extends Issue {
  linksOut: { type: Api.LinkType; targetId: string }[];
  _count: { comments: number; attachments: number };
}

export const toIssue = (i: IssueRow, projectKey: string): Api.Issue => ({
  id: i.id,
  projectId: i.projectId,
  number: i.number,
  key: `${projectKey}-${i.number}`,
  title: i.title,
  description: i.description,
  type: i.type,
  priority: i.priority,
  status: i.statusId,
  assigneeId: i.assigneeId,
  reporterId: i.reporterId,
  labels: [...i.labels],
  points: i.points,
  dueDate: i.dueDate,
  epicId: i.epicId,
  parentId: i.parentId,
  sprintId: i.sprintId,
  links: i.linksOut.map((l) => ({ type: l.type, targetId: l.targetId })),
  rank: i.rank,
  createdAt: i.createdAt.toISOString(),
  updatedAt: i.updatedAt.toISOString(),
  resolvedAt: isoOrNull(i.resolvedAt),
  commentCount: i._count.comments,
  attachmentCount: i._count.attachments,
});

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function toReport(json: Prisma.JsonValue | null): Api.SprintReport | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  const { done, notDone, donePoints, notDonePoints } = json;
  if (!isCount(done) || !isCount(notDone) || !isCount(donePoints) || !isCount(notDonePoints)) return null;
  return { done, notDone, donePoints, notDonePoints };
}

export const toSprint = (s: Sprint): Api.Sprint => ({
  id: s.id,
  projectId: s.projectId,
  name: s.name,
  goal: s.goal,
  state: s.state,
  startDate: s.startDate,
  endDate: s.endDate,
  completedAt: isoOrNull(s.completedAt),
  report: toReport(s.report),
  createdAt: s.createdAt.toISOString(),
});

export const toAttachment = (a: Attachment): Api.Attachment => ({
  id: a.id,
  issueId: a.issueId,
  commentId: a.commentId,
  authorId: a.authorId,
  authorName: a.authorName,
  name: a.name,
  contentType: a.contentType,
  size: a.size,
  createdAt: a.createdAt.toISOString(),
});

export type CommentRow = Comment & { attachments?: Attachment[] };

export const toComment = (c: CommentRow): Api.Comment => ({
  id: c.id,
  issueId: c.issueId,
  authorId: c.authorId,
  authorName: c.authorName,
  body: c.body,
  createdAt: c.createdAt.toISOString(),
  updatedAt: isoOrNull(c.updatedAt),
  attachments: (c.attachments ?? []).map(toAttachment),
});

export const toActivity = (a: Activity): Api.Activity => ({
  id: a.id,
  issueId: a.issueId,
  at: a.at.toISOString(),
  actorId: a.actorId,
  actorName: a.actorName,
  field: a.field,
  from: a.from,
  to: a.to,
});
