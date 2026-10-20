import { Inject, Injectable } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import { AccessService } from '../../access/access.service';
import type { AuthUser } from '../../auth/auth.types';
import { bad, conflict } from '../../common/errors';
import { EventsService } from '../../events/events.service';
import type { Column } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { OBJECT_STORAGE, type ObjectStorage } from '../../storage/types';
import { loadProject, unique, type Db } from '../queries';
import {
  DEFAULT_COLUMNS,
  deriveKey,
  entryColumn,
  normalizeKey,
  optBlock,
  optText,
  optTheme,
  planColumns,
  type PlannedColumn,
} from '../rules';
import type { ProjectInputDto } from './project.dto';

const MAX_NAME = 80;
const MAX_DESCRIPTION = 2000;

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly events: EventsService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  /** Qualquer pessoa logada cria; quem cria vira admin do projeto. */
  async create(user: AuthUser, input: ProjectInputDto): Promise<Api.Project> {
    const name = optText(input?.name, 'name', MAX_NAME);
    if (!name) throw bad('o nome do projeto ("name") é obrigatório');
    const description = optBlock(input.description, 'description', MAX_DESCRIPTION) ?? '';
    const theme = optTheme(input.theme) ?? null;
    const explicitKey = input.key ? normalizeKey(input.key) : null;

    const view = await this.prisma.$transaction(async (tx) => {
      const taken = new Set((await tx.project.findMany({ select: { key: true } })).map((p) => p.key));
      const key = explicitKey ?? deriveKey(name, taken);
      if (taken.has(key)) throw conflict(`já existe um projeto com a chave ${key}`);
      const project = await tx.project.create({
        data: {
          key,
          name,
          description,
          theme,
          columns: { create: DEFAULT_COLUMNS.map((c, position) => ({ ...c, position })) },
          members: { create: { userId: user.id, role: 'admin' } },
        },
      });
      return loadProject(tx, project.id, 'admin');
    });
    this.events.changed({ projectIds: [view.id], userIds: [user.id] });
    return view;
  }

  /** Só admin do projeto. Trocar a chave muda as chaves das issues (calculadas), sem mexer nos números. */
  async update(user: AuthUser, ref: string, input: ProjectInputDto): Promise<Api.Project> {
    const project = await this.access.projectAsAdmin(user, ref);
    const name = optText(input?.name, 'name', MAX_NAME);
    if (name === '') throw bad('o nome do projeto não pode ficar vazio');
    const description = optBlock(input.description, 'description', MAX_DESCRIPTION);
    const theme = optTheme(input.theme);
    const key = input.key !== undefined ? normalizeKey(input.key) : undefined;

    const view = await this.prisma.$transaction(async (tx) => {
      if (key !== undefined && key !== project.key) {
        const other = await tx.project.findFirst({ where: { key, NOT: { id: project.id } }, select: { id: true } });
        if (other) throw conflict(`já existe um projeto com a chave ${key}`);
      }
      if (input.columns !== undefined) {
        const current = await tx.column.findMany({ where: { projectId: project.id } });
        const plan = planColumns(new Set(current.map((c) => c.id)), input.columns);
        await this.applyColumns(tx, project.id, current, plan);
      }
      await tx.project.update({ where: { id: project.id }, data: { name, description, theme, key } });
      return loadProject(tx, project.id, 'admin');
    });
    this.events.changed({ projectIds: [project.id] });
    return view;
  }

  /** Leva issues, comentários, histórico, sprints e vínculos de outros projetos que apontavam para ele. */
  async remove(user: AuthUser, ref: string): Promise<{ deleted: string; issues: number }> {
    const project = await this.access.projectAsAdmin(user, ref);
    const { count, memberIds, linkedProjectIds, keys } = await this.prisma.$transaction(async (tx) => {
      const members = await tx.projectMember.findMany({ where: { projectId: project.id }, select: { userId: true } });
      const incoming = await tx.issueLink.findMany({
        where: { target: { projectId: project.id }, source: { projectId: { not: project.id } } },
        select: { source: { select: { projectId: true } } },
      });
      const files = await tx.attachment.findMany({
        where: { issue: { projectId: project.id } },
        select: { key: true },
      });
      // Issues antes do projeto: a coluna é RESTRICT para as issues, e a ordem da cascata não é garantida.
      const res = await tx.issue.deleteMany({ where: { projectId: project.id } });
      await tx.project.delete({ where: { id: project.id } });
      return {
        count: res.count,
        memberIds: members.map((m) => m.userId),
        linkedProjectIds: incoming.map((l) => l.source.projectId),
        keys: files.map((f) => f.key),
      };
    });
    if (keys.length) await this.storage.deleteMany(keys);
    // Depois de apagar ninguém mais é membro: avisa as contas diretamente.
    this.events.changed({ projectIds: unique([project.id, ...linkedProjectIds]), userIds: memberIds });
    return { deleted: project.key, issues: count };
  }

  /**
   * Aplica a lista completa de colunas. Issues de coluna removida vão para a
   * primeira "todo" (ou a primeira coluna) e o resolvedAt é recalculado.
   */
  private async applyColumns(tx: Db, projectId: string, current: readonly Column[], plan: readonly PlannedColumn[]): Promise<void> {
    const ids: string[] = [];
    for (const [position, c] of plan.entries()) {
      const data = { name: c.name, category: c.category, wipLimit: c.wipLimit, position };
      if (c.id) {
        await tx.column.update({ where: { id: c.id }, data });
        ids.push(c.id);
      } else {
        const created = await tx.column.create({ data: { ...data, projectId } });
        ids.push(created.id);
      }
    }
    const next = plan.map((c, i) => ({ ...c, id: ids[i] ?? '' }));
    const kept = new Set(ids);
    const removed = current.filter((c) => !kept.has(c.id)).map((c) => c.id);
    if (removed.length) {
      await tx.issue.updateMany({ where: { projectId, statusId: { in: removed } }, data: { statusId: entryColumn(next).id } });
      await tx.column.deleteMany({ where: { id: { in: removed } } });
    }
    const doneIds = next.filter((c) => c.category === 'done').map((c) => c.id);
    await tx.issue.updateMany({
      where: { projectId, statusId: { in: doneIds }, resolvedAt: null },
      data: { resolvedAt: new Date() },
    });
    await tx.issue.updateMany({
      where: { projectId, statusId: { notIn: doneIds }, resolvedAt: { not: null } },
      data: { resolvedAt: null },
    });
  }
}
