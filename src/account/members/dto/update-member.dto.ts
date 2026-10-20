import { IsIn } from 'class-validator';
import type { ProjectRole, UpdateMemberInput } from '@kanban/contract';

export const PROJECT_ROLES: ProjectRole[] = ['admin', 'member'];

export class UpdateMemberDto implements UpdateMemberInput {
  @IsIn(PROJECT_ROLES, { message: 'papel inválido — use admin ou member' })
  role: ProjectRole;
}
