import { HttpException } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import type { AuthUser } from '../auth/auth.types';
import { bad, notFound } from '../common/errors';
import type { CommentsService } from '../domain/issues/comments.service';
import type { IssuesService } from '../domain/issues/issues.service';
import type { IssueInputDto } from '../domain/issues/issue.dto';
import type { ColumnInputDto, ProjectInputDto } from '../domain/projects/project.dto';
import type { ProjectsService } from '../domain/projects/projects.service';
import { resolveColumn } from '../domain/rules';
import type { StateService } from '../domain/state/state.service';

export interface ToolResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
}

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const DESTROY = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

export const MCP_TOOLS: ToolDefinition[] = [
  {
    name: 'list_projects',
    description: 'Lista os projetos do Kanban que a conta autorizada pode ver, com as colunas de cada um.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: RO,
  },
  {
    name: 'create_project',
    description:
      'Cria um projeto. Informe name. key é opcional (senão sai do nome). Quem cria vira administrador. Nasce com as colunas padrão.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nome do projeto' },
        key: { type: 'string', description: 'Chave curta, ex.: PES. Opcional.' },
        description: { type: 'string' },
      },
      required: ['name'],
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: 'update_project',
    description:
      'Edita um projeto (só administrador): nome, descrição e colunas. columns é a lista COMPLETA de colunas, na ordem do quadro: a que já existe é reconhecida pelo nome, nome novo cria coluna, from renomeia mantendo os cards, e a que ficar fora da lista é removida. Coluna com cards só é removida com moveCards: true, que leva os cards para a primeira coluna "todo"; pedir confirmação antes. Campos omitidos não mudam.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Chave do projeto, ex.: PES' },
        name: { type: 'string', description: 'Novo nome do projeto' },
        description: { type: 'string' },
        columns: {
          type: 'array',
          description: 'Lista completa de colunas, na ordem',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Nome da coluna' },
              from: { type: 'string', description: 'Nome atual, para renomear a coluna' },
              category: {
                type: 'string',
                enum: ['todo', 'doing', 'done'],
                description: 'done conta como concluído. Omitido: mantém a atual, ou doing em coluna nova.',
              },
              wipLimit: {
                type: ['integer', 'null'],
                description: 'Limite de cards, 1 a 99; null tira o limite. Omitido: mantém o atual.',
              },
            },
            required: ['name'],
            additionalProperties: false,
          },
        },
        moveCards: { type: 'boolean', description: 'Permite remover colunas que têm cards' },
      },
      required: ['project'],
      additionalProperties: false,
    },
    annotations: DESTROY,
  },
  {
    name: 'list_issues',
    description:
      'Lista os cards de um projeto (chave, título, tipo, coluna, prioridade). Passe a chave do projeto (ex.: PES). Filtros opcionais: texto, tipo, nome da coluna.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'Chave do projeto, ex.: PES' },
        query: { type: 'string', description: 'Texto no título' },
        type: { type: 'string', description: 'epic, story, task, bug ou subtask' },
        status: { type: 'string', description: 'Nome da coluna, ex.: A fazer' },
      },
      required: ['project'],
      additionalProperties: false,
    },
    annotations: RO,
  },
  {
    name: 'get_issue',
    description: 'Abre um card pelo chave (ex.: PES-17): descrição, coluna, comentários e campos.',
    inputSchema: {
      type: 'object',
      properties: { issue: { type: 'string', description: 'Chave ou id, ex.: PES-17' } },
      required: ['issue'],
      additionalProperties: false,
    },
    annotations: RO,
  },
  {
    name: 'create_issue',
    description: 'Cria um card no projeto. Informe project e title. status é o nome da coluna.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        type: { type: 'string', description: 'epic, story, task, bug ou subtask' },
        status: { type: 'string', description: 'Nome da coluna' },
        priority: { type: 'string', description: 'highest, high, medium, low, lowest' },
      },
      required: ['project', 'title'],
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: 'update_issue',
    description: 'Edita um card. status muda a coluna (mover no quadro). Campos omitidos não mudam.',
    inputSchema: {
      type: 'object',
      properties: {
        issue: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        type: { type: 'string' },
        status: { type: 'string', description: 'Nome da coluna para mover' },
        priority: { type: 'string' },
      },
      required: ['issue'],
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: 'add_comment',
    description: 'Comenta em um card. O autor é a conta que autorizou o aplicativo.',
    inputSchema: {
      type: 'object',
      properties: {
        issue: { type: 'string' },
        body: { type: 'string', description: 'Texto do comentário' },
      },
      required: ['issue', 'body'],
      additionalProperties: false,
    },
    annotations: WRITE,
  },
  {
    name: 'delete_issue',
    description: 'Apaga um card e as subtarefas dele. Pedir confirmação antes de chamar.',
    inputSchema: {
      type: 'object',
      properties: { issue: { type: 'string' } },
      required: ['issue'],
      additionalProperties: false,
    },
    annotations: DESTROY,
  },
];

