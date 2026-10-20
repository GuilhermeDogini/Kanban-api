import { Controller, Get, Header } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import type { AuthUser } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators';
import { StateService, type ExportData } from './state.service';

@Controller()
export class StateController {
  constructor(private readonly state: StateService) {}

  @Get('state')
  @Header('Cache-Control', 'no-store')
  get(@CurrentUser() user: AuthUser): Promise<Api.BoardState> {
    return this.state.state(user);
  }

  @Get('export')
  @Header('Cache-Control', 'no-store')
  @Header('Content-Disposition', 'attachment; filename="kanban-export.json"')
  export(@CurrentUser() user: AuthUser): Promise<ExportData> {
    return this.state.export(user);
  }
}
