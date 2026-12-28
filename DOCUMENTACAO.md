# Kanban — documentação completa

Quadro no estilo Jira para pequenas equipes, com contas, login e projetos compartilhados.
São **dois projetos independentes** (cada um com o próprio repositório):

- **kanban-api** (esta pasta): NestJS + Prisma + PostgreSQL. Vai para o Railway.
- **kanban-web** (pasta `../web`): React + Vite + Tailwind + shadcn/ui. Vai para a Vercel.

O contrato entre os dois é o arquivo `src/contract.d.ts` (só tipos). A cópia oficial é a
desta API; o front guarda uma cópia e a atualiza com `npm run sync:contract`.

O [README.md](README.md) é a versão curta. Estado em 02/10/2026.

**Histórico:** até 28/09 era um quadro de um usuário só (Node sem dependências + JSON);
depois ganhou interface em React; em 02/10 virou multiusuário. Backups das versões
anteriores, com código e dados:
`D:\projetos\projetos\pessoal\kanban-backup-vanilla-20260928-2307.zip`,
`D:\projetos\projetos\pessoal\kanban-backup-react-20261002-0015.zip` e
`D:\projetos\projetos\pessoal\kanban-backup-monorepo-20261002-1412.zip` (último estado
antes de separar front e back).

---

## 1. Para que serve

Guardar num lugar só as tarefas dos projetos do Guilherme e dividir projetos com outras
pessoas (o primo, clientes, uma equipe que cresça), cada uma vendo só o que é dela.

Também é a **fonte das pendências** entre sessões com o Claude: o que fica para depois
vira tarefa em "A fazer" do projeto certo, com descrição suficiente para ser retomada
sem a conversa original. O Claude escreve pela CLI ou pela API, com um token pessoal.

---

## 2. Como rodar

Requisitos: **Node 20.19+** e **Docker**.

Dois terminais:

```bash
# terminal 1 — API (nesta pasta)
npm install
npm run db:up        # Postgres 16 em Docker: container kanban-postgres, porta 5434
npm run migrate      # aplica as migrações (prisma migrate dev)
npm run dev          # http://localhost:3737/api, recarrega ao editar

# terminal 2 — interface (pasta ../web)
npm install
npm run dev          # http://localhost:5180
```

Abra **http://localhost:5180**. O Vite repassa `/api` (e o SSE) para a API, então o
cookie de login é do próprio localhost.

Primeira conta, num banco vazio:

```bash
npm run create-admin -- --email voce@exemplo.com --password "senha-forte" --name "Guilherme"
```

Trazer os dados do quadro de 1 usuário (`data/kanban.json`, só leitura):

```bash
npm run import:legacy -- --file data/kanban.json --admin-email voce@exemplo.com --admin-password "senha-forte"
```

A importação só roda em banco sem projetos. Ela cria a conta admin, uma conta
**pendente** para cada pessoa citada no quadro antigo (responsáveis, relatores, autores)
e imprime o link de ativação de cada uma.

### Scripts da API

| Comando | O que faz |
|---|---|
| `npm run dev` | API com recarga (`nest start --watch`) |
| `npm run build` | `prisma generate` + build em `dist/` |
| `npm start` / `npm run start:prod` | Roda o build / aplica migrações e roda (produção) |
| `npm run typecheck` | Confere os tipos (TS 5.9) |
| `npm test` | Migra o `kanban_test` e roda os testes (domínio e contas) |
| `npm run db:up` / `db:down` | Sobe / para o Postgres local |
| `npm run migrate` | Cria e aplica migração a partir do `schema.prisma` |
| `npm run studio` | Prisma Studio |
| `npm run create-admin -- …` | Cria ou promove um admin do sistema |
| `npm run import:legacy -- …` | Importa o JSON do quadro antigo |
| `npm run kb -- …` | CLI |

Da interface (`../web`): `npm run dev`, `npm run build` (gera `dist/`), `npm run typecheck`
(TS 7) e `npm run sync:contract`.

### Variáveis da API (`.env`, modelo em `.env.example`)

