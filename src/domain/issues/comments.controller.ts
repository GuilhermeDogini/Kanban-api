import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import type { AuthUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators';
import { AttachmentsService } from './attachments.service';
import { CommentsService } from './comments.service';
import { AttachmentInputDto, CommentInputDto } from './issue.dto';

@Controller('comments')
export class CommentsController {
  constructor(
    private readonly comments: CommentsService,
    private readonly attachments: AttachmentsService,
  ) {}

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: CommentInputDto): Promise<Api.Comment> {
    return this.comments.update(user, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<{ ok: true }> {
    return this.comments.remove(user, id);
  }

  @Post(':id/attachments')
  createAttachment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: AttachmentInputDto,
  ): Promise<Api.AttachmentUpload> {
    return this.attachments.createOnComment(user, id, body);
  }

  @Post(':id/attachments/:attId/complete')
  completeAttachment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('attId') attId: string,
  ): Promise<Api.Attachment> {
    return this.attachments.completeOnComment(user, id, attId);
  }

  @Get(':id/attachments/:attId/url')
  attachmentUrl(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('attId') attId: string,
  ): Promise<Api.AttachmentUrl> {
    return this.attachments.urlOnComment(user, id, attId);
  }

  @Delete(':id/attachments/:attId')
  removeAttachment(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('attId') attId: string,
  ): Promise<{ ok: true }> {
    return this.attachments.removeOnComment(user, id, attId);
  }
}
