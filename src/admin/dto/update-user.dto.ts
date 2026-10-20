import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import type { SystemRole, UpdateUserInput } from '@kanban/contract';
import { NAME_MAX, Trim } from '../../auth/dto/transforms';
import { SYSTEM_ROLES } from './create-user.dto';

const EDITABLE_STATUSES: Array<'active' | 'disabled'> = ['active', 'disabled'];

export class UpdateUserDto implements UpdateUserInput {
  @IsOptional()
  @Trim()
  @Length(1, NAME_MAX, { message: `o nome precisa ter de 1 a ${NAME_MAX} caracteres` })
  @IsString({ message: 'o nome deve ser texto' })
  name?: string;

  @IsOptional()
  @IsIn(SYSTEM_ROLES, { message: 'papel inválido — use admin ou user' })
  systemRole?: SystemRole;

  @IsOptional()
  @IsIn(EDITABLE_STATUSES, { message: 'situação inválida — use active ou disabled' })
  status?: 'active' | 'disabled';
}
