/**
 * Anexos: tipo, tamanho, permissão e confirmação — contra o banco de TESTE.
 */
import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, test } from 'node:test';
import { HttpException } from '@nestjs/common';
import type * as Api from '@kanban/contract';
import type { AccessService } from '../src/access/access.service';
import type { AuthUser } from '../src/auth/auth.types';
import type { EventsService } from '../src/events/events.service';
import type { AttachmentsService } from '../src/domain/issues/attachments.service';
import type { CommentsService } from '../src/domain/issues/comments.service';
import type { IssuesService } from '../src/domain/issues/issues.service';
import type { ProjectsService } from '../src/domain/projects/projects.service';
import type { PrismaService } from '../src/prisma/prisma.service';
import { MemoryStorage } from '../src/storage/memory.storage';

const TEST_DB = 'postgresql://kanban:kanban@localhost:5434/kanban_test?schema=public';
process.env.DATABASE_URL = TEST_DB;

function errorText(err: HttpException): string {
  const res = err.getResponse();
  const msg = typeof res === 'object' && res !== null && 'message' in res ? res.message : undefined;
  return Array.isArray(msg) ? msg.map(String).join('; ') : err.message;
}

async function expectHttp(p: Promise<unknown>, status: number, message?: RegExp): Promise<void> {
  await assert.rejects(p, (err: unknown) => {
    assert.ok(err instanceof HttpException, `esperava HttpException, veio ${String(err)}`);
    assert.equal(err.getStatus(), status, errorText(err));
    if (message) assert.match(errorText(err), message);
    return true;
  });
}

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);

interface Services {
  prisma: PrismaService;
  attachments: AttachmentsService;
  comments: CommentsService;
  issues: IssuesService;
  projects: ProjectsService;
  storage: MemoryStorage;
}

let s: Services;

before(async () => {
  const [{ PrismaService }, { EventsService }, { AccessService }, p, i, a, c] = await Promise.all([
    import('../src/prisma/prisma.service'),
    import('../src/events/events.service'),
    import('../src/access/access.service'),
    import('../src/domain/projects/projects.service'),
    import('../src/domain/issues/issues.service'),
    import('../src/domain/issues/attachments.service'),
    import('../src/domain/issues/comments.service'),
  ]);
  const { config } = await import('../src/config');
  assert.equal(config.databaseUrl, TEST_DB, 'os testes só rodam no banco kanban_test');
  const storage = new MemoryStorage();
  const prisma = new PrismaService();
  await prisma.$connect();
  const events = new EventsService();
  const access = new AccessService(prisma);
  s = {
    prisma,
    storage,
    projects: new p.ProjectsService(prisma, access, events, storage),
    issues: new i.IssuesService(prisma, access, events, storage),
    attachments: new a.AttachmentsService(prisma, access, events, storage),
    comments: new c.CommentsService(prisma, access, events, storage),
  };
});

after(async () => {
  await s?.prisma.$disconnect();
});

async function reset(): Promise<void> {
  s.storage.objects.clear();
  await s.prisma.$executeRawUnsafe(
    'TRUNCATE "Activity", "Attachment", "Comment", "IssueLink", "Issue", "Sprint", "Column", "ProjectMember", "Project", "User" CASCADE',
  );
}

async function makeUser(name: string, email: string): Promise<AuthUser> {
  const u = await s.prisma.user.create({ data: { name, email, status: 'active' } });
  return { id: u.id, name: u.name, email, status: 'active', systemRole: 'user' };
}