| Variável | Padrão local | Uso |
|---|---|---|
| `DATABASE_URL` | `postgresql://kanban:kanban@localhost:5434/kanban` | Postgres |
| `PORT` | `3737` | Porta da API |
| `WEB_ORIGINS` | `http://localhost:5180` | Origens do front aceitas (CORS e proteção CSRF), separadas por vírgula |
| `APP_URL` | `http://localhost:5180` | Endereço do front, para montar os links de ativação |
| `COOKIE_SECURE` | `false` | `true` em produção (HTTPS) |
| `COOKIE_DOMAIN` | vazio | Em produção com subdomínios: `.seudominio.com` |
| `SESSION_DAYS` | `30` | Duração da sessão |
| `ACTIVATION_HOURS` | `72` | Validade dos links de ativação |
| `REGISTRATION` | `open` | `open` = cadastro aberto (qualquer pessoa cria a conta); `closed` = só por convite |
| `S3_ENDPOINT` | — | Endpoint do bucket (Railway: `https://t3.storageapi.dev`) |
| `S3_BUCKET` | — | Nome do bucket |
| `S3_REGION` | `auto` | Região S3 |
| `S3_ACCESS_KEY_ID` | — | Chave do bucket (os quatro S3_* precisam vir juntos) |
| `S3_SECRET_ACCESS_KEY` | — | Segredo do bucket |

Interface (`../web/.env`, modelo em `.env.example`): `VITE_API_URL` vazio em dev (usa o
proxy); em produção, o endereço da API (ex.: `https://api.kanban.seudominio.com`).
`WEB_PORT`/`API_PORT` mudam as portas do Vite e do proxy, se preciso.

---

## 3. Estrutura

```
kanban/
├─ api/                    kanban-api — NestJS 12 + Prisma 7 (este projeto)
│  ├─ docker-compose.yml   Postgres local (cria também o banco kanban_test)
│  ├─ docker/              script de inicialização do Postgres
│  ├─ cli.js               CLI (Node puro, sem dependências; fala com a API por token)
│  ├─ data/                JSON do quadro antigo (fonte da importação; fora do git)
│  ├─ prisma/              schema.prisma, migrations/
│  ├─ prisma.config.ts     configuração do Prisma CLI (lê DATABASE_URL)
│  ├─ scripts/             create-admin, import-legacy, migrate-test-db
│  ├─ test/                domain, accounts, attachments, mcp (node:test)
│  └─ src/
│     ├─ contract.d.ts     contrato da API (cópia OFICIAL; só tipos)
│     ├─ main.ts, app.module.ts, config.ts, health.controller.ts
│     ├─ prisma/           PrismaService (adaptador pg)
│     ├─ common/           erros em português, filtro { error }, texto/datas
│     ├─ auth/             guard global, sessão, senha (scrypt), login, ativação
│     ├─ access/           quem vê e mexe em quê (membros, admins de projeto)
│     ├─ events/           revisão + SSE (/api/events)
│     ├─ account/          conta, sessões, tokens, membros de projeto
│     ├─ admin/            gestão de contas (admin do sistema)
│     ├─ domain/           projetos, colunas, issues, comentários, vínculos, sprints, estado
│     ├─ mcp/              OAuth (login no navegador) e POST /mcp
│     └─ generated/prisma/ client gerado (fora do git)
└─ web/                    kanban-web — React 19 + Vite 8 + Tailwind 4 + shadcn/ui
   ├─ public/themes.js     as 12 paletas; aplica o tema antes da primeira pintura
   ├─ scripts/             sync-contract (copia o contrato da API)
   └─ src/
      ├─ contract.d.ts     cópia do contrato (não editar aqui)
      ├─ state/            auth, data (React Query + SSE), ui (rota, filtros), dialogs, route
      ├─ lib/              api, board (índices e consultas), markdown, format, themes
      └─ components/       ui (shadcn), common, layout, auth, account, admin, board,
                           backlog, dnd, issue, dialogs, reports, settings
```

Nos dois projetos, `import type { … } from '@kanban/contract'` aponta para o
`src/contract.d.ts` local (mapeado no `tsconfig`).

---

## 4. Arquitetura

```
 navegador (React) ──cookie kb_session──┐
                                        ├──► API NestJS ──► Prisma ──► PostgreSQL
 CLI / scripts ──Authorization: Bearer──┘        │
 navegador ◄──── /api/events (SSE: change {rev}) ┘
```

- **Toda rota exige login**, exceto as marcadas como públicas (login, ativação, health).
  O guard global aceita o cookie da sessão (navegador) ou um token pessoal (CLI).
- **Acesso por projeto** (`AccessService`): cada consulta confere se a pessoa é membro;
  quem não é recebe **404** (não revela que o projeto existe). Ações de admin do projeto
  dão **403** para membros.
