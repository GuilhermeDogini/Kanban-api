import { Inject, Injectable } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import { AccessService } from '../../access/access.service';
import type { AuthUser } from '../../auth/auth.types';
import { bad, notFound } from '../../common/errors';
import { EventsService } from '../../events/events.service';
import type { Issue } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { OBJECT_STORAGE, type ObjectStorage } from '../../storage/types';
import { toActivity, toAttachment, toComment } from '../mappers';
import {
  bottomRank,
  findIssueByRef,
  loadIssue,
  projectMembers,
  rebalanceRanks,
  unique,
  commentInclude,
  type Db,
} from '../queries';
import {
  TYPE_LABEL,
  changedFields,
  describe,
  doneColumnIds,
  entryColumn,
  parseIssueFields,
  rankBetween,
  resolvedAtFor,
  trackedValues,
  type DescribeLookup,
  type IssueFields,
  type TrackedField,
  type TrackedSource,
  type TrackedValues,
} from '../rules';
import type { IssueInputDto } from './issue.dto';

/** Campos da issue que as regras de hierarquia mexem; `id` null = issue nova. */
interface IssueDraft extends TrackedSource {
  id: string | null;
  labels: string[];
}

type RelationFields = Pick<IssueFields, 'type' | 'epicRef' | 'parentRef' | 'sprintRef'>;

