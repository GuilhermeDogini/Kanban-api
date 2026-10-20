import { Module } from '@nestjs/common';
import { AttachmentsController } from './issues/attachments.controller';
import { AttachmentsService } from './issues/attachments.service';
import { CommentsController } from './issues/comments.controller';
import { CommentsService } from './issues/comments.service';
import { IssuesController } from './issues/issues.controller';
import { IssuesService } from './issues/issues.service';
import { LinksService } from './issues/links.service';
import { ProjectsController } from './projects/projects.controller';
import { ProjectsService } from './projects/projects.service';
import { SprintsController } from './sprints/sprints.controller';
import { SprintsService } from './sprints/sprints.service';
import { StateController } from './state/state.controller';
import { StateService } from './state/state.service';

/** Projetos, issues, comentários, vínculos, sprints e o estado do quadro. PrismaService, AccessService e EventsService são globais. */
@Module({
  controllers: [StateController, ProjectsController, IssuesController, CommentsController, AttachmentsController, SprintsController],
  providers: [StateService, ProjectsService, IssuesService, CommentsService, LinksService, AttachmentsService, SprintsService],
  exports: [StateService, ProjectsService, IssuesService, CommentsService],
})
export class DomainModule {}
