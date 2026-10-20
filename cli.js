#!/usr/bin/env node
'use strict';
/**
 * CLI do quadro. Fala com a API — ela precisa estar rodando. Sem dependências.
 *
 *   npm run kb -- list
 *   npm run kb -- add "Corrigir login" --type bug --priority high
 *   npm run kb -- move PROJ-3 "Em progresso"
 *
 * Variáveis:
 *   KANBAN_TOKEN    token pessoal (crie em Conta › Tokens de API) — obrigatório
 *   KANBAN_URL      endereço da API (padrão http://127.0.0.1:3737)
 *   KANBAN_WEB_URL  endereço da interface, para o `open` (padrão http://localhost:5180)
 *   KANBAN_PROJECT  projeto padrão quando houver mais de um
 */
const BASE = (process.env.KANBAN_URL || 'http://127.0.0.1:3737').replace(/\/+$/, '');
const WEB = (process.env.KANBAN_WEB_URL || 'http://localhost:5180').replace(/\/+$/, '');
const TOKEN = (process.env.KANBAN_TOKEN || '').trim();
const TTY = process.stdout.isTTY;
const c = (code, s) => (TTY ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = (s) => c(1, s);
const dim = (s) => c(2, s);

const TYPE = { epic: 'Épico', story: 'História', task: 'Tarefa', bug: 'Bug', subtask: 'Subtarefa' };
const PRIORITY = { highest: 'Mais alta', high: 'Alta', medium: 'Média', low: 'Baixa', lowest: 'Mais baixa' };

class CliError extends Error {}

// Sem process.exit(): no Windows, sair com o fetch ainda fechando derruba o Node (assert do libuv).
function fail(msg) {
  throw new CliError(msg);
}

function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > -1) opt[a.slice(2, eq)] = a.slice(eq + 1);
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) opt[a.slice(2)] = argv[(i += 1)];
      else opt[a.slice(2)] = true;
    } else {
      pos.push(a);
    }
  }
  return { pos, opt };
}

async function api(method, path, body) {
  if (!TOKEN) fail('defina KANBAN_TOKEN — crie um token em Conta › Tokens de API');
  const headers = { Authorization: `Bearer ${TOKEN}` };
  if (body) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    fail(`não consegui falar com ${BASE}. A API está rodando? (npm run dev)`);
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) fail('token inválido ou revogado — crie outro em Conta › Tokens de API');
  if (!res.ok) fail(data.error || `HTTP ${res.status}`);
  return data;
}

const fold = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

async function state() {
  const s = await api('GET', '/api/state');
  s.col = new Map();
  for (const p of s.projects) for (const col of p.columns) s.col.set(col.id, col);
  s.user = new Map(s.users.map((u) => [u.id, u]));
  return s;
}

const nameOf = (s, userId) => (userId ? (s.user.get(userId) || { name: '?' }).name : null);

function pickProject(s, ref) {
  const want = ref || process.env.KANBAN_PROJECT;
  if (want) {
    const p = s.projects.find((x) => x.key === String(want).toUpperCase() || x.id === want);
    if (!p) fail(`projeto "${want}" não existe. Projetos: ${s.projects.map((x) => x.key).join(', ')}`);
    return p;
  }
  if (s.projects.length === 1) return s.projects[0];
  if (!s.projects.length) fail('você ainda não participa de nenhum projeto');
  fail(`há ${s.projects.length} projetos — informe --project (${s.projects.map((x) => x.key).join(', ')}) ou defina KANBAN_PROJECT`);
  return null;
}

/** Issue por chave (PROJ-3) ou id, a partir do estado já carregado. */
function findIssue(s, ref) {
  const up = String(ref).trim().toUpperCase();
  return s.issues.find((i) => i.id === ref || i.key === up) || null;
}

/** Pessoa por nome, e-mail, "me" ou "none" → id (ou null para "none"). */
function resolveUser(s, who) {
  const q = String(who).trim();
  if (q === 'me') return s.me.id;
  if (q === 'none') return null;
  const hits = s.users.filter((u) => fold(u.name) === fold(q) || (u.email && u.email.toLowerCase() === q.toLowerCase()));
  if (hits.length === 1) return hits[0].id;
  if (hits.length > 1) fail(`"${q}" serve para mais de uma pessoa — use o e-mail`);
  fail(`pessoa "${q}" não encontrada. Pessoas: ${s.users.map((u) => u.name).join(', ')}`);
  return null;
}

function slug(s) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '');
}

function pad(s, n) {
  const str = String(s);
  return str.length >= n ? str.slice(0, n) : str + ' '.repeat(n - str.length);
}

