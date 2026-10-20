import { IsEmail, IsOptional, IsString, Length, MaxLength } from 'class-validator';
import type { AccountInput } from '@kanban/contract';
import { EMAIL_MAX, NAME_MAX, NormalizeEmail, Trim } from '../../auth/dto/transforms';

export class UpdateAccountDto implements AccountInput {
  @IsOptional()
  @Trim()
  @Length(1, NAME_MAX, { message: `o nome precisa ter de 1 a ${NAME_MAX} caracteres` })
  @IsString({ message: 'o nome deve ser texto' })
  name?: string;

  @IsOptional()
  @NormalizeEmail()
  @IsEmail({}, { message: 'e-mail inválido' })
  @MaxLength(EMAIL_MAX, { message: `o e-mail passa de ${EMAIL_MAX} caracteres` })
  @IsString({ message: 'o e-mail deve ser texto' })
  email?: string;
}
