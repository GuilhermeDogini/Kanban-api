import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import type { AuthUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators';
import { AttachmentsService } from './attachments.service';
import { AttachmentInputDto } from './issue.dto';

@Controller('issues')
export class AttachmentsController {
  constructor(private readonly attachments: AttachmentsService) {}

  @Post(':ref/attachments')
  create(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @Body() body: AttachmentInputDto,
  ): Promise<Api.AttachmentUpload> {
    return this.attachments.create(user, ref, body);
  }

  @Post(':ref/attachments/:id/complete')
  complete(@CurrentUser() user: AuthUser, @Param('ref') ref: string, @Param('id') id: string): Promise<Api.Attachment> {
    return this.attachments.complete(user, ref, id);
  }

  @Get(':ref/attachments/:id/url')
  url(@CurrentUser() user: AuthUser, @Param('ref') ref: string, @Param('id') id: string): Promise<Api.AttachmentUrl> {
    return this.attachments.url(user, ref, id);
  }

  @Delete(':ref/attachments/:id')
  remove(@CurrentUser() user: AuthUser, @Param('ref') ref: string, @Param('id') id: string): Promise<{ ok: true }> {
    return this.attachments.remove(user, ref, id);
  }
}
