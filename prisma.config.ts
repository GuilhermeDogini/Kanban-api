import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// O generate roda no build, onde o banco pode não estar disponível; migrate e studio
// falham com a mensagem do próprio Prisma se DATABASE_URL faltar.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
