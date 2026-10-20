import { Injectable } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import { AccessService } from '../../access/access.service';
import type { AuthUser } from '../../auth/auth.types';
import { bad, conflict, notFound } from '../../common/errors';
import { EventsService } from '../../events/events.service';
import { PrismaService } from '../../prisma/prisma.service';
import { findIssueByRef, loadIssue, unique } from '../queries';
import { LINK_LABEL, LINK_TYPES, isLinkType, optEnum } from '../rules';
import type { LinkInputDto } from './issue.dto';

/** Vínculos guardados só no lado de origem; "é bloqueada por" a interface calcula a partir do outro lado. */
@Injectable()
export class LinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly events: EventsService,
  ) {}

  async add(user: AuthUser, issueRef: string, input: LinkInputDto): Promise<Api.Issue> {
    const { issue, project } = await this.access.issue(user, issueRef);
    const type = optEnum(input?.type, 'type', LINK_TYPES);
    if (type === undefined) throw bad('"type" é obrigatório');
    const targetRef = (input.target ?? input.targetId ?? '').trim();
    if (!targetRef) throw bad('"target" é obrigatório (id ou chave da issue)');
    // Vincular entre projetos vale, desde que a pessoa seja membro dos dois.
    const { issue: target, project: targetProject } = await this.access.issue(user, targetRef);
    if (target.id === issue.id) throw bad('uma issue não pode se vincular a ela mesma');

    const view = await this.prisma.$transaction(async (tx) => {
      const dup = await tx.issueLink.findFirst({
        where: {
          OR: [
            { sourceId: issue.id, targetId: target.id, type },
            ...(type === 'relates' ? [{ sourceId: target.id, targetId: issue.id, type }] : []),
          ],
        },
      });
      if (dup) throw conflict('esse vínculo já existe');
      const now = new Date();
      await tx.issueLink.create({ data: { sourceId: issue.id, targetId: target.id, type } });
      await tx.issue.update({ where: { id: issue.id }, data: { updatedAt: now } });
      await tx.activity.create({
        data: {
          issueId: issue.id,
          actorId: user.id,
          actorName: user.name,
          field: 'link',
          from: null,
          to: `${LINK_LABEL[type]} ${targetProject.key}-${target.number}`,
          at: now,
        },
      });
      return loadIssue(tx, issue.id, user.id);
    });
    this.events.changed({ projectIds: unique([project.id, target.projectId]) });
    return view;
  }

  async remove(user: AuthUser, issueRef: string, type: string, targetRef: string): Promise<Api.Issue> {
    const { issue, project } = await this.access.issue(user, issueRef);
    // O destino pode estar num projeto que a pessoa não vê mais; o vínculo, que é dela, ainda pode sair.
    const target = await findIssueByRef(this.prisma, targetRef);
    if (!target || !isLinkType(type)) throw notFound('vínculo não encontrado');

    const view = await this.prisma.$transaction(async (tx) => {
      const res = await tx.issueLink.deleteMany({ where: { sourceId: issue.id, targetId: target.id, type } });
      if (res.count === 0) throw notFound('vínculo não encontrado');
      const targetKey = await tx.project.findUniqueOrThrow({ where: { id: target.projectId }, select: { key: true } });
      const now = new Date();
      await tx.issue.update({ where: { id: issue.id }, data: { updatedAt: now } });
      await tx.activity.create({
        data: {
          issueId: issue.id,
          actorId: user.id,
          actorName: user.name,
          field: 'link',
          from: `${LINK_LABEL[type]} ${targetKey.key}-${target.number}`,
          to: null,
          at: now,
        },
      });
      return loadIssue(tx, issue.id, user.id);
    });
    this.events.changed({ projectIds: unique([project.id, target.projectId]) });
    return view;
  }
}
