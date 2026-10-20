import { Controller, Get, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ChangeEvent } from '@kanban/contract';
import { AccessService } from '../access/access.service';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators';
import { EventsService } from './events.service';

const PING_MS = 25_000;

@Controller('events')
export class EventsController {
  constructor(
    private readonly events: EventsService,
    private readonly access: AccessService,
  ) {}

  /** SSE: `hello` ao conectar e `change { rev }` quando algo visível para a pessoa muda. */
  @Get()
  stream(@CurrentUser() user: AuthUser, @Req() req: Request, @Res() res: Response): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (event: string, data: ChangeEvent) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    res.write('retry: 2000\n');
    send('hello', { rev: this.events.rev });

    const sub = this.events.changes.subscribe((notice) => {
      void (async () => {
        if (notice.userIds.includes(user.id)) return send('change', { rev: notice.rev });
        if (!notice.projectIds.length) return;
        const mine = new Set(await this.access.visibleProjectIds(user.id));
        if (notice.projectIds.some((id) => mine.has(id))) send('change', { rev: notice.rev });
      })().catch(() => undefined);
    });
    const ping = setInterval(() => res.write(': ping\n\n'), PING_MS);
    req.on('close', () => {
      clearInterval(ping);
      sub.unsubscribe();
    });
  }
}
