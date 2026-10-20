import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import type { PasswordChangeInput } from '@kanban/contract';
import { PASSWORD_MAX } from '../../auth/dto/transforms';

export class ChangePasswordDto implements PasswordChangeInput {
  @MaxLength(PASSWORD_MAX, { message: 'a senha atual está incorreta' })
  @IsNotEmpty({ message: 'informe a senha atual' })
  @IsString({ message: 'informe a senha atual' })
  currentPassword: string;

  @MaxLength(PASSWORD_MAX, { message: `a senha passa de ${PASSWORD_MAX} caracteres` })
  @MinLength(8, { message: 'a senha precisa ter pelo menos 8 caracteres' })
  @IsString({ message: 'informe a nova senha' })
  newPassword: string;
}
