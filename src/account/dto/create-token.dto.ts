import { IsString, Length } from 'class-validator';
import { NAME_MAX, Trim } from '../../auth/dto/transforms';

export class CreateTokenDto {
  @Trim()
  @Length(1, NAME_MAX, { message: `o nome do token precisa ter de 1 a ${NAME_MAX} caracteres` })
  @IsString({ message: 'informe um nome para o token' })
  name: string;
}