- **Transações**: mutações com vários passos rodam numa transação; um erro no meio não
  deixa nada pela metade.
- **Tempo real**: cada mutação chama `events.changed({ projectIds, userIds })`. A conexão
  SSE de cada pessoa só recebe `change { rev }` se a mudança for de um projeto dela (ou da
  própria conta); a interface então busca `/api/state` de novo. O contador `rev` fica em
  memória — suficiente com **uma instância** da API.
- **Interface**: React Query guarda o `/api/state` sem refazer a busca sozinho (quem avisa
  é o SSE). Mudanças passam por `useRun()` (chama a API, mostra erro, recarrega); arrastar e
  editar campos aplicam antes uma atualização otimista. Um 401 em qualquer chamada leva de
  volta ao login.
- **Rotas (hash)**: `#/CHAVE/visão/ISSUE` (visão: board, backlog, reports, settings),
  `#/conta`, `#/admin`, `#/ativar/<token>`.
- **Estilo**: Tailwind + shadcn/ui; os tokens do shadcn derivam das variáveis `--kb-*` que
  o `themes.js` grava conforme o tema do projeto.

---

## 5. Modelo de dados (`prisma/schema.prisma`)

| Tabela | Campos principais |
|---|---|
| `User` | email (único, null em contas importadas não ativadas), name, passwordHash, systemRole (admin/user), status (pending/active/disabled) |
| `Session` | userId, tokenHash, userAgent, lastSeenAt, expiresAt |
| `ApiToken` | userId, name, prefix, tokenHash, lastUsedAt |
| `ActivationToken` | userId, tokenHash, createdBy, expiresAt, usedAt |
| `Project` | key (única), name, description, theme, nextNumber |
| `ProjectMember` | projectId + userId, role (admin/member) |
| `Column` | projectId, name, category (todo/doing/done), wipLimit, position |
| `Issue` | projectId + number (únicos juntos), title, description, type, priority, statusId, assigneeId, reporterId, labels[], points, dueDate (AAAA-MM-DD), epicId, parentId, sprintId, rank, resolvedAt |
| `IssueLink` | sourceId, targetId, type (blocks/relates/duplicates) |
| `Sprint` | projectId, name, goal, state (future/active/closed), startDate, endDate, report |
| `Comment` | issueId, authorId, authorName, body |
| `Activity` | issueId, actorId, actorName, field, from, to |

Segredos (sessão, token, ativação) nunca são guardados: só o SHA-256. Senhas usam scrypt.
Comentários e histórico guardam o **nome do momento**, então continuam legíveis se a conta
mudar de nome ou sair. A chave legível da issue (`HYL-12`) é `project.key` + `number`.

**Convenção de entrada:** `undefined` (campo ausente) não mexe; `null` limpa.

---

## 6. Regras de negócio

### Contas
- **Cadastro aberto** (`REGISTRATION=open`, `#/cadastro`): nome, e-mail e senha; a conta
  nasce ativa, como usuário comum, **sem projetos**, e já entra. Ela só vê o que criar ou
  aquilo para que for convidada. E-mail já cadastrado é recusado — inclusive o de um
  convite pendente, para ninguém tomar um convite sem ter o link. Com `closed`, o cadastro
  responde 403 e a tela de login volta a sugerir pedir um convite.
- **pending** → recebeu convite, ainda sem senha (não entra). **active** → entra.
  **disabled** → não entra; desativar apaga sessões e tokens.
- **Link de ativação**: uso único, vale `ACTIVATION_HOURS`. Serve para convite e para
  redefinir senha. Gerar um novo invalida os anteriores da mesma conta. Ativar define
  nome, e-mail e senha, encerra outras sessões e já entra.
- Senha: mínimo 8 caracteres. Trocar a senha encerra as **outras** sessões.
- Sempre existe pelo menos um admin do sistema ativo; ninguém se desativa ou se rebaixa.

### Projetos e membros
- Quem cria o projeto vira **admin** dele.
- **Admin do projeto**: edita nome, chave, descrição, colunas e tema; adiciona e remove
  pessoas; muda papéis; exclui o projeto.
- **Membro**: issues, comentários, vínculos e sprints. Pode sair do projeto.
- Adicionar por **e-mail**: se a conta existe, entra direto; se não, nasce uma conta
  pendente e a API devolve o link de ativação para o admin mandar.
