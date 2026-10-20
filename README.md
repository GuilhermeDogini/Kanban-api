# kanban-api

API do Kanban: contas e login, projetos com membros, quadro, backlog, sprints, issues, comentários, vínculos, atualização em tempo real (SSE) e MCP (`/mcp`) para Cursor e Claude Code. NestJS 12 + Prisma 7 + PostgreSQL.

A interface é outro projeto: **kanban-web** (pasta `../web`).

## Rodar localmente

Precisa de Node 20.19+ e Docker.

```bash
npm install
npm run db:up      # Postgres em Docker (porta 5434; cria também o banco kanban_test)
npm run migrate    # cria/atualiza as tabelas
npm run dev        # http://localhost:3737/api
```

Configuração em `.env` (modelo em `.env.example`). O cadastro aberto vem ligado (`REGISTRATION=open`): qualquer pessoa cria a própria conta em `#/cadastro`, começando sem projetos. Para aceitar só convites, use `REGISTRATION=closed`.

Banco vazio? Crie a primeira conta de admin:

```bash
npm run create-admin -- --email voce@exemplo.com --password "uma-senha-forte" --name "Seu nome"
```

Ou importe o JSON do quadro antigo, de 1 usuário:

```bash
npm run import:legacy -- --file data/kanban.json --admin-email voce@exemplo.com --admin-password "uma-senha-forte"
```

## Comandos

| Comando | O que faz |
|---|---|
| `npm run dev` | API com recarga |
| `npm test` | Testes (banco `kanban_test`) |
| `npm run typecheck` | Confere os tipos |
| `npm run build` / `npm run start:prod` | Build e execução em produção (aplica migrações) |
| `npm run studio` | Prisma Studio |
| `npm run kb -- help` | CLI (precisa de `KANBAN_TOKEN`, criado em Minha conta › Tokens de API) |

## Contrato com o front

`src/contract.d.ts` descreve tudo o que a API aceita e devolve. Esta é a cópia **oficial**: ao mudar, atualize a cópia do front (`npm run sync:contract` na kanban-web).

Arquitetura, regras de negócio, rotas, segurança e publicação: [DOCUMENTACAO.md](DOCUMENTACAO.md).
