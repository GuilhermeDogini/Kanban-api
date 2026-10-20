import type { IssueType, LinkType, Priority } from '@kanban/contract';
import { IsDefined, IsIn, IsOptional, IsString } from 'class-validator';
import { ISSUE_TYPES, LINK_TYPES, PRIORITIES } from '../rules';
import { IsNumberOrText, IsTextOrTextList } from '../validation';

const text = (field: string) => ({ message: `"${field}" deve ser texto` });

/**
 * POST /issues e PATCH /issues/:ref. Aqui só o tipo de cada campo; tamanhos,
 * referências e o resto das regras ficam em rules.ts / issues.service.ts.
 * `epic`, `parent` e `sprint` são apelidos de epicId, parentId e sprintId.
 */
export class IssueInputDto {
  @IsOptional() @IsString(text('project')) project?: string | null;
  @IsOptional() @IsString(text('projectId')) projectId?: string | null;
  @IsOptional() @IsString(text('title')) title?: string | null;
  @IsOptional() @IsString(text('description')) description?: string | null;
  @IsOptional() @IsIn(ISSUE_TYPES, { message: `"type" inválido — use: ${ISSUE_TYPES.join(', ')}` }) type?: IssueType | null;
  @IsOptional() @IsIn(PRIORITIES, { message: `"priority" inválido — use: ${PRIORITIES.join(', ')}` }) priority?: Priority | null;
  @IsOptional() @IsString({ message: '"status" inválido' }) status?: string | null;
  @IsOptional() @IsString(text('assignee')) assignee?: string | null;
  @IsOptional() @IsString(text('reporter')) reporter?: string | null;
  @IsOptional() @IsTextOrTextList({ message: '"labels" deve ser uma lista de textos' }) labels?: string[] | string | null;
  @IsOptional() @IsNumberOrText({ message: '"points" deve ser um número entre 0 e 999' }) points?: number | string | null;
  @IsOptional() @IsString({ message: '"dueDate" deve ser uma data AAAA-MM-DD' }) dueDate?: string | null;
  @IsOptional() @IsString(text('epicId')) epicId?: string | null;
  @IsOptional() @IsString(text('epic')) epic?: string | null;
  @IsOptional() @IsString(text('parentId')) parentId?: string | null;
  @IsOptional() @IsString(text('parent')) parent?: string | null;
  @IsOptional() @IsString(text('sprintId')) sprintId?: string | null;
  @IsOptional() @IsString(text('sprint')) sprint?: string | null;
  @IsOptional() @IsString(text('aboveId')) aboveId?: string | null;
  @IsOptional() @IsString(text('belowId')) belowId?: string | null;
}

export class CommentInputDto {
  @IsDefined({ message: 'o comentário está vazio' }) @IsString(text('body')) body: string;
}

export class AttachmentInputDto {
  @IsDefined({ message: '"name" é obrigatório' }) @IsString(text('name')) name: string;
  @IsDefined({ message: '"contentType" é obrigatório' }) @IsString(text('contentType')) contentType: string;
  @IsDefined({ message: '"size" é obrigatório' }) @IsNumberOrText({ message: '"size" deve ser um número' }) size: number | string;
}

export class LinkInputDto {
  @IsDefined({ message: '"type" é obrigatório' })
  @IsIn(LINK_TYPES, { message: `"type" inválido — use: ${LINK_TYPES.join(', ')}` })
  type: LinkType;

  @IsOptional() @IsString(text('target')) target?: string | null;
  @IsOptional() @IsString(text('targetId')) targetId?: string | null;
}
