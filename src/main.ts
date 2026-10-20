import 'reflect-metadata';
import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { HttpErrorFilter } from './common/http-error.filter';
import { config } from './config';
import { McpHttp } from './mcp/http';
import { isOauthClientPath } from './mcp/oauth-paths';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  // Atrás do proxy do Railway: o IP real (limite de tentativas) vem do X-Forwarded-For.
  app.set('trust proxy', 1);
  const mcp = app.get(McpHttp);
  app.use(mcp.middleware);
  app.useBodyParser('json', { limit: '2mb' });
  app.useBodyParser('urlencoded', { extended: false, limit: '32kb' });
  app.setGlobalPrefix('api');
  app.use(cookieParser());
  // O callback do Cursor (localhost:8787) troca o código aqui. Sem este header o navegador
  // descarta a resposta e a tela fica em "Authorization session ended".
  app.use((req: Request, res: Response, next: NextFunction) => {
    const path = req.originalUrl || req.path;
    if (!isOauthClientPath(path)) {
      next();
      return;
    }
    const origin = req.get('origin');
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    if (origin) res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
    next();
  });
  app.enableCors({ origin: config.webOrigins, credentials: true });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, stopAtFirstError: true }));
  app.useGlobalFilters(new HttpErrorFilter());
  app.enableShutdownHooks();
  await app.listen(config.port);
  Logger.log(
    `API em http://localhost:${config.port}/api · MCP em http://localhost:${config.port}/mcp · front: ${config.webOrigins.join(', ')}`,
    'Kanban',
  );
}

bootstrap().catch((err: unknown) => {
  Logger.error(err instanceof Error ? err.message : String(err), 'Kanban');
  process.exit(1);
});
