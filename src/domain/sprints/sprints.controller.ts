import { Body, Controller, Delete, HttpCode, Param, Patch, Post } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import type { AuthUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators';
import { CompleteSprintDto, CreateSprintDto, UpdateSprintDto } from './sprint.dto';
import { SprintsService } from './sprints.service';

@Controller('sprints')
export class SprintsController {
  constructor(private readonly sprints: SprintsService) {}

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() body: CreateSprintDto): Promise<Api.Sprint> {
    return this.sprints.create(user, body);
  }

  @Patch(':id')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: UpdateSprintDto): Promise<Api.Sprint> {
    return this.sprints.update(user, id, body);
  }

  @Post(':id/start')
  @HttpCode(200)
  start(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: UpdateSprintDto): Promise<Api.Sprint> {
    return this.sprints.start(user, id, body);
  }

  @Post(':id/complete')
  @HttpCode(200)
  complete(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: CompleteSprintDto): Promise<Api.CompleteSprintResult> {
    return this.sprints.complete(user, id, body);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<{ deleted: string; movedToBacklog: number }> {
    return this.sprints.remove(user, id);
  }
}
