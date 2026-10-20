// Aplica as migrações no banco de testes (kanban_test) antes de `npm test`.
import { spawnSync } from 'node:child_process';

const url = process.env.TEST_DATABASE_URL ?? 'postgresql://kanban:kanban@localhost:5434/kanban_test?schema=public';
if (!/\/kanban_test(\?|$)/.test(url)) {
  console.error('✖ TEST_DATABASE_URL precisa apontar para o banco kanban_test');
  process.exit(1);
}
const result = spawnSync('npx', ['prisma', 'migrate', 'deploy'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, DATABASE_URL: url },
});
process.exit(result.status ?? 1);