- O projeto nunca fica sem admin (rebaixar ou remover o último dá erro).
- Responsável e relator só podem ser **membros** do projeto (por id, e-mail, nome ou
  `@me`). Quem sai do projeto continua como responsável das issues antigas.
- Comentário: edita quem escreveu; exclui quem escreveu ou um admin do projeto.

### Issues (iguais à versão anterior)
- **Status** por id ou nome da coluna, sem maiúscula nem acento: nome exato, começo ou
  trecho (`prog` acha "Em progresso"); trecho ambíguo é recusado listando as candidatas.
- **Épico** não entra em sprint nem em outro épico. **Subtarefa** exige pai do mesmo
  projeto (história, tarefa ou bug), herda a sprint do pai e segue o épico dele. Issue com
  subtarefas não vira épico nem subtarefa. Quando a sprint do pai muda, as subtarefas vão
  junto; quando um épico deixa de ser épico, as issues dele perdem o vínculo.
- `resolvedAt` é preenchido ao entrar numa coluna "concluído" e limpo ao sair.
- **Ordem (rank)**: issue nova vai para o fim (`maior + 1024`); reordenar põe no meio das
  vizinhas (`aboveId`/`belowId`); com vão menor que `1e-6` o projeto é renumerado.
- Etiquetas: até 15, até 40 caracteres, espaços viram `-`. Pontos: 0–999, uma casa,
  aceita vírgula. Entrega: data real.
- Excluir issue leva as subtarefas, comentários, histórico e vínculos.

### Colunas
- 1 a 12, nome único no projeto (sem diferenciar maiúscula/acento). Remover uma coluna
  move as issues para a primeira "a fazer". Projeto novo: A fazer · Em progresso (WIP 3) ·
  Em revisão · Concluído.

### Sprints
- Uma ativa por projeto. Iniciar sem datas: hoje até +14 dias. Concluir conta como feita
  a issue em "concluído" **e** com as subtarefas concluídas; as abertas (com subtarefas) vão
  para o backlog, para uma sprint futura ou para uma nova. Excluir devolve ao backlog.

### Vínculos
- `blocks`, `relates`, `duplicates`. Sem vínculo consigo mesma nem repetido (`relates`
  vale nos dois sentidos). Entre projetos, só se a pessoa for membro dos dois.

### Anexos
- JPEG, PNG, GIF, WebP e PDF; até 10 MB; até 20 por issue. O arquivo vai para um
  bucket privado (Railway); o Postgres guarda só a ficha. O navegador envia e
  baixa por URL assinada (expira em 5 min). Quem é membro envia, lista e baixa;
  quem enviou ou um admin do projeto apaga. A chave do objeto é gerada no
  servidor (`issues/{issueId}/{id}`). Sem credencial de bucket, o resto da API
  sobe; enviar anexo responde que o armazenamento não está configurado.

---

## 7. API (prefixo `/api`)

Erros: `{ "error": "mensagem em português" }` com 400, 401 (sem login), 403 (sem
permissão ou origem não permitida), 404, 409, 429 (muitas tentativas) ou 500. Os tipos de
entrada e saída estão em `src/contract.d.ts`.