const commands = {
  async help() {
    console.log(`
${bold('kb')} — CLI do quadro Kanban  ${dim(`(${BASE})`)}

  ${bold('projects')}                          lista os projetos
  ${bold('list')} [--project K] [--status nome] [--mine] [--assignee nome|e-mail|me|none] [--type bug] [--all]
                                    lista issues (sem --all, esconde as concluídas)
  ${bold('show')} CHAVE                        detalhes, subtarefas e comentários
  ${bold('add')} "título" [opções]             cria issue
       --project K  --type story|task|bug|epic|subtask  --priority highest|high|medium|low|lowest
       --assignee nome|e-mail|me|none  --labels a,b  --points 3  --desc "texto"  --status "coluna"
       --epic CHAVE  --parent CHAVE  --sprint active|backlog  --due AAAA-MM-DD
  ${bold('move')} CHAVE "coluna"               muda o status (aceita começo do nome: "prog")
  ${bold('done')} CHAVE                        move para a primeira coluna de concluído
  ${bold('assign')} CHAVE nome|e-mail|me|none  troca o responsável
  ${bold('comment')} CHAVE "texto"             adiciona comentário
  ${bold('edit')} CHAVE --campo valor          altera campos (mesmas opções do add, mais --title)
  ${bold('branch')} CHAVE                      imprime o nome de branch sugerido
  ${bold('open')} CHAVE                        imprime o link da issue na interface

  Autenticação: defina KANBAN_TOKEN (crie em Conta › Tokens de API).
  Outras variáveis: KANBAN_URL, KANBAN_WEB_URL, KANBAN_PROJECT.

  Exemplo:  git checkout -b $(npm run -s kb -- branch PROJ-3)
`);
  },

  async projects() {
    const s = await state();
    if (!s.projects.length) {
      console.log(dim('nenhum projeto.'));
      return;
    }
    for (const p of s.projects) {
      const n = s.issues.filter((i) => i.projectId === p.id).length;
      console.log(`${bold(pad(p.key, 8))} ${pad(p.name, 32)} ${dim(`${n} issues · ${p.myRole}`)}`);
    }
  },

  async list({ opt }) {
    const s = await state();
    const p = pickProject(s, opt.project);
    let list = s.issues.filter((i) => i.projectId === p.id && i.type !== 'epic');
    if (!opt.all) list = list.filter((i) => (s.col.get(i.status) || {}).category !== 'done');
    if (opt.status) {
      const q = fold(opt.status);
      list = list.filter((i) => fold((s.col.get(i.status) || { name: '' }).name).startsWith(q));
    }
    if (opt.mine) list = list.filter((i) => i.assigneeId === s.me.id);
    if (opt.assignee) {
      const who = resolveUser(s, opt.assignee);
      list = list.filter((i) => i.assigneeId === who);
    }
    if (opt.type) list = list.filter((i) => i.type === opt.type);
    const order = new Map(p.columns.map((col, n) => [col.id, n]));
    list.sort((a, b) => (order.get(a.status) ?? 0) - (order.get(b.status) ?? 0) || a.rank - b.rank);
    if (!list.length) {
      console.log(dim('nenhuma issue.'));
      return;
    }
    const width = Math.max(30, (process.stdout.columns || 110) - 64);
    for (const i of list) {
      console.log([
        bold(pad(i.key, 10)),
        pad((s.col.get(i.status) || { name: '?' }).name, 14),
        pad(TYPE[i.type] || i.type, 10),
        pad(PRIORITY[i.priority] || i.priority, 10),
        pad(nameOf(s, i.assigneeId) || '—', 12),
        i.title.length > width ? `${i.title.slice(0, width - 1)}…` : i.title,
      ].join(' '));
    }
  },

  async show({ pos }) {
    if (!pos[0]) fail('uso: show CHAVE');
    const d = await api('GET', `/api/issues/${encodeURIComponent(pos[0])}`);
    const s = await state();
    const i = d.issue;
    const col = s.col.get(i.status);
    const meta = [
      TYPE[i.type] || i.type,
      col ? col.name : '?',
      PRIORITY[i.priority] || i.priority,
      nameOf(s, i.assigneeId) || 'não atribuído',
      i.points !== null ? `${i.points} pts` : null,
      i.labels.length ? i.labels.join(', ') : null,
    ].filter(Boolean);
    console.log(`\n${bold(`${i.key}  ${i.title}`)}`);
    console.log(dim(meta.join(' · ')));
    if (i.description) console.log(`\n${i.description}`);
    const subs = s.issues.filter((x) => x.parentId === i.id);
    if (subs.length) {
      console.log(`\n${bold('Subtarefas')}`);
      for (const x of subs) console.log(`  ${(s.col.get(x.status) || {}).category === 'done' ? '✔' : '○'} ${x.key} ${x.title}`);
    }
    if (d.comments.length) {
      console.log(`\n${bold('Comentários')}`);
      for (const cm of d.comments) {
        console.log(`  ${bold(cm.authorName)} ${dim(new Date(cm.createdAt).toLocaleString('pt-BR'))}\n    ${cm.body.replace(/\n/g, '\n    ')}`);
      }
    }
    console.log('');
  },

  async add({ pos, opt }) {
    const title = pos.join(' ').trim();
    if (!title) fail('uso: add "título" [opções]');
    const s = await state();
    const body = { title, ...issueFields(s, opt) };
    if (opt.parent) {
      const parent = findIssue(s, opt.parent);
      if (!parent) fail(`issue pai "${opt.parent}" não encontrada`);
      body.project = parent.projectId;
      if (!opt.type) body.type = 'subtask';
    } else {
      body.project = pickProject(s, opt.project).id;
    }
    const created = await api('POST', '/api/issues', body);
    console.log(`✔ ${bold(created.key)} criada — ${created.title}`);
  },

  async edit({ pos, opt }) {
    if (!pos[0]) fail('uso: edit CHAVE --campo valor');
    const s = await state();
    const body = issueFields(s, opt);
    if (typeof opt.title === 'string') body.title = opt.title;
    if (!Object.keys(body).length) fail('nada para alterar — use --title, --priority, --assignee etc.');
    const r = await api('PATCH', `/api/issues/${encodeURIComponent(pos[0])}`, body);
    console.log(`✔ ${bold(r.key)} atualizada`);
  },

  async move({ pos }) {
    if (!pos[0] || !pos[1]) fail('uso: move CHAVE "coluna"');
    const r = await api('PATCH', `/api/issues/${encodeURIComponent(pos[0])}`, { status: pos.slice(1).join(' ') });
    const s = await state();
    console.log(`✔ ${bold(r.key)} → ${(s.col.get(r.status) || { name: '?' }).name}`);
  },

  async done({ pos }) {
    if (!pos[0]) fail('uso: done CHAVE');
    const d = await api('GET', `/api/issues/${encodeURIComponent(pos[0])}`);
    const s = await state();
    const p = s.projects.find((x) => x.id === d.issue.projectId);
    if (!p) fail(`projeto da issue ${d.issue.key} não encontrado`);
    const col = p.columns.find((x) => x.category === 'done');
    if (!col) fail(`o projeto ${p.key} não tem coluna de concluído`);
    await api('PATCH', `/api/issues/${d.issue.id}`, { status: col.id });
    console.log(`✔ ${bold(d.issue.key)} → ${col.name}`);
  },

  async assign({ pos }) {
    if (!pos[0] || !pos[1]) fail('uso: assign CHAVE nome|e-mail|me|none');
    const r = await api('PATCH', `/api/issues/${encodeURIComponent(pos[0])}`, { assignee: assigneeValue(pos.slice(1).join(' ')) });
    const s = await state();
    console.log(`✔ ${bold(r.key)} → ${nameOf(s, r.assigneeId) || 'não atribuído'}`);
  },

  async comment({ pos }) {
    if (!pos[0] || !pos[1]) fail('uso: comment CHAVE "texto"');
    await api('POST', `/api/issues/${encodeURIComponent(pos[0])}/comments`, { body: pos.slice(1).join(' ') });
    console.log(`✔ comentário adicionado em ${bold(pos[0].toUpperCase())}`);
  },

  async branch({ pos }) {
    if (!pos[0]) fail('uso: branch CHAVE');
    const { issue } = await api('GET', `/api/issues/${encodeURIComponent(pos[0])}`);
    process.stdout.write(`${issue.type === 'bug' ? 'fix' : 'feature'}/${issue.key}-${slug(issue.title)}\n`);
  },

  async open({ pos }) {
    if (!pos[0]) fail('uso: open CHAVE');
    const { issue } = await api('GET', `/api/issues/${encodeURIComponent(pos[0])}`);
    const key = issue.key.split('-')[0];
    console.log(`${WEB}/#/${key}/board/${issue.key}`);
  },
};

