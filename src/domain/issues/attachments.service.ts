import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import { AccessService } from '../../access/access.service';
import type { AuthUser } from '../../auth/auth.types';
import { bad, forbidden, notFound } from '../../common/errors';
import { EventsService } from '../../events/events.service';
import type { Attachment } from '../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_PER_COMMENT,
  ATTACHMENT_MAX_PER_ISSUE,
  ATTACHMENT_NAME_MAX,
  ATTACHMENT_URL_SECONDS,
  isAttachmentType,
  OBJECT_STORAGE,
  type ObjectStorage,
} from '../../storage/types';
import { toAttachment } from '../mappers';
import type { AttachmentInputDto } from './issue.dto';

function parseName(raw: unknown): string {
  if (typeof raw !== 'string') throw bad('"name" deve ser texto');
  const name = raw.replace(/[/\\]/g, '').trim();
  if (!name) throw bad('o nome do arquivo é obrigatório');
  if (name.length > ATTACHMENT_NAME_MAX) throw bad(`o nome do arquivo pode ter no máximo ${ATTACHMENT_NAME_MAX} caracteres`);
  return name;
}

function parseType(raw: unknown): string {
  if (typeof raw !== 'string') throw bad('"contentType" deve ser texto');
  const type = raw.trim().toLowerCase().split(';')[0]?.trim() ?? '';
  if (!isAttachmentType(type)) throw bad('tipo de arquivo não aceito — use JPEG, PNG, GIF, WebP ou PDF');
  return type;
}

function parseSize(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.trim()) : NaN;
  if (!Number.isInteger(n) || n <= 0) throw bad('"size" deve ser um inteiro positivo');
  if (n > ATTACHMENT_MAX_BYTES) throw bad('o arquivo pode ter no máximo 10 MB');
  return n;
}

function sameType(a: string, b: string): boolean {
  return a.trim().toLowerCase().split(';')[0] === b.trim().toLowerCase().split(';')[0];
}

