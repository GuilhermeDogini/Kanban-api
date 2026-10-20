import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import type { LoginInput } from '@kanban/contract';
import { EMAIL_MAX, NormalizeEmail, PASSWORD_MAX } from './transforms';

export class LoginDto implements LoginInput {
  @NormalizeEmail()
  @MaxLength(EMAIL_MAX, { message: 'e-mail ou senha incorretos' })
  @IsNotEmpty({ message: 'informe o e-mail' })
  @IsString({ message: 'informe o e-mail' })
  email: string;

  @MaxLength(PASSWORD_MAX, { message: 'e-mail ou senha incorretos' })
  @IsNotEmpty({ message: 'informe a senha' })
  @IsString({ message: 'informe a senha' })
  password: string;
}
