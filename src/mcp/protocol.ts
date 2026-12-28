import { MCP_PROTOCOL_VERSIONS, MCP_SERVER_NAME, MCP_SERVER_VERSION } from './constants';
import { MCP_TOOLS, type ToolResult } from './tools';

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
}

interface JsonRpcSuccess {
  jsonrpc: '2.0';
  id: string | number;
  result: unknown;
}

interface JsonRpcFailure {
  jsonrpc: '2.0';
  id: string | number | null;
  error: { code: number; message: string };
}

export type JsonRpcResponse = JsonRpcSuccess | JsonRpcFailure;

export interface ProtocolResult {
  status: number;
  body: JsonRpcResponse | JsonRpcResponse[] | null;
}

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

function isId(value: unknown): value is string | number {
  return typeof value === 'string' || typeof value === 'number';
}

function fail(id: string | number | null, code: number, message: string): JsonRpcFailure {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function ok(id: string | number, result: unknown): JsonRpcSuccess {
  return { jsonrpc: '2.0', id, result };
}

function pickProtocolVersion(requested: unknown): string {
  if (typeof requested === 'string' && (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested)) {
    return requested;
  }
  return MCP_PROTOCOL_VERSIONS[0];
}

function asArgs(params: unknown): Record<string, unknown> {
  if (!params || typeof params !== 'object' || Array.isArray(params)) return {};
  const record = params as Record<string, unknown>;
  const args = record.arguments;
  if (args && typeof args === 'object' && !Array.isArray(args)) return args as Record<string, unknown>;
  return {};
}

export type CallTool = (name: string, args: Record<string, unknown>) => Promise<ToolResult>;

async function handleCall(req: JsonRpcRequest, callTool: CallTool): Promise<JsonRpcResponse | null> {
  if (req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
    return fail(isId(req.id) ? req.id : null, INVALID_REQUEST, 'pedido JSON-RPC inválido');
  }
  const id = req.id;
  const notification = id === undefined;
  if (!notification && !isId(id)) return fail(null, INVALID_REQUEST, 'id inválido');

  const method = req.method;
  const params = req.params;

  if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
    return null;
  }

  if (notification) return null;
  const rpcId = id as string | number;

  if (method === 'initialize') {
    const requested =
      params && typeof params === 'object' && !Array.isArray(params)
        ? (params as { protocolVersion?: unknown }).protocolVersion
        : undefined;
    return ok(rpcId, {
      protocolVersion: pickProtocolVersion(requested),
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
      instructions:
        'Kanban da conta autorizada. Use list_projects e list_issues para ver o quadro, create_project para abrir um projeto novo, update_project para mudar nome, descrição e colunas, create_issue e update_issue para gravar, add_comment para comentar, delete_issue para apagar. Só aparecem os projetos em que a pessoa é membro.',
    });
  }

  if (method === 'ping') return ok(rpcId, {});

  if (method === 'tools/list') {
    return ok(rpcId, {
      tools: MCP_TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: t.annotations,
      })),
    });
  }

  if (method === 'tools/call') {
    const name =
      params && typeof params === 'object' && !Array.isArray(params)
        ? (params as { name?: unknown }).name
        : undefined;
    if (typeof name !== 'string' || !name) return fail(rpcId, INVALID_PARAMS, 'informe o nome da ferramenta');
    const result = await callTool(name, asArgs(params));
    return ok(rpcId, result);
  }

  return fail(rpcId, METHOD_NOT_FOUND, `método não suportado: ${method}`);
}

export async function handleJsonRpc(body: unknown, callTool: CallTool): Promise<ProtocolResult> {
  if (Array.isArray(body)) {
    if (body.length === 0) {
      return { status: 400, body: fail(null, INVALID_REQUEST, 'lote vazio') };
    }
    const parts: JsonRpcResponse[] = [];
    for (const item of body) {
      const part = await handleCall(item as JsonRpcRequest, callTool);
      if (part) parts.push(part);
    }
    if (!parts.length) return { status: 202, body: null };
    return { status: 200, body: parts };
  }
  if (!body || typeof body !== 'object') {
    return { status: 400, body: fail(null, PARSE_ERROR, 'JSON-RPC inválido') };
  }
  try {
    const part = await handleCall(body as JsonRpcRequest, callTool);
    if (!part) return { status: 202, body: null };
    return { status: 200, body: part };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'erro interno';
    const id = isId((body as JsonRpcRequest).id) ? (body as JsonRpcRequest).id : null;
    return { status: 200, body: fail(id as string | number | null, INTERNAL_ERROR, message) };
  }
}
