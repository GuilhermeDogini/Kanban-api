import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import type { AddMemberInput, ProjectRole } from '@kanban/contract';
import { EMAIL_MAX, NAME_MAX, NormalizeEmail, Trim } from '../../../auth/dto/transforms';
import { PROJECT_ROLES } from './update-member.dto';

export class AddMemberDto implements AddMemberInput {
  @IsOptional()
  @NormalizeEmail()
  @IsEmail({}, { message: 'e-mail inválido' })
  @MaxLength(EMAIL_MAX, { message: `o e-mail passa de ${EMAIL_MAX} caracteres` })
  @IsString({ message: 'o e-mail deve ser texto' })
  email?: string;

  @IsOptional()
  @MaxLength(100, { message: 'id de pessoa inválido' })
  @IsNotEmpty({ message: 'o id da pessoa não pode ficar vazio' })
  @IsString({ message: 'o id da pessoa deve ser texto' })
  userId?: string;

  @IsOptional()
  @Trim()
  @Length(1, NAME_MAX, { message: `o nome precisa ter de 1 a ${NAME_MAX} caracteres` })
  @IsString({ message: 'o nome deve ser texto' })
  name?: string;

  @IsOptional()
  @IsIn(PROJECT_ROLES, { message: 'papel inválido — use admin ou member' })
  role?: ProjectRole;
}
