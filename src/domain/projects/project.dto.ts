import type { Category } from '@kanban/contract';
import { Type } from 'class-transformer';
import { IsArray, IsIn, IsOptional, IsString, ValidateNested } from 'class-validator';
import { CATEGORIES } from '../rules';
import { IsNumberOrText } from '../validation';

const text = (field: string) => ({ message: `"${field}" deve ser texto` });

/** Coluna na lista completa enviada em PATCH /projects/:ref. id null (ou desconhecido) = coluna nova. */
export class ColumnInputDto {
  @IsOptional() @IsString(text('columns[].id')) id?: string | null;
  @IsOptional() @IsString(text('columns[].name')) name?: string | null;
  @IsOptional() @IsIn(CATEGORIES, { message: `"category" inválido — use: ${CATEGORIES.join(', ')}` }) category?: Category | null;
  @IsOptional() @IsNumberOrText({ message: 'limite WIP inválido (use 1 a 99 ou vazio)' }) wipLimit?: number | string | null;
}

/** POST /projects (colunas ignoradas: projeto novo nasce com as padrão) e PATCH /projects/:ref. */
export class ProjectInputDto {
  @IsOptional() @IsString(text('name')) name?: string | null;
  @IsOptional() @IsString(text('key')) key?: string | null;
  @IsOptional() @IsString(text('description')) description?: string | null;
  @IsOptional() @IsString({ message: '"theme" deve ser o id de um tema (ex.: ambar)' }) theme?: string | null;

  @IsOptional()
  @IsArray({ message: '"columns" deve ser a lista completa de colunas, na ordem' })
  @ValidateNested({ each: true, message: 'cada coluna deve ser um objeto { id, name, category, wipLimit }' })
  @Type(() => ColumnInputDto)
  columns?: ColumnInputDto[] | null;
}
