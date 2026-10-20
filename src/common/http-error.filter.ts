import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Response } from 'express';
import type { ApiErrorBody } from '@kanban/contract';
import { Prisma } from '../generated/prisma/client';
import { OauthError } from '../mcp/oauth.error';

/**
 * Toda resposta de erro sai como { error: "mensagem em português" }.
 * Erro inesperado vira 500 genérico: detalhes ficam só no log.
 */
@Catch()
export class HttpErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) {
      res.end();
      return;
    }
    if (exception instanceof OauthError) {
      res.status(exception.getStatus()).json({ error: exception.code, error_description: exception.description });
      return;
    }
    const { status, message } = this.describe(exception);
    const body: ApiErrorBody = { error: message };
    res.status(status).json(body);
  }

  private describe(exception: unknown): { status: number; message: string } {
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const res = exception.getResponse();
      if (typeof res === 'string') return { status, message: res };
      const msg = (res as { message?: unknown }).message;
      if (Array.isArray(msg)) return { status, message: msg.map(String).join('; ') };
      if (typeof msg === 'string') return { status, message: this.translate(status, msg) };
      return { status, message: exception.message };
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') return { status: HttpStatus.CONFLICT, message: 'já existe um registro com esses dados' };
      if (exception.code === 'P2025') return { status: HttpStatus.NOT_FOUND, message: 'registro não encontrado' };
    }
    this.logger.error(exception instanceof Error ? exception.stack ?? exception.message : String(exception));
    return { status: HttpStatus.INTERNAL_SERVER_ERROR, message: 'erro interno do servidor' };
  }

  /** Mensagens padrão do Nest/Express que podem escapar em inglês. */
  private translate(status: number, message: string): string {
    if (status === HttpStatus.TOO_MANY_REQUESTS) return 'muitas tentativas — espere um pouco e tente de novo';
    if (status === HttpStatus.PAYLOAD_TOO_LARGE) return 'corpo da requisição grande demais';
    if (/^Cannot (GET|POST|PATCH|PUT|DELETE)/.test(message)) return `rota não encontrada: ${message.replace(/^Cannot /, '')}`;
    if (/Unexpected token|JSON/.test(message) && status === HttpStatus.BAD_REQUEST) return 'JSON inválido no corpo da requisição';
    return message;
  }
}
