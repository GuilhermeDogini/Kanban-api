import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import type { AuthUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators';
import { CommentsService } from './comments.service';
import { CommentInputDto, IssueInputDto, LinkInputDto } from './issue.dto';
import { IssuesService } from './issues.service';
import { LinksService } from './links.service';

@Controller('issues')
export class IssuesController {
  constructor(
    private readonly issues: IssuesService,
    private readonly comments: CommentsService,
    private readonly links: LinksService,
  ) {}

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() body: IssueInputDto): Promise<Api.Issue> {
    return this.issues.create(user, body);
  }

  @Get(':ref')
  get(@CurrentUser() user: AuthUser, @Param('ref') ref: string): Promise<Api.IssueDetail> {
    return this.issues.get(user, ref);
  }

  @Patch(':ref')
  update(@CurrentUser() user: AuthUser, @Param('ref') ref: string, @Body() body: IssueInputDto): Promise<Api.Issue> {
    return this.issues.update(user, ref, body);
  }

  @Delete(':ref')
  remove(@CurrentUser() user: AuthUser, @Param('ref') ref: string): Promise<{ deleted: string; count: number }> {
    return this.issues.remove(user, ref);
  }

  @Post(':ref/comments')
  addComment(@CurrentUser() user: AuthUser, @Param('ref') ref: string, @Body() body: CommentInputDto): Promise<Api.Comment> {
    return this.comments.add(user, ref, body);
  }

  @Post(':ref/links')
  addLink(@CurrentUser() user: AuthUser, @Param('ref') ref: string, @Body() body: LinkInputDto): Promise<Api.Issue> {
    return this.links.add(user, ref, body);
  }

  @Delete(':ref/links/:type/:target')
  removeLink(
    @CurrentUser() user: AuthUser,
    @Param('ref') ref: string,
    @Param('type') type: string,
    @Param('target') target: string,
  ): Promise<Api.Issue> {
    return this.links.remove(user, ref, type, target);
  }
}