@Injectable()
export class IssuesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly events: EventsService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async get(user: AuthUser, ref: string): Promise<Api.IssueDetail> {
    const { issue } = await this.access.issue(user, ref);
    const [view, comments, activity, files] = await Promise.all([
      loadIssue(this.prisma, issue.id, user.id),
      this.prisma.comment.findMany({
        where: { issueId: issue.id },
        include: commentInclude,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.activity.findMany({ where: { issueId: issue.id }, orderBy: [{ at: 'asc' }, { id: 'asc' }] }),
      this.prisma.attachment.findMany({
        where: { issueId: issue.id, status: 'ready', commentId: null },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    return { issue: view, comments: comments.map(toComment), activity: activity.map(toActivity), attachments: files.map(toAttachment) };
  }

  async create(user: AuthUser, input: IssueInputDto): Promise<Api.Issue> {
    const { project } = await this.access.project(user, await this.pickProjectRef(user, input));
    const view = await this.prisma.$transaction(async (tx) => {
      const columns = await tx.column.findMany({ where: { projectId: project.id }, orderBy: { position: 'asc' } });
      const members = await projectMembers(tx, project.id);
      const f = parseIssueFields(input, { columns, members, callerId: user.id });
      if (!f.title) throw bad('o resumo ("title") é obrigatório');

      const draft: IssueDraft = {
        id: null,
        title: f.title,
        description: f.description ?? '',
        type: 'task',
        priority: f.priority ?? 'medium',
        statusId: f.statusId ?? entryColumn(columns).id,
        assigneeId: f.assigneeId ?? null,
        reporterId: f.reporterId !== undefined ? f.reporterId : user.id,
        labels: f.labels ?? [],
        points: f.points ?? null,
        dueDate: f.dueDate ?? null,
        epicId: null,
        parentId: null,
        sprintId: null,
      };
      await this.resolveRelations(tx, user.id, project.id, draft, { ...f, type: f.type ?? 'task' });

      // O incremento trava a linha do projeto: números e o rank do fim não colidem entre criações simultâneas.
      const { nextNumber } = await tx.project.update({
        where: { id: project.id },
        data: { nextNumber: { increment: 1 } },
        select: { nextNumber: true },
      });
      const now = new Date();
      const created = await tx.issue.create({
        data: {
          projectId: project.id,
          number: nextNumber - 1,
          title: draft.title,
          description: draft.description,
          type: draft.type,
          priority: draft.priority,
          statusId: draft.statusId,
          assigneeId: draft.assigneeId,
          reporterId: draft.reporterId,
          labels: draft.labels,
          points: draft.points,
          dueDate: draft.dueDate,
          epicId: draft.epicId,
          parentId: draft.parentId,
          sprintId: draft.sprintId,
          rank: await bottomRank(tx, project.id),
          resolvedAt: resolvedAtFor(doneColumnIds(columns).has(draft.statusId), null, now),
        },
      });
      await tx.activity.create({
        data: { issueId: created.id, actorId: user.id, actorName: user.name, field: 'created', at: now },
      });
      return loadIssue(tx, created.id, user.id);
    });
    this.events.changed({ projectIds: [project.id] });
    return view;
  }

  async update(user: AuthUser, ref: string, input: IssueInputDto): Promise<Api.Issue> {
    const { issue: found, project } = await this.access.issue(user, ref);
    const { view, changed } = await this.prisma.$transaction(async (tx) => {
      const issue = await tx.issue.findUniqueOrThrow({ where: { id: found.id } });
      const columns = await tx.column.findMany({ where: { projectId: project.id }, orderBy: { position: 'asc' } });
      const members = await projectMembers(tx, project.id);
      const f = parseIssueFields(input, { columns, members, callerId: user.id });

      if (f.type !== undefined && f.type !== issue.type && (f.type === 'subtask' || f.type === 'epic')) {
        const kids = await tx.issue.count({ where: { parentId: issue.id } });
        if (kids) {
          throw bad(`esta issue tem ${kids} subtarefa(s); tire-as antes de transformá-la em ${TYPE_LABEL[f.type].toLowerCase()}`);
        }
      }

      const draft: IssueDraft = {
        id: issue.id,
        title: f.title ?? issue.title,
        description: f.description ?? issue.description,
        type: issue.type,
        priority: f.priority ?? issue.priority,
        statusId: f.statusId ?? issue.statusId,
        assigneeId: f.assigneeId !== undefined ? f.assigneeId : issue.assigneeId,
        reporterId: f.reporterId !== undefined ? f.reporterId : issue.reporterId,
        labels: f.labels ?? issue.labels,
        points: f.points !== undefined ? f.points : issue.points,
        dueDate: f.dueDate !== undefined ? f.dueDate : issue.dueDate,
        epicId: issue.epicId,
        parentId: issue.parentId,
        sprintId: issue.sprintId,
      };
      const touchesRelations = [f.type, f.epicRef, f.parentRef, f.sprintRef].some((v) => v !== undefined);
      if (touchesRelations) await this.resolveRelations(tx, user.id, project.id, draft, f);

      const reorder = input.aboveId !== undefined || input.belowId !== undefined;
      const ranked = reorder ? await this.rankFor(tx, issue, user.id, input.aboveId, input.belowId) : null;
      const rankChanged = ranked !== null && (ranked.rebalanced || ranked.rank !== issue.rank);

      const before = trackedValues(issue);
      const after = trackedValues(draft);
      const fields = changedFields(before, after);
      if (!fields.length && !rankChanged) return { view: await loadIssue(tx, issue.id, user.id), changed: false };

      const now = new Date();
      await tx.issue.update({
        where: { id: issue.id },
        data: {
          title: draft.title,
          description: draft.description,
          type: draft.type,
          priority: draft.priority,
          statusId: draft.statusId,
          assigneeId: draft.assigneeId,
          reporterId: draft.reporterId,
          labels: draft.labels,
          points: draft.points,
          dueDate: draft.dueDate,
          epicId: draft.epicId,
          parentId: draft.parentId,
          sprintId: draft.sprintId,
          rank: ranked?.rank ?? issue.rank,
          resolvedAt: resolvedAtFor(doneColumnIds(columns).has(draft.statusId), issue.resolvedAt, now),
          // Só reordenar não conta como edição.
          updatedAt: fields.length ? now : issue.updatedAt,
        },
      });
      if (draft.type !== 'subtask' && fields.includes('sprintId')) {
        await tx.issue.updateMany({ where: { parentId: issue.id }, data: { sprintId: draft.sprintId } });
      }
      if (issue.type === 'epic' && draft.type !== 'epic') {
        await tx.issue.updateMany({ where: { epicId: issue.id }, data: { epicId: null } });
      }
      if (fields.length) {
        const lookup = await this.describeLookup(tx, columns, fields, before, after);
        await tx.activity.createMany({
          data: fields.map((field) => ({
            issueId: issue.id,
            actorId: user.id,
            actorName: user.name,
            field,
            from: describe(field, before[field], lookup),
            to: describe(field, after[field], lookup),
            at: now,
          })),
        });
      }
      return { view: await loadIssue(tx, issue.id, user.id), changed: true };
    });
    if (changed) this.events.changed({ projectIds: [project.id] });
    return view;
  }

  /** Leva as subtarefas, comentários, histórico e vínculos (cascata no banco); quem a tinha como épico fica sem. */
  async remove(user: AuthUser, ref: string): Promise<{ deleted: string; count: number }> {
    const { issue, project } = await this.access.issue(user, ref);
    const { count, projectIds, keys } = await this.prisma.$transaction(async (tx) => {
      const kids = await tx.issue.findMany({ where: { parentId: issue.id }, select: { id: true } });
      const ids = [issue.id, ...kids.map((k) => k.id)];
      const [incoming, files] = await Promise.all([
        tx.issueLink.findMany({
          where: { targetId: { in: ids } },
          select: { source: { select: { projectId: true } } },
        }),
        tx.attachment.findMany({ where: { issueId: { in: ids } }, select: { key: true } }),
      ]);
      const res = await tx.issue.deleteMany({ where: { id: { in: ids } } });
      if (res.count === 0) throw notFound(`issue "${ref}" não encontrada`);
      return {
        count: res.count,
        projectIds: unique([project.id, ...incoming.map((l) => l.source.projectId)]),
        keys: files.map((f) => f.key),
      };
    });
    if (keys.length) await this.storage.deleteMany(keys);
    this.events.changed({ projectIds });
    return { deleted: `${project.key}-${issue.number}`, count };
  }

  // ------------------------------------------------------------ auxiliares

  /** Sem "project": usa o projeto da issue pai ou o único projeto de que a pessoa é membro. */
  private async pickProjectRef(user: AuthUser, input: IssueInputDto): Promise<string> {
    const explicit = input.project ?? input.projectId;
    if (typeof explicit === 'string' && explicit.trim()) return explicit.trim();
    const parentRef = input.parentId ?? input.parent;
    if (typeof parentRef === 'string' && parentRef.trim()) {
      const parent = await findIssueByRef(this.prisma, parentRef, user.id);
      if (parent) return parent.projectId;
    }
    const ids = await this.access.visibleProjectIds(user.id);
    if (ids.length === 1 && ids[0]) return ids[0];
    if (!ids.length) throw bad('você ainda não é membro de nenhum projeto — crie um ou peça para ser adicionado');
    throw bad('informe "project" (chave ou id do projeto)');
  }

  private async issueInProject(tx: Db, viewerId: string, ref: string): Promise<Issue> {
    const issue = await findIssueByRef(tx, ref, viewerId);
    if (!issue) throw notFound(`issue "${ref}" não encontrada`);
    return issue;
  }

  /** Tipo, pai, épico e sprint dependem uns dos outros — resolvidos juntos, no rascunho. */
  private async resolveRelations(tx: Db, viewerId: string, projectId: string, draft: IssueDraft, f: RelationFields): Promise<void> {
    if (f.type !== undefined) draft.type = f.type;

    if (draft.type === 'subtask') {
      const ref = f.parentRef !== undefined ? f.parentRef : draft.parentId;
      if (!ref) throw bad('subtarefa precisa de uma issue pai ("parentId")');
      const parent = await this.issueInProject(tx, viewerId, ref);
      if (parent.id === draft.id) throw bad('uma issue não pode ser pai de si mesma');
      if (parent.projectId !== projectId) throw bad('a issue pai precisa ser do mesmo projeto');
      if (parent.type === 'subtask' || parent.type === 'epic') throw bad('a pai de uma subtarefa precisa ser história, tarefa ou bug');
      // Subtarefa herda épico e sprint da pai; o que vier no pedido é ignorado.
      draft.parentId = parent.id;
      draft.epicId = null;
      draft.sprintId = parent.sprintId;
      return;
    }

    if (f.parentRef) throw bad('só subtarefas têm issue pai');
    draft.parentId = null;

    if (draft.type === 'epic') {
      if (f.epicRef) throw bad('um épico não pode ficar dentro de outro épico');
      if (f.sprintRef && f.sprintRef !== 'backlog') throw bad('épicos não entram em sprint');
      draft.epicId = null;
      draft.sprintId = null;
      return;
    }

    if (f.epicRef !== undefined) {
      if (f.epicRef === null) draft.epicId = null;
      else {
        const epic = await this.issueInProject(tx, viewerId, f.epicRef);
        if (epic.type !== 'epic' || epic.projectId !== projectId) throw bad('"epicId" precisa ser um épico do mesmo projeto');
        draft.epicId = epic.id;
      }
    }
    if (f.sprintRef !== undefined) draft.sprintId = await this.resolveSprint(tx, projectId, f.sprintRef);
  }

  private async resolveSprint(tx: Db, projectId: string, ref: string | null): Promise<string | null> {
    if (ref === null || ref === 'backlog') return null;
    if (ref === 'active') {
      const active = await tx.sprint.findFirst({ where: { projectId, state: 'active' } });
      if (!active) throw bad('não há sprint ativa neste projeto');
      return active.id;
    }
    const sprint = await tx.sprint.findUnique({ where: { id: ref } });
    if (!sprint || sprint.projectId !== projectId) throw bad('sprint não encontrada neste projeto');
    if (sprint.state === 'closed') throw bad('não dá para colocar issue numa sprint encerrada');
    return sprint.id;
  }

  /** Rank novo entre as vizinhas; rebalanceia o projeto quando o vão fica pequeno demais. */
  private async rankFor(
    tx: Db,
    issue: Issue,
    viewerId: string,
    aboveRef: unknown,
    belowRef: unknown,
  ): Promise<{ rank: number; rebalanced: boolean }> {
    const neighbour = async (ref: unknown, field: string): Promise<string | null> => {
      if (ref === undefined || ref === null || ref === '') return null;
      if (typeof ref !== 'string') throw bad(`"${field}" deve ser texto`);
      const n = await this.issueInProject(tx, viewerId, ref);
      if (n.projectId !== issue.projectId) throw bad(`"${field}" precisa ser uma issue do mesmo projeto`);
      return n.id === issue.id ? null : n.id;
    };
    const aboveId = await neighbour(aboveRef, 'aboveId');
    const belowId = await neighbour(belowRef, 'belowId');
    if (!aboveId && !belowId) return { rank: issue.rank, rebalanced: false };

    const peers = () =>
      tx.issue.findMany({
        where: { projectId: issue.projectId, id: { not: issue.id } },
        select: { id: true, rank: true },
        orderBy: [{ rank: 'asc' }, { number: 'asc' }],
      });
    const rank = rankBetween(await peers(), aboveId, belowId);
    if (rank !== null) return { rank, rebalanced: false };
    await rebalanceRanks(tx, issue.projectId);
    const again = rankBetween(await peers(), aboveId, belowId);
    if (again === null) throw new Error('rank sem espaço mesmo após rebalancear');
    return { rank: again, rebalanced: true };
  }

  /** Carrega só os nomes que o histórico desta mudança vai citar. */
  private async describeLookup(
    tx: Db,
    columns: readonly { id: string; name: string }[],
    fields: readonly TrackedField[],
    before: TrackedValues,
    after: TrackedValues,
  ): Promise<DescribeLookup> {
    const idsOf = (keys: readonly TrackedField[]) =>
      unique(
        keys
          .filter((k) => fields.includes(k))
          .flatMap((k) => [before[k], after[k]])
          .filter((v): v is string => typeof v === 'string' && v.length > 0),
      );
    const sprintIds = idsOf(['sprintId']);
    const issueIds = idsOf(['epicId', 'parentId']);
    const userIds = idsOf(['assignee', 'reporter']);
    const sprints = sprintIds.length
      ? await tx.sprint.findMany({ where: { id: { in: sprintIds } }, select: { id: true, name: true } })
      : [];
    const issues = issueIds.length
      ? await tx.issue.findMany({
          where: { id: { in: issueIds } },
          select: { id: true, number: true, title: true, project: { select: { key: true } } },
        })
      : [];
    const users = userIds.length ? await tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
    const columnNames = new Map(columns.map((c) => [c.id, c.name]));
    const sprintNames = new Map(sprints.map((s) => [s.id, s.name]));
    const issueLabels = new Map(issues.map((i) => [i.id, `${i.project.key}-${i.number} ${i.title}`]));
    const userNames = new Map(users.map((u) => [u.id, u.name]));
    return {
      column: (id) => columnNames.get(id),
      sprint: (id) => sprintNames.get(id),
      issue: (id) => issueLabels.get(id),
      user: (id) => userNames.get(id),
    };
  }
}
