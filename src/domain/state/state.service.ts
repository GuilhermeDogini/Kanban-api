import { Injectable } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import type { AuthUser } from '../../auth/auth.types';
import { EventsService } from '../../events/events.service';
import { PrismaService } from '../../prisma/prisma.service';
import { toActivity, toComment, toIssue, toMe, toProject, toSprint, toUserSummary } from '../mappers';
import { commentInclude, issueInclude, projectInclude, unique } from '../queries';

/**
 * GET /export — backup de tudo o que a pessoa enxerga:
 * {
 *   exportedAt: ISO,
 *   exportedBy: Me,
 *   projects:   Project[]   (com colunas, membros e o papel de quem exportou)
 *   sprints:    Sprint[]
 *   issues:     Issue[]     (com key, links visíveis e commentCount)
 *   comments:   Comment[]   (mais antigos primeiro)
 *   activity:   Activity[]  (mais antigos primeiro)
 *   users:      UserSummary[] (membros, responsáveis, relatores, autores e quem aparece no histórico)
 * }
 */
export interface ExportData {
  exportedAt: string;
  exportedBy: Api.Me;
  projects: Api.Project[];
  sprints: Api.Sprint[];
  issues: Api.Issue[];
  comments: Api.Comment[];
  activity: Api.Activity[];
  users: Api.UserSummary[];
}

interface VisibleData {
  projects: Api.Project[];
  sprints: Api.Sprint[];
  issues: Api.Issue[];
  /** Contas citadas pelos projetos e issues (membros, responsáveis, relatores). */
  userIds: string[];
}

@Injectable()
export class StateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
  ) {}

  async state(user: AuthUser): Promise<Api.BoardState> {
    const rev = this.events.rev;
    const data = await this.visible(user);
    return {
      rev,
      me: toMe(user),
      users: await this.users([user.id, ...data.userIds]),
      projects: data.projects,
      sprints: data.sprints,
      issues: data.issues,
    };
  }

  async export(user: AuthUser): Promise<ExportData> {
    const data = await this.visible(user);
    const issueIds = data.issues.map((i) => i.id);
    const [comments, activity] = await Promise.all([
      this.prisma.comment.findMany({
        where: { issueId: { in: issueIds } },
        include: commentInclude,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.activity.findMany({ where: { issueId: { in: issueIds } }, orderBy: [{ at: 'asc' }, { id: 'asc' }] }),
    ]);
    const authorIds = comments.map((c) => c.authorId).filter((id): id is string => id !== null);
    const actorIds = activity.map((a) => a.actorId).filter((id): id is string => id !== null);
    return {
      exportedAt: new Date().toISOString(),
      exportedBy: toMe(user),
      projects: data.projects,
      sprints: data.sprints,
      issues: data.issues,
      comments: comments.map(toComment),
      activity: activity.map(toActivity),
      users: await this.users([user.id, ...data.userIds, ...authorIds, ...actorIds]),
    };
  }

  /** Projetos de que a pessoa é membro, com sprints e issues — poucas consultas, sem N+1. */
  private async visible(user: AuthUser): Promise<VisibleData> {
    const memberships = await this.prisma.projectMember.findMany({
      where: { userId: user.id },
      select: { projectId: true, role: true },
    });
    const roleOf = new Map(memberships.map((m) => [m.projectId, m.role]));
    const projectIds = [...roleOf.keys()];
    if (!projectIds.length) return { projects: [], sprints: [], issues: [], userIds: [] };

    const [projects, sprints, issues] = await Promise.all([
      this.prisma.project.findMany({
        where: { id: { in: projectIds } },
        include: projectInclude,
        orderBy: [{ createdAt: 'asc' }, { key: 'asc' }],
      }),
      this.prisma.sprint.findMany({ where: { projectId: { in: projectIds } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      this.prisma.issue.findMany({
        where: { projectId: { in: projectIds } },
        include: issueInclude(user.id),
        orderBy: [{ rank: 'asc' }, { number: 'asc' }],
      }),
    ]);
    const keyOf = new Map(projects.map((p) => [p.id, p.key]));
    const userIds = [
      ...projects.flatMap((p) => p.members.map((m) => m.userId)),
      ...issues.flatMap((i) => [i.assigneeId, i.reporterId]).filter((id): id is string => id !== null),
    ];
    return {
      projects: projects.map((p) => toProject(p, roleOf.get(p.id) ?? 'member')),
      sprints: sprints.map(toSprint),
      issues: issues.map((i) => toIssue(i, keyOf.get(i.projectId) ?? '?')),
      userIds,
    };
  }

  private async users(ids: readonly string[]): Promise<Api.UserSummary[]> {
    const rows = await this.prisma.user.findMany({
      where: { id: { in: unique(ids) } },
      select: { id: true, name: true, email: true, status: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toUserSummary);
  }
}
