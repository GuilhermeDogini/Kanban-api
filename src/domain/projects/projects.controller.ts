import { Body, Controller, Delete, Param, Patch, Post } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import type { AuthUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators';
import { ProjectInputDto } from './project.dto';
import { ProjectsService } from './projects.service';

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() body: ProjectInputDto): Promise<Api.Project> {
    return this.projects.create(user, body);
  }

  @Patch(':ref')
  update(@CurrentUser() user: AuthUser, @Param('ref') ref: string, @Body() body: ProjectInputDto): Promise<Api.Project> {
    return this.projects.update(user, ref, body);
  }

  @Delete(':ref')
  remove(@CurrentUser() user: AuthUser, @Param('ref') ref: string): Promise<{ deleted: string; issues: number }> {
    return this.projects.remove(user, ref);
  }
}
