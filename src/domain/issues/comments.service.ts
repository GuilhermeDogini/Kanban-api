import { Inject, Injectable } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import { AccessService } from '../../access/access.service';
import type { AuthUser } from '../../auth/auth.types';
import { bad, forbidden, notFound } from '../../common/errors';
import { EventsService } from '../../events/events.service';
import type { Comment } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { OBJECT_STORAGE, type ObjectStorage } from '../../storage/types';
import { toComment } from '../mappers';
import { commentInclude } from '../queries';
import { optBlock } from '../rules';
import type { CommentInputDto } from './issue.dto';

const MAX_COMMENT = 20000;

function parseBody(input: CommentInputDto | undefined, allowEmpty: boolean): string {
  const body = optBlock(input?.body, 'body', MAX_COMMENT) ?? '';
  if (!allowEmpty && !body) throw bad('o comentário está vazio');
  return body;
}

@Injectable()
export class CommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly events: EventsService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async add(user: AuthUser, issueRef: string, input: CommentInputDto): Promise<Api.Comment> {
    const { issue } = await this.access.issue(user, issueRef);
    const body = parseBody(input, true);
    const now = new Date();
    const comment = await this.prisma.$transaction(async (tx) => {
      const created = await tx.comment.create({
        data: { issueId: issue.id, authorId: user.id, authorName: user.name, body, createdAt: now },
      });
      await tx.issue.update({ where: { id: issue.id }, data: { updatedAt: now } });
      return created;
    });
    this.events.changed({ projectIds: [issue.projectId] });
    return toComment({ ...comment, attachments: [] });
  }

  async update(user: AuthUser, id: string, input: CommentInputDto): Promise<Api.Comment> {
    const { comment, projectId, hasFiles } = await this.editable(user, id);
    const body = parseBody(input, hasFiles);
    const updated = await this.prisma.comment.update({
      where: { id: comment.id },
      data: { body, updatedAt: new Date() },
      include: commentInclude,
    });
    this.events.changed({ projectIds: [projectId] });
    return toComment(updated);
  }

  async remove(user: AuthUser, id: string): Promise<{ ok: true }> {
    const { comment, projectId } = await this.editable(user, id);
    const files = await this.prisma.attachment.findMany({ where: { commentId: comment.id }, select: { key: true } });
    await this.prisma.comment.delete({ where: { id: comment.id } });
    if (files.length) await this.storage.deleteMany(files.map((f) => f.key));
    this.events.changed({ projectIds: [projectId] });
    return { ok: true };
  }

  /** Quem não é membro do projeto nem fica sabendo que o comentário existe. */
  private async editable(
    user: AuthUser,
    id: string,
  ): Promise<{ comment: Comment; projectId: string; hasFiles: boolean }> {
    const found = await this.prisma.comment.findUnique({
      where: { id },
      include: { issue: { select: { projectId: true } }, _count: { select: { attachments: { where: { status: 'ready' } } } } },
    });
    const role = found ? await this.access.roleIn(user.id, found.issue.projectId) : null;
    if (!found || !role) throw notFound('comentário não encontrado');
    if (found.authorId !== user.id && role !== 'admin') {
      throw forbidden('só quem escreveu (ou um admin do projeto) pode alterar este comentário');
    }
    const { issue, _count, ...comment } = found;
    return { comment, projectId: issue.projectId, hasFiles: _count.attachments > 0 };
  }
}
