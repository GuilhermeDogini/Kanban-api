/**
 * Contrato da API do Kanban: o que o servidor devolve e aceita.
 *
 * ESTA É A CÓPIA OFICIAL. O front (kanban-web) tem uma cópia em
 * src/contract.d.ts: mudou algo aqui, rode `npm run sync:contract` no front
 * (ou copie o arquivo) no mesmo commit/PR.
 *
 * Só tipos — importe sempre com `import type ... from '@kanban/contract'`.
 *
 * Convenção de entrada: `undefined` (campo ausente) não mexe; `null` limpa.
 * Datas completas em ISO; datas de calendário em AAAA-MM-DD (fuso local).
 */

// ------------------------------------------------------------------ domínio

export type IssueType = 'epic' | 'story' | 'task' | 'bug' | 'subtask';
export type Priority = 'highest' | 'high' | 'medium' | 'low' | 'lowest';
export type Category = 'todo' | 'doing' | 'done';
export type LinkType = 'blocks' | 'relates' | 'duplicates';
export type SprintState = 'future' | 'active' | 'closed';

/** Papel no sistema: o admin gerencia contas. */
export type SystemRole = 'admin' | 'user';
/** pending = convidado, ainda sem senha; disabled = não entra mais. */
export type UserStatus = 'pending' | 'active' | 'disabled';
/** Papel no projeto: o admin edita o projeto e gerencia os membros. */
export type ProjectRole = 'admin' | 'member';

export interface UserSummary {
  id: string;
  name: string;
  /** null em contas importadas que ainda não foram ativadas. */
  email: string | null;
  status: UserStatus;
}

export interface Me extends UserSummary {
  systemRole: SystemRole;
}

export interface ProjectMember {
  userId: string;
  role: ProjectRole;
}

export interface Column {
  id: string;
  name: string;
  category: Category;
  wipLimit: number | null;
}

export interface Project {
  id: string;
  key: string;
  name: string;
  description: string;
  /** Id da paleta (apps/web/public/themes.js); null = tema padrão. */
  theme: string | null;
  nextNumber: number;
  columns: Column[];
  createdAt: string;
  members: ProjectMember[];
  /** Papel de quem está logado neste projeto. */
  myRole: ProjectRole;
}

export interface IssueLink {
  type: LinkType;
  targetId: string;
}

export interface Issue {
  id: string;
  projectId: string;
  number: number;
  /** CHAVE-número, calculada a partir do projeto. */
  key: string;
  title: string;
  description: string;
  type: IssueType;
  priority: Priority;
  /** Id da coluna. */
  status: string;
  assigneeId: string | null;
  reporterId: string | null;
  labels: string[];
  points: number | null;
  dueDate: string | null;
  epicId: string | null;
  parentId: string | null;
  sprintId: string | null;
  links: IssueLink[];
  rank: number;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  commentCount: number;
  attachmentCount: number;
}

export interface SprintReport {
  done: number;
  notDone: number;
  donePoints: number;
  notDonePoints: number;
}

export interface Sprint {
  id: string;
  projectId: string;
  name: string;
  goal: string;
  state: SprintState;
  startDate: string | null;
  endDate: string | null;
  completedAt: string | null;
  report: SprintReport | null;
  createdAt: string;
}

export interface Comment {
  id: string;
  issueId: string;
  authorId: string | null;
  /** Nome no momento do comentário (sobrevive à exclusão da conta). */
  authorName: string;
  body: string;
  createdAt: string;
  updatedAt: string | null;
  attachments: Attachment[];
}

export interface Activity {
  id: string;
  issueId: string;
  at: string;
  actorId: string | null;
  actorName: string;
  field: string;
  /** Valor legível do momento (nome da coluna, "KEY título"…), não o id. */
  from: string | null;
  to: string | null;
}

/** GET /api/state — só o que quem está logado pode ver. */
export interface BoardState {
  /** Sobe a cada mudança; o SSE avisa o novo valor. */
  rev: number;
  me: Me;
  /** Membros dos projetos visíveis (e a própria conta). */
  users: UserSummary[];
  projects: Project[];
  sprints: Sprint[];
  issues: Issue[];
}

export interface Attachment {
  id: string;
  issueId: string;
  /** Presente quando o arquivo está num comentário, não na issue. */
  commentId: string | null;
  authorId: string | null;
  authorName: string;
  name: string;
  contentType: string;
  size: number;
  createdAt: string;
}

export interface AttachmentInput {
  name: string;
  contentType: string;
  size: number;
}

/** POST /api/issues/:ref/attachments ou POST /api/comments/:id/attachments — ficha pendente + URL assinada de envio. */
export interface AttachmentUpload {
  attachment: Attachment;
  upload: {
    url: string;
    method: 'PUT';
    headers: { 'Content-Type': string };
  };
}

/** GET …/attachments/:id/url — URL curta de download (issue ou comentário). */
export interface AttachmentUrl {
  url: string;
  expiresAt: string;
}

export interface IssueDetail {
  issue: Issue;
  comments: Comment[];
  activity: Activity[];
  attachments: Attachment[];
}