/** "me" → "@me", "none" → null; nome ou e-mail vão como estão (o servidor procura entre os membros). */
function assigneeValue(who) {
  const q = String(who).trim();
  if (q === 'me') return '@me';
  if (q === 'none') return null;
  return q;
}

/** Épico/pai aceitam chave (PROJ-3): vira id pelo estado; se não achar, vai como veio. */
function issueRef(s, ref) {
  if (ref === 'none') return null;
  const issue = findIssue(s, ref);
  return issue ? issue.id : String(ref);
}

function issueFields(s, opt) {
  const b = {};
  if (opt.type) b.type = opt.type;
  if (opt.priority) b.priority = opt.priority;
  if (opt.assignee) b.assignee = assigneeValue(opt.assignee);
  if (opt.labels) b.labels = String(opt.labels).split(',');
  if (opt.points !== undefined) b.points = opt.points === 'none' ? null : Number(String(opt.points).replace(',', '.'));
  if (opt.desc) b.description = String(opt.desc).replace(/\\n/g, '\n');
  if (opt.status) b.status = opt.status;
  if (opt.epic) b.epicId = issueRef(s, opt.epic);
  if (opt.parent) b.parentId = issueRef(s, opt.parent);
  if (opt.sprint) b.sprintId = opt.sprint === 'none' ? null : opt.sprint;
  if (opt.due) b.dueDate = opt.due === 'none' ? null : opt.due;
  return b;
}

(async () => {
  const [cmd = 'help', ...rest] = process.argv.slice(2);
  const fn = Object.prototype.hasOwnProperty.call(commands, cmd) ? commands[cmd] : null;
  if (!fn) fail(`comando desconhecido: ${cmd}. Veja: npm run kb -- help`);
  await fn(parseArgs(rest));
})().catch((err) => {
  console.error(`✖ ${err instanceof CliError ? err.message : (err && err.message) || String(err)}`);
  process.exitCode = 1;
});
