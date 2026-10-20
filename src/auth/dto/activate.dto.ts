import { IsEmail, IsNotEmpty, IsString, Length, MaxLength, MinLength } from 'class-validator';
import type { ActivateInput } from '@kanban/contract';
import { EMAIL_MAX, NAME_MAX, NormalizeEmail, PASSWORD_MAX, TOKEN_MAX, Trim } from './transforms';

export class ActivateDto implements ActivateInput {
  @MaxLength(TOKEN_MAX, { message: 'link inválido ou expirado' })
  @IsNotEmpty({ message: 'link inválido ou expirado' })
  @IsString({ message: 'link inválido ou expirado' })
  token: string;

  @Trim()
  @Length(1, NAME_MAX, { message: `o nome precisa ter de 1 a ${NAME_MAX} caracteres` })
  @IsString({ message: 'informe seu nome' })
  name: string;

  @NormalizeEmail()
  @IsEmail({}, { message: 'e-mail inválido' })
  @MaxLength(EMAIL_MAX, { message: `o e-mail passa de ${EMAIL_MAX} caracteres` })
  @IsString({ message: 'informe o e-mail' })
  email: string;

  @MaxLength(PASSWORD_MAX, { message: `a senha passa de ${PASSWORD_MAX} caracteres` })
  @MinLength(8, { message: 'a senha precisa ter pelo menos 8 caracteres' })
  @IsString({ message: 'informe a senha' })
  password: string;
}