/**
 * POST /api/issues e PATCH /api/issues/:ref.
 * `assignee`/`reporter`: id, e-mail ou nome de um membro do projeto, ou "@me".
 * `status`: id da coluna ou nome (trecho sem acento, se for único).
 * `sprintId`: id, "active" ou "backlog"/null.
 */
export interface IssueInput {
  project?: string;
  title?: string;
  description?: string;
  type?: IssueType;
  priority?: Priority;
  status?: string;
  assignee?: string | null;
  reporter?: string | null;
  labels?: string[] | string;
  points?: number | string | null;
  dueDate?: string | null;
  epicId?: string | null;
  parentId?: string | null;
  sprintId?: string | null;
  /** Reordenar: a issue vai para entre estas duas. */
  aboveId?: string | null;
  belowId?: string | null;
}

export interface ProjectInput {
  name?: string;
  key?: string;
  description?: string;
  theme?: string | null;
  /** Lista completa, na ordem. id null = coluna nova. */
  columns?: ColumnInput[];
}

export interface ColumnInput {
  id: string | null;
  name: string;
  category: Category;
  wipLimit: number | null;
}

export interface SprintInput {
  project?: string;
  name?: string;
  goal?: string;
  startDate?: string | null;
  endDate?: string | null;
}

export interface CompleteSprintInput {
  /** "backlog", "new" ou o id de uma sprint futura. */
  moveTo?: string;
}

export interface CompleteSprintResult {
  sprint: Sprint;
  movedTo: string;
  done: number;
  notDone: number;
}

export interface LinkInput {
  type: LinkType;
  /** Id ou chave da issue de destino. */
  target: string;
}

// ------------------------------------------------------------- autenticação

export interface LoginInput {
  email: string;
  password: string;
}

/** GET /api/auth/config — o que a tela de entrada pode oferecer (público). */
export interface AuthConfig {
  /** Cadastro aberto: qualquer pessoa cria a própria conta. */
  registration: boolean;
}

/** POST /api/auth/register — cria a conta (já ativa) e já entra. */
export interface RegisterInput {
  name: string;
  email: string;
  password: string;
}

/** GET /api/auth/activation/:token — para pré-preencher a tela de ativação. */
export interface ActivationInfo {
  name: string;
  email: string | null;
  expiresAt: string;
}

/** POST /api/auth/activate — define e-mail, nome e senha e já entra. */
export interface ActivateInput {
  token: string;
  name: string;
  email: string;
  password: string;
}

/** Link de ativação (convite ou redefinição de senha), válido uma vez. */
export interface ActivationLink {
  userId: string;
  token: string;
  /** Caminho relativo para a interface: "/#/ativar/<token>". */
  path: string;
  expiresAt: string;
}

// -------------------------------------------------------------------- conta

export interface AccountInput {
  name?: string;
  email?: string;
}

export interface PasswordChangeInput {
  currentPassword: string;
  newPassword: string;
}

export interface SessionInfo {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  userAgent: string | null;
  current: boolean;
}

export interface ApiTokenInfo {
  id: string;
  name: string;
  /** Começo do token, para reconhecer qual é qual. */
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

/** Devolvido só na criação: o token inteiro não é guardado. */
export interface CreatedApiToken extends ApiTokenInfo {
  token: string;
}

/** Aplicativo MCP autorizado (Cursor, Claude Code). */
export interface McpConnection {
  id: string;
  name: string;
  createdAt: string;
}

export interface OauthConsentPreview {
  clientName: string;
  redirectUri: string;
}

export interface OauthConsentResult {
  redirectTo: string;
}

// -------------------------------------------------------------------- admin

export interface AdminUser extends UserSummary {
  systemRole: SystemRole;
  createdAt: string;
  projectCount: number;
}

export interface CreateUserInput {
  name: string;
  email: string;
  systemRole?: SystemRole;
}

export interface UpdateUserInput {
  name?: string;
  systemRole?: SystemRole;
  /** Só 'active' ou 'disabled' (pending muda sozinho na ativação). */
  status?: 'active' | 'disabled';
}

export interface CreatedUser {
  user: AdminUser;
  activation: ActivationLink;
}

// ------------------------------------------------------------------ membros

/** Por e-mail (convida se a pessoa ainda não tem conta) ou por id. */
export interface AddMemberInput {
  email?: string;
  userId?: string;
  /** Nome para a conta nova, quando o e-mail ainda não existe. */
  name?: string;
  role?: ProjectRole;
}

export interface AddMemberResult {
  member: ProjectMember;
  user: UserSummary;
  /** Presente quando foi criada uma conta nova: mande o link à pessoa. */
  activation: ActivationLink | null;
}

export interface UpdateMemberInput {
  role: ProjectRole;
}

// ------------------------------------------------------------------- outros

/** Corpo de erro de qualquer rota. */
export interface ApiErrorBody {
  error: string;
}

/** Evento SSE em /api/events: `hello` ao conectar, `change` a cada mudança visível. */
export interface ChangeEvent {
  rev: number;
}