| Método | Rota | Quem |
|---|---|---|
| GET | `/auth/config` → `{ registration }` | público |
| POST | `/auth/register` `{name, email, password}` → Me (cookie) | público, 5/min (403 se fechado) |
| POST | `/auth/login` `{email, password}` → Me (cookie) | público, 5/min |
| POST | `/auth/logout` | — |
| GET | `/auth/me` → Me | logado |
| GET | `/auth/activation/:token` → ActivationInfo | público |
| POST | `/auth/activate` `{token, name, email, password}` → Me (cookie) | público, 5/min |
| PATCH | `/account` `{name?, email?}` | logado |
| POST | `/account/password` `{currentPassword, newPassword}` | logado, 5/min |
| GET / DELETE | `/account/sessions`, `/account/sessions/:id` | logado |
| GET / POST / DELETE | `/account/tokens`, `/account/tokens/:id` (criar só pelo navegador) | logado |
| GET / POST | `/admin/users` | admin do sistema |
| PATCH | `/admin/users/:id` `{name?, systemRole?, status?}` | admin do sistema |
| POST | `/admin/users/:id/activation-link` | admin do sistema |
| GET | `/state` → BoardState (só o visível) | logado |
| GET | `/export` → backup JSON do visível | logado |
| POST | `/projects` | logado |
| PATCH / DELETE | `/projects/:ref` | admin do projeto |
| GET | `/projects/:ref/members` | membro |
| POST | `/projects/:ref/members` `{email? \| userId?, name?, role?}` | admin do projeto |
| PATCH / DELETE | `/projects/:ref/members/:userId` | admin (ou a própria pessoa, para sair) |
| POST | `/issues` | membro |
| GET / PATCH / DELETE | `/issues/:ref` (id ou chave) | membro |
| POST | `/issues/:ref/comments` | membro |
| PATCH / DELETE | `/comments/:id` | autor (excluir: autor ou admin) |
| POST | `/comments/:id/attachments` `{name, contentType, size}` → URL de PUT | membro |
| POST | `/comments/:id/attachments/:attId/complete` | membro |
| GET | `/comments/:id/attachments/:attId/url` → URL curta de download | membro |
| DELETE | `/comments/:id/attachments/:attId` | autor ou admin do projeto |
| POST | `/issues/:ref/attachments` `{name, contentType, size}` → URL de PUT | membro |
| POST | `/issues/:ref/attachments/:id/complete` | membro |
| GET | `/issues/:ref/attachments/:id/url` → URL curta de download | membro |
| DELETE | `/issues/:ref/attachments/:id` | autor ou admin do projeto |
| POST / DELETE | `/issues/:ref/links`, `/issues/:ref/links/:type/:target` | membro |
| POST | `/sprints` · PATCH/DELETE `/sprints/:id` · POST `/sprints/:id/start`, `/complete` | membro |
| GET | `/events` (SSE) | logado |
| GET | `/health` | público |
| GET | `/oauth/authorize` | público (302 para `#/autorizar` no front) |
| POST | `/oauth/register` | público (RFC 7591, cliente do MCP) |
| POST | `/oauth/token` | público (código PKCE ou renovação) |
| GET | `/oauth/consent-preview` | sessão do navegador |
| POST | `/oauth/consent` · `/oauth/deny` | sessão do navegador |
| GET / DELETE | `/account/mcp-clients`, `/account/mcp-clients/:id` | logado |

Fora do prefixo `/api` (o Cursor e o Claude procuram na origem da URL):

| Método | Rota | Quem |
|---|---|---|
| GET | `/.well-known/oauth-authorization-server` | público |
| GET | `/.well-known/oauth-protected-resource` (e `/mcp`) | público |
| POST | `/mcp` | Bearer do OAuth (401 inicia o login no navegador) |

Exemplo com token:

```bash
curl -X POST http://localhost:3737/api/issues -H "Authorization: Bearer kb_..." \
  -H "Content-Type: application/json" -d '{"title":"Minha issue","project":"HYL","sprintId":"active"}'
```

---

## 8. CLI (`cli.js`)

Node puro, sem dependências. Precisa da API rodando e de um token (Minha conta › Tokens
de API).

| Variável | Padrão | Uso |
|---|---|---|
| `KANBAN_TOKEN` | — | Token pessoal (obrigatório) |
| `KANBAN_URL` | `http://127.0.0.1:3737` | Onde está a API |
| `KANBAN_PROJECT` | — | Projeto padrão quando há mais de um |
| `KANBAN_WEB_URL` | `http://localhost:5180` | Base do link impresso pelo `open` |

Comandos: `projects`, `list [--project K] [--status nome] [--mine] [--assignee nome] [--type bug] [--all]`,
`show CHAVE`, `add "título" [opções]`, `edit CHAVE --campo valor`, `move CHAVE coluna`,
`done CHAVE`, `assign CHAVE nome|email|me|none`, `comment CHAVE "texto"`, `branch CHAVE`,
`open CHAVE`. `npm run kb -- help` mostra as opções. As ações aparecem no histórico com o
nome da conta dona do token.

---

## 9. Interface

- **Login**, **cadastro** (`#/cadastro`, quando aberto) e **ativação** (`#/ativar/<token>`:
  nome, e-mail, senha).
- **Menu do usuário** (canto direito): Minha conta, Administração (admin do sistema), Sair.
- **Autorizar** (`#/autorizar?…`): o Cursor ou o Claude abrem o navegador; a pessoa
  entra se precisar e confirma o aplicativo. O POST do formulário devolve 302 para o
  callback (`cursor://` ou `http://localhost:8787/callback`). O token não aparece para colar.