@Injectable()
export class AttachmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly events: EventsService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  async create(user: AuthUser, issueRef: string, input: AttachmentInputDto): Promise<Api.AttachmentUpload> {
    const { issue } = await this.access.issue(user, issueRef);
    return this.start(user, issue.id, input, null);
  }

  async createOnComment(user: AuthUser, commentId: string, input: AttachmentInputDto): Promise<Api.AttachmentUpload> {
    const { issue, comment } = await this.commentOf(user, commentId);
    return this.start(user, issue.id, input, comment.id);
  }

  async completeOnComment(user: AuthUser, commentId: string, id: string): Promise<Api.Attachment> {
    const { issue } = await this.commentOf(user, commentId);
    return this.complete(user, issue.id, id, commentId);
  }

  async urlOnComment(user: AuthUser, commentId: string, id: string): Promise<Api.AttachmentUrl> {
    const { issue } = await this.commentOf(user, commentId);
    return this.url(user, issue.id, id, commentId);
  }

  async removeOnComment(user: AuthUser, commentId: string, id: string): Promise<{ ok: true }> {
    const { issue } = await this.commentOf(user, commentId);
    return this.remove(user, issue.id, id, commentId);
  }

  async complete(user: AuthUser, issueRef: string, id: string, commentId?: string | null): Promise<Api.Attachment> {
    const { issue, attachment } = await this.owned(user, issueRef, id, commentId);
    if (attachment.status === 'ready') return toAttachment(attachment);

    const head = await this.storage.head(attachment.key);
    if (!head) throw bad('o arquivo ainda não chegou ao armazenamento');
    if (head.size !== attachment.size) throw bad('o tamanho do arquivo não bate com o que foi declarado');
    if (head.contentType && !sameType(head.contentType, attachment.contentType)) {
      throw bad('o tipo do arquivo não bate com o que foi declarado');
    }

    const now = new Date();
    const ready = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.attachment.update({ where: { id: attachment.id }, data: { status: 'ready' } });
      await tx.issue.update({ where: { id: issue.id }, data: { updatedAt: now } });
      await tx.activity.create({
        data: { issueId: issue.id, actorId: user.id, actorName: user.name, field: 'attachment', from: null, to: attachment.name, at: now },
      });
      return updated;
    });
    this.events.changed({ projectIds: [issue.projectId] });
    return toAttachment(ready);
  }

  async url(user: AuthUser, issueRef: string, id: string, commentId?: string | null): Promise<Api.AttachmentUrl> {
    const { attachment } = await this.owned(user, issueRef, id, commentId);
    if (attachment.status !== 'ready') throw notFound('anexo não encontrado');
    const url = await this.storage.presignGet(attachment.key);
    return { url, expiresAt: new Date(Date.now() + ATTACHMENT_URL_SECONDS * 1000).toISOString() };
  }

  async remove(user: AuthUser, issueRef: string, id: string, commentId?: string | null): Promise<{ ok: true }> {
    const { issue, attachment, role } = await this.owned(user, issueRef, id, commentId);
    if (attachment.authorId !== user.id && role !== 'admin') {
      throw forbidden('só quem enviou (ou um admin do projeto) pode apagar este anexo');
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.attachment.delete({ where: { id: attachment.id } });
      if (attachment.status === 'ready') {
        await tx.issue.update({ where: { id: issue.id }, data: { updatedAt: now } });
        await tx.activity.create({
          data: { issueId: issue.id, actorId: user.id, actorName: user.name, field: 'attachment', from: attachment.name, to: null, at: now },
        });
      }
    });
    await this.storage.delete(attachment.key);
    if (attachment.status === 'ready') this.events.changed({ projectIds: [issue.projectId] });
    return { ok: true };
  }

  private async start(
    user: AuthUser,
    issueId: string,
    input: AttachmentInputDto,
    commentId: string | null,
  ): Promise<Api.AttachmentUpload> {
    const name = parseName(input.name);
    const contentType = parseType(input.contentType);
    const size = parseSize(input.size);
    const count = await this.prisma.attachment.count({ where: { issueId } });
    if (count >= ATTACHMENT_MAX_PER_ISSUE) throw bad(`cada issue aceita no máximo ${ATTACHMENT_MAX_PER_ISSUE} anexos`);
    if (commentId) {
      const onComment = await this.prisma.attachment.count({ where: { commentId } });
      if (onComment >= ATTACHMENT_MAX_PER_COMMENT) {
        throw bad(`cada comentário aceita no máximo ${ATTACHMENT_MAX_PER_COMMENT} anexos`);
      }
    }

    const id = randomUUID();
    const key = `issues/${issueId}/${id}`;
    const url = await this.storage.presignPut(key, contentType);
    const row = await this.prisma.attachment.create({
      data: {
        id,
        issueId,
        commentId,
        authorId: user.id,
        authorName: user.name,
        name,
        contentType,
        size,
        key,
        status: 'pending',
      },
    });
    return {
      attachment: toAttachment(row),
      upload: { url, method: 'PUT', headers: { 'Content-Type': contentType } },
    };
  }

  /** Quem não é membro do projeto nem fica sabendo que o comentário existe. */
  private async commentOf(
    user: AuthUser,
    commentId: string,
  ): Promise<{ comment: { id: string }; issue: { id: string; projectId: string } }> {
    const found = await this.prisma.comment.findUnique({
      where: { id: commentId },
      include: { issue: { select: { id: true, projectId: true } } },
    });
    const role = found ? await this.access.roleIn(user.id, found.issue.projectId) : null;
    if (!found || !role) throw notFound('comentário não encontrado');
    return { comment: { id: found.id }, issue: found.issue };
  }

  private async owned(
    user: AuthUser,
    issueRef: string,
    id: string,
    commentId?: string | null,
  ): Promise<{ issue: { id: string; projectId: string }; attachment: Attachment; role: 'admin' | 'member' }> {
    const { issue, role } = await this.access.issue(user, issueRef);
    const attachment = await this.prisma.attachment.findUnique({ where: { id } });
    if (!attachment || attachment.issueId !== issue.id) throw notFound('anexo não encontrado');
    if (commentId !== undefined && commentId !== null && attachment.commentId !== commentId) {
      throw notFound('anexo não encontrado');
    }
    return { issue, attachment, role };
  }
}
