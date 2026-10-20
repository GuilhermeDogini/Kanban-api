/**
 * Cria (ou promove) um admin do sistema ativo, com a senha informada.
 *
 *   npm run create-admin -w @kanban/api -- --email voce@exemplo.com --password "senha forte" --name "Guilherme"
 *
 * Se o e-mail já existe, a conta vira admin ativa, a senha é trocada e as
 * sessões abertas são encerradas.
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { config as loadEnv } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client';
import { hashPassword, passwordProblem } from '../src/auth/crypto';
import { normalizeEmail } from '../src/common/text';

loadEnv({ path: resolve(__dirname, '../.env'), quiet: true });

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_MAX = 60;

function fail(message: string): never {
  console.error(`✖ ${message}`);
  process.exit(1);
}

function readArgs(): { email: string; password: string; name: string | null } {
  const { values } = parseArgs({
    options: { email: { type: 'string' }, password: { type: 'string' }, name: { type: 'string' } },
    strict: true,
  });
  const email = normalizeEmail(values.email ?? '');
  if (!EMAIL_PATTERN.test(email)) fail('informe um e-mail válido: --email voce@exemplo.com');
  const password = values.password ?? '';
  const problem = passwordProblem(password);
  if (problem) fail(problem);
  const name = values.name?.trim() || null;
  if (name && name.length > NAME_MAX) fail(`o nome passa de ${NAME_MAX} caracteres`);
  return { email, password, name };
}

async function main(): Promise<void> {
  const { email, password, name } = readArgs();
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) fail('DATABASE_URL não definida (veja apps/api/.env.example)');

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    const passwordHash = await hashPassword(password);
    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) {
      await prisma.$transaction([
        prisma.user.update({
          where: { id: existing.id },
          data: { passwordHash, systemRole: 'admin', status: 'active', ...(name ? { name } : {}) },
        }),
        prisma.session.deleteMany({ where: { userId: existing.id } }),
        prisma.activationToken.deleteMany({ where: { userId: existing.id, usedAt: null } }),
      ]);
      console.log(`✔ ${email} agora é admin do sistema (senha redefinida, sessões encerradas)`);
      return;
    }
    if (!name) fail('conta nova: informe também --name "Seu nome"');
    await prisma.user.create({ data: { email, name, passwordHash, systemRole: 'admin', status: 'active' } });
    console.log(`✔ admin do sistema criado: ${name} <${email}>`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => fail(err instanceof Error ? err.message : String(err)));