- **Minha conta**: perfil, troca de senha, sessões abertas (encerrar uma ou as outras),
  aplicativos MCP (encerrar um acesso), tokens de API (o token aparece uma vez só).
- **Administração**: contas (status, papel, nº de projetos), criar conta (gera link),
  gerar link de ativação/nova senha, desativar/reativar, promover/rebaixar.
- **Quadro**: colunas com WIP, raias por responsável/épico/prioridade, filtros (busca,
  pessoas, só minhas, recentes, tipo, prioridade, etiqueta, épico), criação no fim da
  coluna, arrastar e soltar (mouse, toque e teclado: Espaço pega/solta, setas movem).
- **Backlog**: sprints e backlog com planejamento por arraste, painel de épicos.
- **Issue aberta**: título, descrição em Markdown (caixas clicáveis), anexos
  (arquivo, arraste e colar print), subtarefas, vínculos, comentários, histórico,
  campos laterais; Branch/Commit copiam nomes prontos.
- **Relatórios**: burndown, vazão semanal, velocidade, lead time, carga por pessoa,
  distribuições, atrasadas.
- **Configurações**: Projeto, Colunas, **Membros**, Aparência (tema — admin), Dados
  (exportar), Excluir projeto (admin). Para membros, o que é de admin aparece só leitura.
- **Temas**: 12 paletas (8 escuras, 4 claras), uma por projeto, aplicadas na hora.
- **Atalhos**: `C` criar · `/` buscar · `1`–`4` telas · `T` temas · `?` ajuda · `Esc` fechar.

---

## 10. Segurança

- **Senhas** com scrypt (N=2¹⁵); tokens de sessão/API/ativação aleatórios de 256 bits,
  guardados só como SHA-256.
- **Cookie** `kb_session`: `httpOnly`, `SameSite=Lax`, `Secure` em produção.
- **CSRF**: além do `SameSite`, toda requisição que muda algo e vem de navegador precisa
  de `Origin` na lista `WEB_ORIGINS` (senão 403). Sem `Origin`, só passa com token.
- **CORS** só para `WEB_ORIGINS`, com credenciais.
- **Cadastro aberto** não dá acesso a nada além da própria conta (sem projetos); feche com
  `REGISTRATION=closed` se o quadro ficar exposto e não quiser contas desconhecidas. Não há
  verificação de e-mail (não há envio de e-mail).
- **Força bruta**: cadastro, login, ativação e troca de senha limitados a 5/min por IP; limite geral
  de 600/min. `trust proxy` ligado para o IP real atrás do Railway.
- **Mesma mensagem** para e-mail inexistente e senha errada (e o hash roda mesmo assim).
- Quem não é membro recebe 404 em vez de 403, para não revelar projetos.
- **Escape**: o React escapa todo texto; o único HTML cru é o Markdown, que escapa antes de
  formatar e só gera links `http`, `https` e `mailto`.
- Token de API não cria outros tokens (só pelo navegador logado).
- **MCP** (`/mcp`): Streamable HTTP sem sessão, JSON-RPC. O Bearer é um acesso OAuth
  curto (1 h) com renovação (30 dias, trocada a cada uso). Código e tokens só como
  SHA-256. Redirect de volta em localhost/`127.0.0.1`, no callback HTTPS do Cursor
  (`www.cursor.com`) ou no esquema do aplicativo (`cursor://`, …).   PKCE S256 obrigatório. Ferramentas chamam os mesmos serviços da
  API, inclusive criar projeto (quem cria vira admin) e editar nome, descrição e colunas (só admin). Quem não é membro continua recebendo 404. Origin de navegador estranho no `/mcp`
  é recusado; pedido sem Origin (o aplicativo) passa. `/oauth/token` e `/oauth/register`
  aceitam o callback do Cursor (`http://localhost:8787`), porque a prova é o PKCE, não o cookie.

Para ligar o Cursor ou o Claude Code, com a API nesta máquina: cadastre um servidor
MCP remoto na URL `http://localhost:3737/mcp`. O aplicativo abre o navegador em
`http://localhost:5180`. Depois de autorizar, as ferramentas agem como essa conta.
- Vulnerabilidades conhecidas: o `npm audit` aponta `mysql2` e `deepmerge-ts` dentro do
  **CLI do Prisma** (ferramenta de desenvolvimento/migração, fora das requisições).

---

## 11. Testes

