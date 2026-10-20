import { IsEmail, IsIn, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import type { CreateUserInput, SystemRole } from '@kanban/contract';
import { EMAIL_MAX, NAME_MAX, NormalizeEmail, Trim } from '../../auth/dto/transforms';

export const SYSTEM_ROLES: SystemRole[] = ['admin', 'user'];

export class CreateUserDto implements CreateUserInput {
  @Trim()
  @Length(1, NAME_MAX, { message: `o nome precisa ter de 1 a ${NAME_MAX} caracteres` })
  @IsString({ message: 'informe o nome da pessoa' })
  name: string;

  @NormalizeEmail()
  @IsEmail({}, { message: 'e-mail inválido' })
  @MaxLength(EMAIL_MAX, { message: `o e-mail passa de ${EMAIL_MAX} caracteres` })
  @IsString({ message: 'informe o e-mail' })
  email: string;

  @IsOptional()
  @IsIn(SYSTEM_ROLES, { message: 'papel inválido — use admin ou user' })
  systemRole?: SystemRole;
}
