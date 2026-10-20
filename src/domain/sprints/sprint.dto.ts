import { IsOptional, IsString } from 'class-validator';

const text = (field: string) => ({ message: `"${field}" deve ser texto` });
const date = (field: string) => ({ message: `"${field}" deve ser uma data AAAA-MM-DD` });

export class CreateSprintDto {
  @IsOptional() @IsString(text('project')) project?: string | null;
  @IsOptional() @IsString(text('projectId')) projectId?: string | null;
  @IsOptional() @IsString(text('name')) name?: string | null;
  @IsOptional() @IsString(text('goal')) goal?: string | null;
}

/** PATCH /sprints/:id e POST /sprints/:id/start. */
export class UpdateSprintDto {
  @IsOptional() @IsString(text('name')) name?: string | null;
  @IsOptional() @IsString(text('goal')) goal?: string | null;
  @IsOptional() @IsString(date('startDate')) startDate?: string | null;
  @IsOptional() @IsString(date('endDate')) endDate?: string | null;
}

export class CompleteSprintDto {
  /** "backlog" (padrão), "new" ou o id de uma sprint futura. */
  @IsOptional() @IsString({ message: '"moveTo" deve ser "backlog", "new" ou o id de uma sprint futura' }) moveTo?: string | null;
}