`npm test` aplica as migrações no banco **`kanban_test`** e roda 71 testes (node:test):
regras puras do domínio, DTOs com o mesmo `ValidationPipe` da API, cenários com banco
(projeto e colunas, issues, status por nome, rank e rebalanceamento, épico/subtarefa,
membros, sprints, vínculos, anexos, exclusão em cascata, 404/403 por permissão), contas (senha,
login, ativação de uso único e expiração, troca de senha, tokens, membros por e-mail,
último admin) e MCP (redirect, PKCE, ferramentas no papel da conta, 404 de não membro,
apagar card, encerrar aplicativo). Os testes se recusam a rodar fora do `kanban_test`.

Em 02/10/2026 houve também um teste de ponta a ponta no Edge automatizado, com duas
contas em navegadores separados, num banco descartável (`kanban_e2e`): login com senha
errada e certa, convite do primo pelo painel Membros, ativação pelo link, o primo vendo só
o HYL, sem acesso a outro projeto (404) nem à edição do projeto (403), issue criada pelo
primo aparecendo ao vivo na tela do admin, histórico com o nome dele, login vindo de outro
site recusado, e nenhum erro no console.

**Regra:** não testar mudanças no banco de desenvolvimento com dados reais (`kanban`). Use
`kanban_test` ou um banco descartável.

---

## 12. Publicação (próximo passo)

Plano combinado: **API + Postgres no Railway**, **interface na Vercel**, com domínio
próprio para os dois ficarem no mesmo site (cookie de primeira parte):

- **kanban-web** → Vercel em `kanban.seudominio.com`: framework Vite, build
  `npm run build`, saída `dist`, variável `VITE_API_URL=https://api.kanban.seudominio.com`.
- **kanban-api** → Railway em `api.kanban.seudominio.com`: build `npm run build`, start
  `npm run start:prod` (aplica as migrações e sobe), com `DATABASE_URL` do Postgres do
  Railway, `NODE_ENV=production`, `COOKIE_SECURE=true`, `COOKIE_DOMAIN=.seudominio.com`,
  `WEB_ORIGINS` e `APP_URL` com o endereço da Vercel. Health check: `/api/health`.
- Antes: um repositório no GitHub para cada projeto (`git init` em `api/` e em `web/`).

---

## 13. Decisões e porquês

| Decisão | Por quê |
|---|---|
| NestJS + Prisma + Postgres | Mesma base do Ockto; multiusuário pede banco de verdade; Railway oferece Postgres gerenciado |
| Prisma 7 com adaptador `pg` e client CommonJS | Versão estável atual; o Nest compila para CommonJS |
| TypeScript 5.9 na API, 7 na interface | Decorators com metadados (Nest) ainda são mais seguros no 5.x |
| Sessão no banco + cookie `httpOnly` | Revogável (encerrar sessões, desativar conta); o token nunca fica acessível a script na página |
| Token pessoal para CLI | O Claude e scripts agem em nome de uma conta, e o histórico mostra quem foi |
| scrypt nativo em vez de bcrypt/argon2 | Sem módulo nativo para compilar; seguro com os parâmetros usados |
| Convite por link (sem e-mail) | Para poucas pessoas, mandar o link pelo WhatsApp basta; e-mail pode vir depois |
| 404 para não membros | Não revela a existência de projetos alheios |
| Front e back em projetos separados | Repositórios e deploys independentes (Vercel e Railway), cada um com suas dependências |
| Contrato copiado (`src/contract.d.ts`), oficial na API | Front e API falam a mesma língua sem pacote publicado; `sync:contract` mantém a cópia em dia |
| SSE em memória | Simples e suficiente com uma instância da API |
| Rota no hash | Links antigos e `kb open` continuam funcionando; o front é estático na Vercel |
| Porta 5180 no front | Não disputar a 5173 com outros projetos Vite |

---

## 14. Limites conhecidos

- **Uma instância da API**: o SSE e o contador de revisão vivem em memória. Para escalar,
  trocar por Redis pub/sub.
- Duas edições simultâneas do mesmo campo: vale a última.
- Sem envio de e-mail (convites e redefinição de senha por link).
- Sem notificações, campos personalizados ou busca por JQL. Markdown é um
  subconjunto (sem tabelas nem imagens). Anexos aceitam JPEG, PNG, GIF, WebP e PDF.
- O tema é do projeto inteiro (só admins trocam), não de cada pessoa.