export interface ToolServices {
  state: StateService;
  issues: IssuesService;
  comments: CommentsService;
  projects: ProjectsService;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function json(value: unknown): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

function fail(message: string): ToolResult {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

function required(args: Record<string, unknown>, name: string): string | ToolResult {
  const value = text(args[name])?.trim();
  if (!value) return fail(`informe "${name}"`);
  return value;
}

function columnName(project: Api.Project, statusId: string): string {
  return project.columns.find((c) => c.id === statusId)?.name ?? statusId;
}

const sameName = (a: string, b: string): boolean =>
  a.trim().localeCompare(b.trim(), 'pt-BR', { sensitivity: 'base' }) === 0;

/** Troca os nomes de coluna por ids, para a API manter os cards das colunas que continuam. */
function columnInputs(project: Api.Project, columns: unknown): ColumnInputDto[] {
  if (!Array.isArray(columns)) throw bad('"columns" deve ser a lista completa de colunas, na ordem');
  return columns.map((raw: unknown, i): ColumnInputDto => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad(`coluna ${i + 1} inválida`);
    const col = raw as Record<string, unknown>;
    const name = text(col.name)?.trim();
    if (!name) throw bad(`a coluna ${i + 1} está sem nome`);
    const current =
      col.from === undefined ? project.columns.find((c) => sameName(c.name, name)) : resolveColumn(project.columns, col.from);
    return {
      id: current?.id ?? null,
      name,
      category: (col.category ?? current?.category ?? 'doing') as ColumnInputDto['category'],
      wipLimit: (col.wipLimit === undefined ? (current?.wipLimit ?? null) : col.wipLimit) as ColumnInputDto['wipLimit'],
    };
  });
}

function compact(issue: Api.Issue, project: Api.Project) {
  return {
    key: issue.key,
    title: issue.title,
    type: issue.type,
    priority: issue.priority,
    status: columnName(project, issue.status),
    project: project.key,
  };
}

async function run(action: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return json(await action());
  } catch (err) {
    if (err instanceof HttpException) return fail(err.message);
    throw err;
  }
}

