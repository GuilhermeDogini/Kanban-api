import { Injectable } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import { AccessService } from '../../access/access.service';
import type { AuthUser } from '../../auth/auth.types';
import { bad, conflict, notFound } from '../../common/errors';
import { addDays, localDate } from '../../common/text';
import { EventsService } from '../../events/events.service';
import type { Sprint } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { toSprint } from '../mappers';
import { lockProject, type Db } from '../queries';
import { doneColumnIds, optBlock, optDate, optText, partitionSprintIssues, sumPoints } from '../rules';
import type { CompleteSprintDto, CreateSprintDto, UpdateSprintDto } from './sprint.dto';

const MAX_NAME = 80;
const MAX_GOAL = 1000;
const SPRINT_DAYS = 14;

@Injectable()
export class SprintsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly events: EventsService,
  ) {}

  async create(user: AuthUser, input: CreateSprintDto): Promise<Api.Sprint> {
    const ref = (input?.project ?? input?.projectId ?? '').trim();
    if (!ref) throw bad('informe "project" (chave ou id do projeto)');
    const { project } = await this.access.project(user, ref);
    const name = optText(input.name, 'name', MAX_NAME);
    const goal = optBlock(input.goal, 'goal', MAX_GOAL);
    const sprint = await this.prisma.$transaction(async (tx) => {
      await lockProject(tx, project.id);
      return this.newSprint(tx, project.id, project.key, name, goal);
    });
    this.events.changed({ projectIds: [project.id] });
    return toSprint(sprint);
  }

  async update(user: AuthUser, id: string, input: UpdateSprintDto): Promise<Api.Sprint> {
    const found = await this.sprintFor(user, id);
    const name = optText(input?.name, 'name', MAX_NAME);
    if (name === '') throw bad('o nome da sprint não pode ficar vazio');
    const goal = optBlock(input.goal, 'goal', MAX_GOAL);
    const startDate = optDate(input.startDate, 'startDate');
    const endDate = optDate(input.endDate, 'endDate');
    const sprint = await this.prisma.$transaction(async (tx) => {
      const s = await tx.sprint.findUniqueOrThrow({ where: { id: found.id } });
      const nextStart = startDate !== undefined ? startDate : s.startDate;
      const nextEnd = endDate !== undefined ? endDate : s.endDate;
      if (nextStart && nextEnd && nextEnd < nextStart) throw bad('a data de fim vem antes do início');
      return tx.sprint.update({ where: { id: s.id }, data: { name, goal, startDate, endDate } });
    });
    this.events.changed({ projectIds: [sprint.projectId] });
    return toSprint(sprint);
  }

  /** Só uma ativa por projeto. Sem datas: começa hoje e termina em 14 dias. */
  async start(user: AuthUser, id: string, input: UpdateSprintDto): Promise<Api.Sprint> {
    const found = await this.sprintFor(user, id);
    const startInput = optDate(input?.startDate, 'startDate');
    const endInput = optDate(input?.endDate, 'endDate');
    const name = optText(input?.name, 'name', MAX_NAME);
    const goal = optBlock(input?.goal, 'goal', MAX_GOAL);
    const sprint = await this.prisma.$transaction(async (tx) => {
      await lockProject(tx, found.projectId);
      const s = await tx.sprint.findUniqueOrThrow({ where: { id: found.id } });
      if (s.state !== 'future') throw bad('só dá para iniciar uma sprint futura');
      const active = await tx.sprint.findFirst({ where: { projectId: s.projectId, state: 'active' } });
      if (active) throw conflict(`já existe uma sprint ativa: ${active.name}`);
      const startDate = startInput || s.startDate || localDate();
      const endDate = endInput || s.endDate || addDays(startDate, SPRINT_DAYS);
      if (endDate < startDate) throw bad('a data de fim vem antes do início');
      return tx.sprint.update({
        where: { id: s.id },
        data: { state: 'active', startDate, endDate, name: name || undefined, goal },
      });
    });
    this.events.changed({ projectIds: [sprint.projectId] });
    return toSprint(sprint);
  }

  /**
   * Fecha a sprint. Conta como feita a issue que está numa coluna "done" e cujas
   * subtarefas também estão; o resto vai para o destino escolhido, levando as subtarefas junto.
   */
  async complete(user: AuthUser, id: string, input: CompleteSprintDto): Promise<Api.CompleteSprintResult> {
    const found = await this.sprintFor(user, id);
    const moveTo = input?.moveTo?.trim() || 'backlog';
    const result = await this.prisma.$transaction(async (tx) => {
      await lockProject(tx, found.projectId);
      const s = await tx.sprint.findUniqueOrThrow({ where: { id: found.id }, include: { project: true } });
      if (s.state !== 'active') throw bad('só dá para concluir a sprint ativa');

      let target: Sprint | null = null;
      if (moveTo !== 'backlog' && moveTo !== 'new') {
        target = await tx.sprint.findUnique({ where: { id: moveTo } });
        if (!target || target.projectId !== s.projectId || target.state !== 'future') {
          throw bad('destino inválido — use "backlog", "new" ou o id de uma sprint futura');
        }
      }

      const columns = await tx.column.findMany({ where: { projectId: s.projectId }, select: { id: true, category: true } });
      const tops = await tx.issue.findMany({
        where: { sprintId: s.id, type: { not: 'subtask' } },
        select: { id: true, statusId: true, points: true, subtasks: { select: { statusId: true } } },
      });
      const { done, open } = partitionSprintIssues(tops, doneColumnIds(columns));
      if (moveTo === 'new' && open.length) target = await this.newSprint(tx, s.projectId, s.project.key);

      const targetName = target ? target.name : 'Backlog';
      const now = new Date();
      if (open.length) {
        const openIds = open.map((i) => i.id);
        await tx.issue.updateMany({ where: { id: { in: openIds } }, data: { sprintId: target?.id ?? null, updatedAt: now } });
        await tx.issue.updateMany({ where: { parentId: { in: openIds } }, data: { sprintId: target?.id ?? null } });
        await tx.activity.createMany({
          data: openIds.map((issueId) => ({
            issueId,
            actorId: user.id,
            actorName: user.name,
            field: 'sprintId',
            from: s.name,
            to: targetName,
            at: now,
          })),
        });
      }
      const report: Api.SprintReport = {
        done: done.length,
        notDone: open.length,
        donePoints: sumPoints(done),
        notDonePoints: sumPoints(open),
      };
      const closed = await tx.sprint.update({ where: { id: s.id }, data: { state: 'closed', completedAt: now, report: { ...report } } });
      return { sprint: toSprint(closed), movedTo: targetName, done: done.length, notDone: open.length };
    });
    this.events.changed({ projectIds: [found.projectId] });
    return result;
  }

  /** As issues da sprint voltam para o backlog. */
  async remove(user: AuthUser, id: string): Promise<{ deleted: string; movedToBacklog: number }> {
    const found = await this.sprintFor(user, id);
    const moved = await this.prisma.$transaction(async (tx) => {
      const res = await tx.issue.updateMany({ where: { sprintId: found.id }, data: { sprintId: null } });
      await tx.sprint.delete({ where: { id: found.id } });
      return res.count;
    });
    this.events.changed({ projectIds: [found.projectId] });
    return { deleted: found.name, movedToBacklog: moved };
  }

  /** Sprint de um projeto de que a pessoa é membro; para os outros, ela não existe. */
  private async sprintFor(user: AuthUser, id: string): Promise<Sprint> {
    const sprint = await this.prisma.sprint.findUnique({ where: { id } });
    const role = sprint ? await this.access.roleIn(user.id, sprint.projectId) : null;
    if (!sprint || !role) throw notFound('sprint não encontrada');
    return sprint;
  }

  private async newSprint(tx: Db, projectId: string, projectKey: string, name?: string, goal?: string): Promise<Sprint> {
    const count = await tx.sprint.count({ where: { projectId } });
    return tx.sprint.create({
      data: { projectId, name: name || `${projectKey} Sprint ${count + 1}`, goal: goal || '', state: 'future' },
    });
  }
}