describe('anexos', () => {
  let ana: AuthUser;
  let bia: AuthUser;
  let zed: AuthUser;
  let proj: Api.Project;
  let issue: Api.Issue;

  beforeEach(async () => {
    await reset();
    ana = await makeUser('Ana', 'ana@test.dev');
    bia = await makeUser('Bia', 'bia@test.dev');
    zed = await makeUser('Zed', 'zed@test.dev');
    proj = await s.projects.create(ana, { name: 'Meu Projeto Legal' });
    await s.prisma.projectMember.create({ data: { projectId: proj.id, userId: bia.id, role: 'member' } });
    issue = await s.issues.create(ana, { title: 'Com print' });
  });

  test('tipo recusado e tamanho acima do limite', async () => {
    await expectHttp(
      s.attachments.create(ana, issue.key, { name: 'a.exe', contentType: 'application/octet-stream', size: 10 }),
      400,
      /tipo de arquivo não aceito/,
    );
    await expectHttp(
      s.attachments.create(ana, issue.key, { name: 'a.png', contentType: 'image/png', size: 11 * 1024 * 1024 }),
      400,
      /no máximo 10 MB/,
    );
    await expectHttp(s.attachments.create(ana, issue.key, { name: 'a.png', contentType: 'image/png', size: 0 }), 400, /inteiro positivo/);
  });

  test('quem não é membro não vê a issue nem o anexo', async () => {
    await expectHttp(
      s.attachments.create(zed, issue.key, { name: 'a.png', contentType: 'image/png', size: PNG.length }),
      404,
      /não encontrada/,
    );
  });

  test('confirmação sem objeto falha; com objeto marca ready e entra no detalhe', async () => {
    const started = await s.attachments.create(ana, issue.key, {
      name: 'tela.png',
      contentType: 'image/png',
      size: PNG.length,
    });
    assert.equal(started.attachment.name, 'tela.png');
    assert.equal(started.upload.method, 'PUT');
    assert.match(started.upload.url, /^memory:\/\/put\//);
    await expectHttp(s.attachments.complete(ana, issue.key, started.attachment.id), 400, /ainda não chegou/);

    const key = `issues/${issue.id}/${started.attachment.id}`;
    await s.storage.put(key, PNG, 'image/png');
    const ready = await s.attachments.complete(ana, issue.key, started.attachment.id);
    assert.equal(ready.name, 'tela.png');

    const detail = await s.issues.get(ana, issue.key);
    assert.equal(detail.attachments.length, 1);
    assert.equal(detail.issue.attachmentCount, 1);
    assert.deepEqual(
      detail.activity.filter((a) => a.field === 'attachment').map((a) => [a.from, a.to]),
      [[null, 'tela.png']],
    );

    const link = await s.attachments.url(ana, issue.key, ready.id);
    assert.match(link.url, /^memory:\/\/get\//);
  });

  test('membro que não enviou não apaga; admin e autor apagam', async () => {
    const started = await s.attachments.create(bia, issue.key, { name: 'bia.png', contentType: 'image/png', size: PNG.length });
    const key = `issues/${issue.id}/${started.attachment.id}`;
    await s.storage.put(key, PNG, 'image/png');
    await s.attachments.complete(bia, issue.key, started.attachment.id);

    await expectHttp(s.attachments.remove(zed, issue.key, started.attachment.id), 404);
    // Ana é admin do projeto; Bia enviou.
    await expectHttp(
      s.attachments.create(ana, issue.key, { name: 'x.png', contentType: 'image/png', size: PNG.length }).then(async (x) => {
        await s.storage.put(`issues/${issue.id}/${x.attachment.id}`, PNG, 'image/png');
        await s.attachments.complete(ana, issue.key, x.attachment.id);
        return s.attachments.remove(bia, issue.key, x.attachment.id);
      }),
      403,
      /só quem enviou/,
    );

    await s.attachments.remove(bia, issue.key, started.attachment.id);
    assert.equal((await s.issues.get(ana, issue.key)).attachments.length, 1);
    const leftover = (await s.issues.get(ana, issue.key)).attachments[0];
    assert.ok(leftover);
    await s.attachments.remove(ana, issue.key, leftover.id);
    assert.equal((await s.issues.get(ana, issue.key)).attachments.length, 0);
    assert.equal(s.storage.objects.size, 0);
  });

  test('no máximo 20 anexos por issue', async () => {
    for (let n = 0; n < 20; n += 1) {
      await s.attachments.create(ana, issue.key, { name: `a${n}.png`, contentType: 'image/png', size: PNG.length });
    }
    await expectHttp(
      s.attachments.create(ana, issue.key, { name: 'a21.png', contentType: 'image/png', size: PNG.length }),
      400,
      /no máximo 20 anexos/,
    );
  });

  test('anexo do comentário aparece no comentário, não na seção da issue', async () => {
    const comment = await s.comments.add(ana, issue.key, { body: 'olha o print' });
    const started = await s.attachments.createOnComment(ana, comment.id, {
      name: 'print.png',
      contentType: 'image/png',
      size: PNG.length,
    });
    assert.equal(started.attachment.commentId, comment.id);
    await expectHttp(s.attachments.createOnComment(zed, comment.id, { name: 'x.png', contentType: 'image/png', size: PNG.length }), 404);

    await s.storage.put(`issues/${issue.id}/${started.attachment.id}`, PNG, 'image/png');
    await s.attachments.completeOnComment(ana, comment.id, started.attachment.id);

    const detail = await s.issues.get(ana, issue.key);
    assert.equal(detail.attachments.length, 0);
    assert.equal(detail.comments[0]?.attachments.length, 1);
    assert.equal(detail.comments[0]?.attachments[0]?.name, 'print.png');
    assert.equal(detail.issue.attachmentCount, 1);
  });

  test('no máximo 5 anexos por comentário; apagar o comentário apaga o arquivo', async () => {
    const comment = await s.comments.add(ana, issue.key, { body: '' });
    for (let n = 0; n < 5; n += 1) {
      await s.attachments.createOnComment(ana, comment.id, { name: `c${n}.png`, contentType: 'image/png', size: PNG.length });
    }
    await expectHttp(
      s.attachments.createOnComment(ana, comment.id, { name: 'c6.png', contentType: 'image/png', size: PNG.length }),
      400,
      /no máximo 5 anexos/,
    );

    const first = await s.prisma.attachment.findFirst({ where: { commentId: comment.id } });
    assert.ok(first);
    await s.storage.put(first.key, PNG, 'image/png');
    await s.attachments.completeOnComment(ana, comment.id, first.id);
    await s.comments.remove(ana, comment.id);
    assert.equal(s.storage.objects.size, 0);
    assert.equal((await s.issues.get(ana, issue.key)).comments.length, 0);
  });
});