export async function callTool(
  services: ToolServices,
  user: AuthUser,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  switch (name) {
    case 'list_projects':
      return run(async () => {
        const state = await services.state.state(user);
        return state.projects.map((p) => ({
          key: p.key,
          name: p.name,
          columns: p.columns.map((c) => ({ name: c.name, category: c.category })),
        }));
      });
    case 'create_project': {
      const name = required(args, 'name');
      if (typeof name !== 'string') return name;
      const input: ProjectInputDto = { name };
      const key = text(args.key)?.trim();
      const description = text(args.description);
      if (key) input.key = key;
      if (description !== undefined) input.description = description;
      return run(async () => {
        const project = await services.projects.create(user, input);
        return {
          key: project.key,
          name: project.name,
          description: project.description,
          columns: project.columns.map((c) => ({ name: c.name, category: c.category })),
        };
      });
    }
    case 'update_project': {
      const projectKey = required(args, 'project');
      if (typeof projectKey !== 'string') return projectKey;
      return run(async () => {
        const state = await services.state.state(user);
        const project = state.projects.find((p) => p.key.toUpperCase() === projectKey.toUpperCase());
        if (!project) throw notFound(`projeto "${projectKey}" não encontrado`);
        const input: ProjectInputDto = {};
        const name = text(args.name);
        const description = text(args.description);
        if (name !== undefined) input.name = name;
        if (description !== undefined) input.description = description;
        if (args.columns !== undefined) {
          const columns = columnInputs(project, args.columns);
          const kept = new Set(columns.map((c) => c.id));
          const removed = project.columns.filter((c) => !kept.has(c.id));
          const withCards = removed.filter((c) => state.issues.some((i) => i.projectId === project.id && i.status === c.id));
          if (withCards.length && args.moveCards !== true) {
            throw bad(
              `estas colunas têm cards e sairiam do quadro: ${withCards.map((c) => c.name).join(', ')}. Use from para renomear, ou moveCards: true para levar os cards à primeira coluna "todo"`,
            );
          }
          input.columns = columns;
        }
        if (!Object.keys(input).length) throw bad('informe name, description ou columns');
        const updated = await services.projects.update(user, project.id, input);
        return {
          key: updated.key,
          name: updated.name,
          description: updated.description,
          columns: updated.columns.map((c) => ({ name: c.name, category: c.category })),
        };
      });
    }
    case 'list_issues': {
      const projectKey = required(args, 'project');
      if (typeof projectKey !== 'string') return projectKey;
      return run(async () => {
        const state = await services.state.state(user);
        const project = state.projects.find((p) => p.key.toUpperCase() === projectKey.toUpperCase());
        if (!project) throw notFound(`projeto "${projectKey}" não encontrado`);
        const q = text(args.query)?.trim().toLowerCase();
        const type = text(args.type)?.trim().toLowerCase();
        const status = text(args.status)?.trim().toLowerCase();
        return state.issues
          .filter((i) => i.projectId === project.id)
          .filter((i) => !q || i.title.toLowerCase().includes(q) || i.key.toLowerCase().includes(q))
          .filter((i) => !type || i.type === type)
          .filter((i) => !status || columnName(project, i.status).toLowerCase() === status)
          .map((i) => compact(i, project));
      });
    }
    case 'get_issue': {
      const issue = required(args, 'issue');
      if (typeof issue !== 'string') return issue;
      return run(async () => {
        const detail = await services.issues.get(user, issue);
        const state = await services.state.state(user);
        const project = state.projects.find((p) => p.id === detail.issue.projectId);
        return {
          key: detail.issue.key,
          title: detail.issue.title,
          type: detail.issue.type,
          priority: detail.issue.priority,
          status: project ? columnName(project, detail.issue.status) : detail.issue.status,
          project: project?.key ?? null,
          description: detail.issue.description,
          labels: detail.issue.labels,
          comments: detail.comments.map((c) => ({
            author: c.authorName,
            body: c.body,
            createdAt: c.createdAt,
          })),
        };
      });
    }
    case 'create_issue': {
      const project = required(args, 'project');
      const title = required(args, 'title');
      if (typeof project !== 'string') return project;
      if (typeof title !== 'string') return title;
      const input: IssueInputDto = { project, title };
      const description = text(args.description);
      const type = text(args.type);
      const status = text(args.status);
      const priority = text(args.priority);
      if (description !== undefined) input.description = description;
      if (type) input.type = type as IssueInputDto['type'];
      if (status) input.status = status;
      if (priority) input.priority = priority as IssueInputDto['priority'];
      return run(async () => {
        const created = await services.issues.create(user, input);
        const state = await services.state.state(user);
        const proj = state.projects.find((p) => p.id === created.projectId);
        return proj ? compact(created, proj) : { key: created.key, title: created.title };
      });
    }
    case 'update_issue': {
      const issue = required(args, 'issue');
      if (typeof issue !== 'string') return issue;
      const input: IssueInputDto = {};
      const title = text(args.title);
      const description = text(args.description);
      const type = text(args.type);
      const status = text(args.status);
      const priority = text(args.priority);
      if (title !== undefined) input.title = title;
      if (description !== undefined) input.description = description;
      if (type) input.type = type as IssueInputDto['type'];
      if (status) input.status = status;
      if (priority) input.priority = priority as IssueInputDto['priority'];
      return run(async () => {
        const updated = await services.issues.update(user, issue, input);
        const state = await services.state.state(user);
        const proj = state.projects.find((p) => p.id === updated.projectId);
        return proj ? compact(updated, proj) : { key: updated.key, title: updated.title };
      });
    }
    case 'add_comment': {
      const issue = required(args, 'issue');
      const body = required(args, 'body');
      if (typeof issue !== 'string') return issue;
      if (typeof body !== 'string') return body;
      return run(async () => {
        const comment = await services.comments.add(user, issue, { body });
        return { issue, author: comment.authorName, body: comment.body, createdAt: comment.createdAt };
      });
    }
    case 'delete_issue': {
      const issue = required(args, 'issue');
      if (typeof issue !== 'string') return issue;
      return run(() => services.issues.remove(user, issue));
    }
    default:
      return fail(`ferramenta desconhecida: ${name}`);
  }
}
