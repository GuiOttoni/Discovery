#!/usr/bin/env node
// Discovery CLI — sem dependências npm. Node >= 20.
//   init [--out ws] [--root pasta] [--name Empresa] [--mode somente-metadados|codigo-permitido]
//   inventory <pasta> [--out ws] [--depth 4] [--no-authors]
//   secrets-precheck <repo> [--out ws] [--base dir] [--fail]
//   facts <repo> [--out ws] [--base dir] [--snippets|--no-snippets]
//   graph [--out ws]            catalog [--out ws]        er <schema.json> [--out arquivo.mmd]
//   verify-evidence <docs> [--root base] [--strict] [--out ws]
//   context-pack [--out ws] [--budget tokens]
//   refresh <pasta> [--out ws] [--write]
//   viewer [--out ws] [--file index.html]   gera a página HTML única para leitura humana
// Seguro por padrão: nunca escreve nos repositórios, nunca imprime segredos, não segue symlinks.
import {
  readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, realpathSync, statSync, mkdtempSync, rmSync,
} from 'node:fs';
import { join, resolve, relative, dirname, basename, isAbsolute, sep, posix } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ───────────────────────── utilidades ─────────────────────────
const SKIP_DIRS = new Set(['node_modules', '.git', 'bin', 'obj', 'dist', 'build', 'out', 'target', 'vendor', '.venv', 'venv', '__pycache__', '.next', '.nuxt', 'coverage', '.idea', '.vs', '.gradle', '.terraform', '.discovery']);
const LOCKFILES = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|go\.sum|packages\.lock\.json|composer\.lock|Cargo\.lock|poetry\.lock)$|\.min\.(js|css)$|\.lock$/;
const MAX_TEXT = 512 * 1024;
const px = (p) => p.split(sep).join('/');
const sha1 = (b) => createHash('sha1').update(b).digest('hex');
const norm = (s) => String(s).replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const isInside = (parent, child) => { const r = relative(resolve(parent), resolve(child)); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };
const lerJson = (f) => JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, ''));
const ensureDir = (d) => { mkdirSync(d, { recursive: true }); return d; };
const writeOut = (f, conteudo) => { ensureDir(dirname(f)); writeFileSync(f, typeof conteudo === 'string' ? conteudo : JSON.stringify(conteudo, null, 2) + '\n'); return f; };
const log = (o) => console.log(JSON.stringify(o, null, 2));

function* walk(root, stats = {}, maxFiles = 20000) {
  const rootReal = realpathSync(root);
  let n = 0; const stack = [root];
  while (stack.length) {
    const d = stack.pop();
    let ents; try { ents = readdirSync(d, { withFileTypes: true }); } catch { continue; }
    ents.sort((a, b) => (a.name < b.name ? 1 : -1)); // pop inverte: sai em ordem alfabética
    for (const e of ents) {
      const p = join(d, e.name);
      if (e.isSymbolicLink()) { stats.symlinksSkipped = (stats.symlinksSkipped || 0) + 1; continue; }
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        let real; try { real = realpathSync(p); } catch { continue; }
        if (!isInside(rootReal, real)) { stats.symlinksSkipped = (stats.symlinksSkipped || 0) + 1; continue; } // junction/reparse point
        stack.push(p);
      } else if (e.isFile()) {
        if (++n > maxFiles) { stats.truncated = true; return; }
        yield p;
      }
    }
  }
}

function lerTexto(p) {
  let st; try { st = statSync(p); } catch { return null; }
  if (!st.isFile() || st.size > MAX_TEXT) return null;
  const b = readFileSync(p);
  if (b.subarray(0, 4000).includes(0)) return null;
  return b.toString('utf8').replace(/^﻿/, '');
}

const git = (repo, args) => {
  try {
    return execFileSync('git', ['-c', 'core.fsmonitor=false', '-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000 }).trim();
  } catch { return null; }
};

function findRepos(root, maxDepth = 4) {
  const out = [];
  const rec = (d, depth) => {
    if (existsSync(join(d, '.git'))) { out.push(d); return; }
    if (depth >= maxDepth) return;
    let ents; try { ents = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (e.isSymbolicLink() || !e.isDirectory() || SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      const p = join(d, e.name);
      try { if (!isInside(realpathSync(root), realpathSync(p))) continue; } catch { continue; }
      rec(p, depth + 1);
    }
  };
  rec(root, 0);
  return out;
}

export const citationBase = (root) => (existsSync(join(root, '.git')) ? dirname(resolve(root)) : resolve(root));

function assertOutsideRepos(out, root) {
  const r = resolve(root); let d = resolve(out);
  for (;;) {
    if (existsSync(join(d, '.git')) && isInside(r, d)) throw new Error(`a saída (${out}) está dentro do repositório ${basename(d)}; use --out fora dos repositórios escaneados`);
    const p = dirname(d); if (p === d) break; d = p;
  }
}

const sanitizeRemote = (u) => u.replace(/\/\/[^/@\s]+@/, '//');

// ───────────────────────── segredos ─────────────────────────
const PLACEHOLDER = /^(?:changeme|change-me|xxx+|\*+|<.*>|\$.*|\{\{.*\}\}|your[-_].*|example.*|placeholder|password|passw0rd|secret|todo|null|none|undefined|true|false|https?:\/\/[^@]*)$/i;
const placeholder = (v) => PLACEHOLDER.test(v) || /^(admin|root|postgres|guest|test|dev|local|localhost)$/i.test(v) || /process\.env|Environment\.|os\.getenv|getenv\(|\$\{|%\(|config\.|settings\./i.test(v);
const PADROES = [
  ['aws-access-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['private-key', /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/g],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g],
  ['stripe-key', /\b[sr]k_live_[0-9A-Za-z]{16,}\b/g],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ['jwt', /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g],
  ['azure-storage-key', /AccountKey=[A-Za-z0-9+/=]{40,}/g],
  ['url-credentials', /:\/\/[^\s:/@"'<>]+:([^\s@/"'<>]{3,})@/g],
  ['connstring-password', /\b(?:Password|Pwd)\s*=\s*([^;"'\s]{3,})/gi],
  ['generic-secret', /\b(?:password|passwd|pwd|secret|api[_-]?key|apikey|token|access[_-]?key|client[_-]?secret|private[_-]?key)\w*["']?\s*[:=]\s*["']([^"'\s]{8,})["']/gi],
  ['url-default-credentials', /:\/\/[^\s@"']*:\$\{[A-Za-z0-9_]+:?-([^}\s]{4,})\}@/g],
  ['default-secret', /(?:PASSWORD|PASSWD|SECRET|TOKEN|API_?KEY)\w*["']?\s*[:=]\s*["']?\$\{[A-Za-z0-9_]+:?-([^}\s]{4,})\}/gi],
  ['generic-secret-env', /^\s*(?:-\s*)?[A-Za-z0-9_]*(?:PASSWORD|SECRET|TOKEN|API_?KEY)[A-Za-z0-9_]*\s*[:=]\s*([^\s"'$<{#][^\s"']{7,})/gim],
];
export function findSecrets(line) {
  const hits = [];
  for (const [type, re] of PADROES) {
    re.lastIndex = 0; let m;
    while ((m = re.exec(line))) {
      const val = m[1] ?? m[0];
      if (m[0].length === 0) { re.lastIndex++; continue; }
      if (placeholder(val)) continue;
      const start = m[1] != null ? m.index + m[0].lastIndexOf(m[1]) : m.index;
      hits.push({ type, start, end: start + val.length });
    }
  }
  return hits;
}
export function redact(line) {
  const hits = findSecrets(line).sort((a, b) => a.start - b.start);
  let out = '', pos = 0;
  for (const h of hits) { if (h.start < pos) { pos = Math.max(pos, h.end); continue; } out += line.slice(pos, h.start) + '[REDACTED]'; pos = h.end; }
  return out + line.slice(pos);
}
const SENSITIVE_FILE = /(^|\/)(\.env(\.(?!example|sample|template)[\w.-]+)?|id_rsa[\w.-]*|[^/]+\.(pem|pfx|p12|jks|keystore)|[^/]+\.key)$/i;

function gitleaksDisponivel() {
  if (process.env.DISCOVERY_NO_GITLEAKS) return false;
  return spawnSync('gitleaks', ['version'], { stdio: 'ignore' }).status === 0;
}

export function secretsPrecheck(repo, { noGitleaks = false } = {}) {
  const findings = []; const seen = new Set(); const stats = {};
  const push = (file, line, type) => { const k = `${file}:${line}:${type}`; if (!seen.has(k)) { seen.add(k); findings.push({ file, line, type }); } };
  let tool = 'builtin';
  if (!noGitleaks && gitleaksDisponivel()) {
    const tmp = mkdtempSync(join(tmpdir(), 'disc-gl-')); const rep = join(tmp, 'r.json');
    // NÃO VERIFICADO neste ambiente (gitleaks ausente na máquina de desenvolvimento): flags da v8.
    const r = spawnSync('gitleaks', ['detect', '--source', repo, '--no-git', '--report-format', 'json', '--report-path', rep, '--redact', '--exit-code', '0'], { stdio: 'ignore' });
    if (r.status === 0 && existsSync(rep)) {
      try { for (const f of JSON.parse(readFileSync(rep, 'utf8') || '[]')) push(px(relative(repo, f.File)), f.StartLine, `gitleaks:${f.RuleID}`); tool = 'gitleaks+builtin'; } catch { /* usa só o embutido */ }
    }
    rmSync(tmp, { recursive: true, force: true });
  }
  for (const p of walk(repo, stats)) {
    const rel = px(relative(repo, p));
    if (SENSITIVE_FILE.test(rel)) { push(rel, 0, 'sensitive-file'); continue; }
    const t = lerTexto(p); if (t == null || LOCKFILES.test(rel)) continue;
    t.split(/\r?\n/).forEach((l, i) => { for (const h of findSecrets(l)) push(rel, i + 1, h.type); });
  }
  findings.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
  return { tool, findings, symlinksSkipped: stats.symlinksSkipped || 0 };
}

// ───────────────────────── inventário ─────────────────────────
const LANG = { js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript', ts: 'TypeScript', tsx: 'TypeScript', cs: 'C#', java: 'Java', kt: 'Kotlin', go: 'Go', py: 'Python', rb: 'Ruby', php: 'PHP', rs: 'Rust', scala: 'Scala', sql: 'SQL', tf: 'HCL', sh: 'Shell', swift: 'Swift', c: 'C', cpp: 'C++', vue: 'Vue', svelte: 'Svelte' };
const MANIFEST = /(^|\/)(package\.json|[^/]+\.csproj|[^/]+\.sln|[^/]+\.slnx|pom\.xml|build\.gradle(\.kts)?|go\.mod|requirements\.txt|pyproject\.toml|Cargo\.toml|composer\.json|Gemfile)$/;
const APISPEC = /(^|\/)[^/]*(openapi|swagger|asyncapi)[^/]*\.(ya?ml|json)$/i;
const CTXFILES = /(^|\/)(README(\.[a-z]+)?|CODEOWNERS|catalog-info\.ya?ml|CONTRIBUTING\.md|GLOSSARY\.md|glossar[^/]*|docker-compose[^/]*\.ya?ml|compose[^/]*\.ya?ml|(docs?\/)?(adr|adrs|decisions|runbooks?)\/[^/]+\.md)$/i;

export function inventory(root, { depth = 4, authors = true } = {}) {
  const rootAbs = resolve(root); const base = citationBase(rootAbs);
  const repos = findRepos(rootAbs, depth).map((rp) => {
    const stats = {}; const langs = {}; const r = { manifests: [], infra: { dockerfiles: [], compose: [], k8s: [], terraform: [], ci: [] }, apiSpecs: [], contextFiles: [] };
    let files = 0;
    for (const p of walk(rp, stats)) {
      files++; const rel = px(relative(rp, p)); const ext = rel.split('.').pop().toLowerCase();
      if (LANG[ext]) langs[LANG[ext]] = (langs[LANG[ext]] || 0) + 1;
      if (MANIFEST.test(rel)) r.manifests.push(rel);
      if (/(^|\/)Dockerfile[^/]*$|\.dockerfile$/i.test(rel)) r.infra.dockerfiles.push(rel);
      else if (/(^|\/)(docker-)?compose[^/]*\.ya?ml$/i.test(rel)) r.infra.compose.push(rel);
      else if (/\.tf$/.test(rel)) r.infra.terraform.push(rel);
      else if (/^\.github\/workflows\/|(^|\/)(\.gitlab-ci\.yml|Jenkinsfile|azure-pipelines\.yml|\.circleci\/config\.yml)$/.test(rel)) r.infra.ci.push(rel);
      else if (/\.ya?ml$/.test(rel) && /(k8s|kube|manifests?|helm|deploy|charts?)\//i.test(rel + '/')) {
        const t = lerTexto(p); if (t && /^apiVersion:/m.test(t) && /^kind:/m.test(t)) r.infra.k8s.push(rel);
      } else if (/(^|\/)(Chart|kustomization)\.ya?ml$/.test(rel)) r.infra.k8s.push(rel);
      if (APISPEC.test(rel)) r.apiSpecs.push(rel);
      if (CTXFILES.test(rel)) r.contextFiles.push(rel);
    }
    const name = px(relative(base, rp)) || basename(rp);
    const owners = [];
    for (const f of ['CODEOWNERS', '.github/CODEOWNERS', 'docs/CODEOWNERS']) {
      const t = existsSync(join(rp, f)) ? lerTexto(join(rp, f)) : null; if (t == null) continue;
      t.split(/\r?\n/).forEach((l, i) => { const s = l.trim(); if (!s || s.startsWith('#')) return; const [pattern, ...o] = s.split(/\s+/); owners.push({ file: `${name}/${f}`, line: i + 1, pattern, owners: o }); });
      break;
    }
    const remotes = (git(rp, ['remote', '-v']) || '').split('\n').filter(Boolean).map((l) => { const [n, u] = l.split(/\s+/); return { name: n, url: sanitizeRemote(u || '') }; }).filter((x, i, a) => a.findIndex((y) => y.name === x.name && y.url === x.url) === i);
    let topAuthors = [];
    if (authors) {
      const cnt = {}; for (const a of (git(rp, ['log', '--since=1 year ago', '--format=%an', '-n', '2000']) || '').split('\n').filter(Boolean)) cnt[a] = (cnt[a] || 0) + 1;
      topAuthors = Object.entries(cnt).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, c]) => ({ name: n, commits: c }));
    }
    return { name, head: git(rp, ['rev-parse', 'HEAD']), branch: git(rp, ['rev-parse', '--abbrev-ref', 'HEAD']), lastCommit: git(rp, ['log', '-1', '--format=%cI']), remotes, languages: langs, fileCount: files, ...r, owners, topAuthors, symlinksSkipped: stats.symlinksSkipped || 0, truncated: !!stats.truncated, _path: rp };
  });
  return { schema: 'discovery.inventory/1', generatedAt: new Date().toISOString(), rootName: basename(rootAbs), base, repos };
}

// ───────────────────────── extrator de fatos ─────────────────────────
const NOISE_HOST = /(^|\.)(w3\.org|schemas?\.[a-z]+\.[a-z]+|json-schema\.org|xmlsoap\.org|microsoft\.com|nuget\.org|github\.com|githubusercontent\.com|npmjs\.org|apache\.org|example\.(com|org)|aka\.ms|creativecommons\.org|mozilla\.org|docs\.[a-z]+\.[a-z]+|opensource\.org|gnu\.org|yaml\.org|json\.org|nodejs\.org|visualstudio\.com|schemastore\.org|nextjs\.org|reactjs\.org|npmjs\.com)$/i;
const DB_SCHEME = { postgres: 'postgres', postgresql: 'postgres', mysql: 'mysql', mongodb: 'mongodb', 'mongodb+srv': 'mongodb', redis: 'redis', rediss: 'redis', amqp: 'rabbitmq', amqps: 'rabbitmq', sqlserver: 'sqlserver', kafka: 'kafka', nats: 'nats' };
const URL_RE = /\b([a-z][a-z0-9+.-]{1,15}):\/\/(?:[^\s/@"'`<>]*@)?([A-Za-z0-9_.-]+)(?::(\d{2,5}))?(\/[^\s"'`<>)]*)?/g;
const CONFIG_EXT = /\.(json|ya?ml|properties|toml|ini|config|env)$|(^|\/)\.env\.[\w.-]+$/i;
const CODE_EXT = /\.(js|mjs|cjs|ts|tsx|jsx|cs|java|kt|go|py|rb|php|rs|scala|json|ya?ml|xml|csproj|props|config|properties|toml|ini|tf|sh|gradle)$/i;
const CLIENTS = [
  [/^(pg|pg-promise|postgres|Npgsql(\..*)?|psycopg2?(-binary)?|asyncpg|github\.com\/lib\/pq|github\.com\/jackc\/pgx.*)$/i, 'database', 'postgres'],
  [/^(mysql2?|MySqlConnector|MySql\.Data|Pomelo\..*|mysql-connector.*|PyMySQL|github\.com\/go-sql-driver\/mysql)$/i, 'database', 'mysql'],
  [/^(mongoose|mongodb|MongoDB\.Driver|pymongo|motor|go\.mongodb\.org\/mongo-driver.*)$/i, 'database', 'mongodb'],
  [/^(mssql|tedious|Microsoft\.Data\.SqlClient|System\.Data\.SqlClient|pyodbc)$/i, 'database', 'sqlserver'],
  [/^(redis|ioredis|StackExchange\.Redis|github\.com\/redis\/go-redis.*|go-redis.*)$/i, 'cache', 'redis'],
  [/^Microsoft\.EntityFrameworkCore(\.\w+)*$|^(typeorm|sequelize|prisma|@prisma\/client|sqlalchemy|Dapper)$/i, 'database', 'orm'],
  [/^(amqplib|RabbitMQ\.Client|pika|MassTransit(\.RabbitMQ)?|github\.com\/rabbitmq\/.*|Rebus.*)$/i, 'broker', 'rabbitmq'],
  [/^(kafkajs|Confluent\.Kafka|confluent-kafka|kafka-python|github\.com\/segmentio\/kafka-go)$/i, 'broker', 'kafka'],
  [/^(@azure\/service-bus|Azure\.Messaging\.ServiceBus)$/i, 'broker', 'servicebus'],
];
const MSG_FN = /\b(QueueDeclare|queue_declare|assertQueue|checkQueue|ExchangeDeclare|exchange_declare|assertExchange|BasicConsume|basic_consume|ReceiveEndpoint|CreateProcessor|CreateReceiver|BasicPublish|basic_publish|sendToQueue|CreateSender|ProduceAsync|Produce|subscribe|Subscribe|consume|publish)\s*\(([^)]*)/g;
const MSG_ROLE = (fn) => (/Declare|assert|check/i.test(fn) ? 'declare' : /onsume|ReceiveEndpoint|Processor|Receiver|ubscribe/.test(fn) ? 'consume' : 'publish');
const MSG_GENERIC = new Set(['subscribe', 'Subscribe', 'consume', 'publish']);
const ROUTES = [
  [/\b(?:app|router|server|api|fastify|route)\.(get|post|put|delete|patch|all)\(\s*["'`](\/[^"'`]*)["'`]/i, (m) => [m[1], m[2]]],
  [/\[Http(Get|Post|Put|Delete|Patch)(?:\(\s*"([^"]*)"\s*\))?\]/, (m) => [m[1], m[2] || '']],
  [/\.Map(Get|Post|Put|Delete|Patch)\(\s*"([^"]*)"/, (m) => [m[1], m[2]]],
  [/@\w+\.(get|post|put|delete|patch)\(\s*["'](\/[^"']*)["']/i, (m) => [m[1], m[2]]],
  [/@\w+\.route\(\s*["'](\/[^"']*)["']/, (m) => ['ANY', m[1]]],
  [/@(Get|Post|Put|Delete|Patch|Request)Mapping\(\s*(?:value\s*=\s*)?"([^"]*)"/, (m) => [m[1], m[2]]],
  [/\bHandleFunc\(\s*"([^"]+)"/, (m) => ['ANY', m[1]]],
  [/\[Route\(\s*"([^"]*)"\s*\)\]/, (m) => ['PREFIX', m[1]]],
];
const INFRA_IMG = [[/postgres|pgvector|timescale|mysql|mariadb|mssql|sqlserver|mongo|oracle|cockroach/i, 'database'], [/redis|memcached|valkey/i, 'cache'], [/rabbitmq|kafka|nats|activemq|redpanda|servicebus/i, 'broker'], [/minio|localstack|elasticsearch|opensearch|clickhouse/i, 'store']];
export const infraTipo = (img) => INFRA_IMG.find(([re]) => re.test(img || ''))?.[1] || null;

function hostInfo(scheme, host, port, path) {
  if (!host || /[{}$<>]/.test(host) || NOISE_HOST.test(host)) return null;
  const db = DB_SCHEME[scheme.toLowerCase()];
  return { scheme: scheme.toLowerCase(), host: host.toLowerCase(), port: port ? +port : null, db: db || null, path: path ? path.split('?')[0].slice(0, 80) : null };
}

function connFromLine(line) {
  const out = [];
  const ado = /\b(?:Host|Server|Data Source|Address)\s*=\s*([^;"']+)/i.exec(line);
  const dbm = /\b(?:Database|Initial Catalog)\s*=\s*([^;"']+)/i.exec(line);
  if (ado && (dbm || /Password|Pwd|User/i.test(line)) && !/:\/\//.test(ado[1])) {
    const hostRaw = ado[1].trim().replace(/^tcp:/i, '');
    const [host, port] = hostRaw.split(/[,:]/);
    const kind = /\bHost\s*=/i.test(line) ? 'postgres' : /Initial Catalog|Trusted_Connection|Encrypt=/i.test(line) ? 'sqlserver' : /\bUid\b|Port=3306/i.test(line) ? 'mysql' : 'sql';
    if (host && !/[{}$]/.test(host)) out.push({ db: kind, host: host.toLowerCase(), port: port ? +port : null, database: dbm ? dbm[1].trim() : null });
  }
  return out;
}

export function extractFacts(repoPath, repoName, { snippets = false, flagged = new Map() } = {}) {
  const stats = {}; const facts = []; let redactedLines = 0;
  const files = [...walk(repoPath, stats)].map((p) => ({ p, rel: px(relative(repoPath, p)) })).sort((a, b) => (a.rel < b.rel ? -1 : 1));
  for (const { p, rel } of files) {
    const isDocker = /(^|\/)Dockerfile[^/]*$|\.dockerfile$/i.test(rel);
    if (SENSITIVE_FILE.test(rel) || LOCKFILES.test(rel)) continue;
    const isOpenApi = APISPEC.test(rel);
    if (!isDocker && !CODE_EXT.test(rel) && !/(^|\/)(requirements\.txt|go\.mod|pom\.xml)$/.test(rel)) continue;
    const text = lerTexto(p); if (text == null) continue;
    const lines = text.split(/\r?\n/);
    const brokerFile = /amqp|rabbit|kafka|pika|servicebus|nats|sqs|pubsub|masstransit/i.test(text);
    const isYaml = /\.ya?ml$/i.test(rel); const isCfg = CONFIG_EXT.test(rel);
    const fl = flagged.get(rel);
    const snip = (i) => {
      if (!snippets) return undefined;
      const raw = lines[i]; const r = redact(raw);
      return (fl?.has(i + 1) && r === raw ? '[REDACTED]' : r).trim().slice(0, 160);
    };
    const add = (kind, i, props) => { facts.push({ kind, file: rel, line: i + 1, ...props, ...(snippets ? { snippet: snip(i) } : {}) }); };
    lines.forEach((l, i) => { if (findSecrets(l).length || fl?.has(i + 1)) redactedLines++; });
    const lineOf = (needle, from = 0) => { for (let i = from; i < lines.length; i++) if (lines[i].includes(needle)) return i; return -1; };

    // ── manifestos e dependências
    const base = basename(rel);
    if (base === 'package.json') {
      try {
        const j = JSON.parse(text);
        add('manifest', Math.max(0, lineOf('"name"')), { ecosystem: 'node', name: j.name || null, version: j.version || null, hasStart: !!j.scripts?.start, main: j.main || null });
        for (const [d, v] of Object.entries(j.dependencies || {})) add('dependency', Math.max(0, lineOf(`"${d}"`)), { ecosystem: 'node', name: d, version: String(v) });
      } catch { /* json inválido */ }
    } else if (/\.csproj$/.test(base)) {
      const sdk = /<Project\s+Sdk="([^"]+)"/.exec(text);
      const out = /<OutputType>([^<]+)</.exec(text);
      add('manifest', Math.max(0, lineOf('<Project')), { ecosystem: 'dotnet', name: (/<AssemblyName>([^<]+)</.exec(text) || [])[1] || base.replace(/\.csproj$/, ''), sdk: sdk ? sdk[1] : null, outputType: out ? out[1] : null });
      lines.forEach((l, i) => {
        let m;
        if ((m = /<PackageReference\s+Include="([^"]+)"(?:\s+Version="([^"]*)")?/.exec(l))) add('dependency', i, { ecosystem: 'dotnet', name: m[1], version: m[2] || null });
        if ((m = /<ProjectReference\s+Include="([^"]+)"/.exec(l))) add('project-ref', i, { target: posix.normalize(posix.join(posix.dirname(rel), m[1].replace(/\\/g, '/'))), targetName: basename(m[1].replace(/\\/g, '/')).replace(/\.csproj$/, '') });
      });
    } else if (base === 'pom.xml') {
      let inDep = false, first = true;
      lines.forEach((l, i) => {
        if (/<dependency>/.test(l)) inDep = true; if (/<\/dependency>/.test(l)) inDep = false;
        const m = /<artifactId>([^<]+)<\/artifactId>/.exec(l); if (!m) return;
        if (inDep) add('dependency', i, { ecosystem: 'maven', name: m[1] }); else if (first) { first = false; add('manifest', i, { ecosystem: 'maven', name: m[1] }); }
      });
    } else if (base === 'go.mod') {
      lines.forEach((l, i) => {
        let m; if ((m = /^module\s+(\S+)/.exec(l))) add('manifest', i, { ecosystem: 'go', name: m[1].split('/').pop() });
        else if ((m = /^\s*(?:require\s+)?([\w.~-]+\.[\w.~-]+\/[\w./~-]+)\s+v[\w.+-]+/.exec(l))) add('dependency', i, { ecosystem: 'go', name: m[1] });
      });
    } else if (base === 'requirements.txt') {
      lines.forEach((l, i) => { const m = /^([A-Za-z0-9_.-]+)\s*(?:[=<>~!]=?\s*([\w.*]+))?/.exec(l.trim()); if (m && !/^[#-]/.test(l.trim())) add('dependency', i, { ecosystem: 'python', name: m[1], version: m[2] || null }); });
      if (!facts.some((f) => f.kind === 'manifest' && f.file === rel)) add('manifest', 0, { ecosystem: 'python', name: null });
    } else if (base === 'pyproject.toml') {
      let inDeps = false;
      lines.forEach((l, i) => {
        let m; if ((m = /^name\s*=\s*"([^"]+)"/.exec(l))) add('manifest', i, { ecosystem: 'python', name: m[1] });
        if (/^dependencies\s*=\s*\[/.test(l) || /^\[tool\.poetry\.dependencies\]/.test(l)) { inDeps = true; }
        else if (inDeps && (/^\]/.test(l) || /^\[/.test(l))) inDeps = false;
        if (inDeps && (m = /^\s*"?([A-Za-z0-9_.-]+)"?\s*(?:[=<>~!]=?|=\s*")/.exec(l)) && !/^(python|name)$/i.test(m[1])) add('dependency', i, { ecosystem: 'python', name: m[1] });
      });
    }

    // ── Dockerfile
    if (isDocker) lines.forEach((l, i) => {
      let m;
      if ((m = /^\s*FROM\s+(?:--\S+\s+)?(\S+)/i.exec(l))) add('image', i, { image: m[1], role: 'base' });
      if ((m = /^\s*EXPOSE\s+(.+)/i.exec(l))) for (const pt of m[1].match(/\d+/g) || []) add('port', i, { port: +pt, source: 'Dockerfile EXPOSE' });
    });

    // ── docker-compose
    if (/(^|\/)(docker-)?compose[^/]*\.ya?ml$/i.test(rel)) {
      let inServices = false, svc = null, svcIndent = null, propIndent = null, sub = null; let cur = null;
      lines.forEach((l, i) => {
        if (!l.trim() || /^\s*#/.test(l)) return;
        const ind = l.match(/^ */)[0].length; const t = l.trim();
        if (ind === 0) { inServices = /^services:\s*$/.test(t); svc = null; return; }
        if (!inServices) return;
        if (svcIndent == null) svcIndent = ind;
        if (ind === svcIndent) { const m = /^([\w.-]+):\s*$/.exec(t); if (m) { svc = m[1]; propIndent = null; sub = null; add('compose-service', i, { name: svc, image: null, build: null }); cur = facts[facts.length - 1]; } return; }
        if (!svc) return;
        if (propIndent == null) propIndent = ind;
        if (ind === propIndent) {
          const m = /^([\w_-]+):\s*(.*)$/.exec(t); if (!m) return; sub = m[1]; const v = m[2].replace(/^["']|["']$/g, '');
          if (sub === 'image' && v) { cur.image = v; add('image', i, { image: v, role: 'compose', service: svc }); }
          if (sub === 'build' && v) cur.build = v;
          if (sub === 'container_name' && v) cur.containerName = v;
          return;
        }
        if (sub === 'build') { const m = /^context:\s*(\S+)/.exec(t); if (m) cur.build = m[1].replace(/^["']|["']$/g, ''); }
        if (sub === 'ports') { const m = /^-\s*["']?(?:[\d.]+:)?(\d+):(\d+)/.exec(t); if (m) add('port', i, { service: svc, hostPort: +m[1], port: +m[2], source: 'compose ports' }); }
        if (sub === 'depends_on' && ind === propIndent + 2) { const m = /^-\s*([\w.-]+)|^([\w.-]+):/.exec(t); const tgt = m && (m[1] || m[2]); if (tgt) add('depends-on', i, { service: svc, target: tgt }); }
      });
    }

    // ── Kubernetes
    if (isYaml && /^apiVersion:/m.test(text) && /^kind:/m.test(text)) {
      let start = 0; const docs = [];
      lines.forEach((l, i) => { if (/^---\s*$/.test(l)) { docs.push([start, i]); start = i + 1; } }); docs.push([start, lines.length]);
      for (const [a, b] of docs) {
        const kindIdx = lines.slice(a, b).findIndex((l) => /^kind:\s*\S+/.test(l)); if (kindIdx < 0) continue;
        const kind = /^kind:\s*(\S+)/.exec(lines[a + kindIdx])[1];
        let name = null, ns = null, mi = -1;
        for (let i = a; i < b; i++) { if (/^metadata:/.test(lines[i])) { mi = i; continue; } if (mi >= 0 && i > mi) { let m; if (/^\S/.test(lines[i])) break; if ((m = /^  name:\s*(\S+)/.exec(lines[i])) && !name) name = m[1].replace(/["']/g, ''); if ((m = /^  namespace:\s*(\S+)/.exec(lines[i]))) ns = m[1]; } }
        add('k8s-resource', a + kindIdx, { k8sKind: kind, name, namespace: ns });
        const res = facts[facts.length - 1];
        let curHost = null, prevName = null;
        for (let i = a; i < b; i++) {
          const l = lines[i]; let m;
          if (/^\s*selector:/.test(l) || /^\s+app(\.kubernetes\.io\/name)?:\s*\S+/.test(l)) { if ((m = /^\s+app(?:\.kubernetes\.io\/name)?:\s*([\w.-]+)/.exec(l)) && !res.app) res.app = m[1]; }
          if ((m = /^\s*image:\s*["']?([^\s"']+)/.exec(l))) add('image', i, { image: m[1], role: 'k8s', resource: name });
          if ((m = /^\s*(?:containerPort|targetPort):\s*(\d+)/.exec(l))) add('port', i, { port: +m[1], resource: name, source: 'k8s' });
          if ((m = /^\s*host:\s*["']?([\w.-]+)/.exec(l)) && kind === 'Ingress') curHost = m[1];
          if (kind === 'Ingress' && ((m = /^\s*serviceName:\s*(\S+)/.exec(l)) || (prevName === 'service' && (m = /^\s*name:\s*(\S+)/.exec(l))))) add('ingress-backend', i, { host: curHost, service: m[1].replace(/["']/g, ''), resource: name });
          prevName = /^\s*service:\s*$/.test(l) ? 'service' : null;
        }
      }
    }

    // ── Terraform / specs
    if (/\.tf$/.test(rel)) lines.forEach((l, i) => { const m = /^\s*resource\s+"([^"]+)"\s+"([^"]+)"/.exec(l); if (m) add('infra-resource', i, { resourceType: m[1], name: m[2] }); });
    if (isOpenApi) { add('api-spec', 0, { spec: /asyncapi/i.test(rel) ? 'asyncapi' : 'openapi' }); if (isYaml) lines.forEach((l, i) => { const m = /^  (\/[^\s:]*):\s*$/.exec(l); if (m) add('route', i, { method: 'ANY', path: m[1], source: 'openapi' }); }); }

    // ── varredura linha a linha
    let prevKey = null;
    lines.forEach((l, i) => {
      if (l.length > 600) return;
      let m;
      // k8s env: "- name: KEY" seguido de "value: X"
      if (isYaml) {
        const nm = /^\s*-?\s*name:\s*["']?([A-Za-z_][\w.-]*)["']?\s*$/.exec(l);
        const vm = /^\s*value:\s*["']?([^"'\s]+)["']?\s*$/.exec(l);
        if (vm && prevKey) envCheck(prevKey, vm[1], i); prevKey = nm ? nm[1] : null;
      }
      function envCheck(key, value, idx) {
        if (/[{}$]/.test(value)) return;
        const u = /^([a-z][a-z0-9+.-]{1,15}):\/\/(?:[^\s/@]*@)?([A-Za-z0-9_.-]+)(?::(\d{2,5}))?/i.exec(value);
        if (u) { const h = hostInfo(u[1], u[2], u[3]); if (h) add('env-ref', idx, { var: key, ...h }); return true; }
        if (key.replace(/([a-z])([A-Z])/g, '$1_$2').split(/[^A-Za-z]+/).some((tk) => /^(host|hostname|url|uri|endpoint|addr|address|server|broker|service)$/i.test(tk)) && /^[A-Za-z][A-Za-z0-9.-]*(:\d+)?$/.test(value) && !/^(true|false|null)$/i.test(value)) { const [h, pt] = value.split(':'); add('env-ref', idx, { var: key, scheme: null, host: h.toLowerCase(), port: pt ? +pt : null, db: null, path: null }); }
        return false;
      }
      let kvUrl = false;
      if (isCfg || isYaml) {
        const kv = /^\s*(?:-\s*)?["']?([A-Za-z_][\w:.\-]*)["']?\s*[:=]\s*["']?([^"'\s,]+)["']?\s*,?\s*$/.exec(l);
        if (kv && envCheck(kv[1], kv[2], i)) kvUrl = true;
      }
      for (const c of connFromLine(l)) add('connection', i, { ...c, scheme: null });
      if (!kvUrl) {
        URL_RE.lastIndex = 0;
        while ((m = URL_RE.exec(l))) {
          const h = hostInfo(m[1], m[2], m[3], m[4]); if (!h) continue;
          if (h.db) add('connection', i, { db: h.db, host: h.host, port: h.port, database: h.path ? h.path.replace(/^\//, '').split('/')[0] || null : null, scheme: h.scheme, credentialsRedacted: /\/\/[^\s/@"'`<>]*@/.test(l) || undefined });
          else if (/^(https?|wss?|grpc|ftp)$/.test(h.scheme)) add('url', i, h);
        }
      } else {
        URL_RE.lastIndex = 0; // string de conexão em chave de configuração também vira "connection"
        while ((m = URL_RE.exec(l))) { const h = hostInfo(m[1], m[2], m[3], m[4]); if (h?.db) add('connection', i, { db: h.db, host: h.host, port: h.port, database: h.path ? h.path.replace(/^\//, '').split('/')[0] || null : null, scheme: h.scheme }); }
      }
      // mensageria
      MSG_FN.lastIndex = 0; let hadFn = false;
      while ((m = MSG_FN.exec(l))) {
        hadFn = true; const fn = m[1];
        if (MSG_GENERIC.has(fn) && !brokerFile) continue;
        const role = MSG_ROLE(fn);
        const lits = [...m[2].matchAll(/["'`]([^"'`]*)["'`]/g)].map((x) => x[1]);
        const cand = role === 'publish' && !/sendToQueue/.test(fn) ? lits.slice(0, 2).filter(Boolean).pop() : lits.filter(Boolean)[0];
        if (cand && /^[\w.\-:#*]{2,120}$/.test(cand)) add('queue', i, { name: cand, role, via: fn, queueKind: /xchange/.test(fn) ? 'exchange' : 'queue' });
      }
      if (!hadFn && brokerFile && (m = /\b(?:queue|topic|exchange)\w*\s*[:=]\s*["']([\w.\-:]{2,120})["']/i.exec(l))) add('queue', i, { name: m[1], role: 'reference', via: 'literal', queueKind: /topic/i.test(m[0]) ? 'topic' : /exchange/i.test(m[0]) ? 'exchange' : 'queue' });
      if (brokerFile && (m = /\btopic\s*:\s*["']([\w.\-:]{2,120})["']/.exec(l)) && !hadFn) add('queue', i, { name: m[1], role: 'reference', via: 'topic', queueKind: 'topic' });
      // rotas
      for (const [re, fnr] of ROUTES) { const rm = re.exec(l); if (rm) { const [method, path] = fnr(rm); add('route', i, { method: method.toUpperCase(), path }); break; } }
    });
  }
  // dependências → clientes
  for (const f of [...facts]) if (f.kind === 'dependency') { const c = CLIENTS.find(([re]) => re.test(f.name)); if (c) facts.push({ kind: 'client', file: f.file, line: f.line, package: f.name, clientKind: c[1], type: c[2], ...(f.snippet ? { snippet: f.snippet } : {}) }); }
  // unidades (pelo manifesto mais próximo)
  const unitDirs = new Map();
  for (const f of facts) if (f.kind === 'manifest') { const d = posix.dirname(f.file) === '.' ? '' : posix.dirname(f.file); if (!unitDirs.has(d) || f.name) unitDirs.set(d, { dir: d, name: f.name || basename(d || repoName), ecosystem: f.ecosystem, sdk: f.sdk || null, outputType: f.outputType || null, hasStart: !!f.hasStart, manifest: { file: f.file, line: f.line, snippet: f.snippet } }); }
  if (!unitDirs.size) unitDirs.set('', { dir: '', name: repoName.split('/').pop(), ecosystem: null, manifest: null });
  const dirs = [...unitDirs.keys()].sort((a, b) => b.length - a.length);
  for (const f of facts) { const d = dirs.find((x) => x === '' || f.file === x || f.file.startsWith(x + '/')); f.unit = d ?? ''; }
  const units = [...unitDirs.values()].sort((a, b) => (a.dir < b.dir ? -1 : 1));
  return { schema: 'discovery.facts/1', repo: repoName, snippets, stats: { files: files.length, symlinksSkipped: stats.symlinksSkipped || 0, truncated: !!stats.truncated, linesWithSecretsRedacted: redactedLines, factCount: facts.length }, units, facts };
}

// ───────────────────────── grafo ─────────────────────────
export function buildGraph(factsList) {
  const nodes = new Map(); const edges = new Map(); const alias = new Map(); const unresolved = []; const flowsIdx = { pub: new Map(), con: new Map() };
  const ev = (repo, f) => ({ file: `${repo}/${f.file}`, line: f.line, ...(f.snippet ? { snippet: f.snippet } : {}) });
  const addNode = (id, props, e) => { const n = nodes.get(id) || { id, evidence: [] }; for (const [k, v] of Object.entries(props)) if (v != null && n[k] === undefined) n[k] = v; if (e && n.evidence.length < 5 && !n.evidence.some((x) => x.file === e.file && x.line === e.line)) n.evidence.push(e); nodes.set(id, n); return n; };
  const addEdge = (from, to, type, e, extra = {}) => { if (from === to) return; const k = `${from}|${to}|${type}`; const x = edges.get(k) || { from, to, type, confidence: 'extraido', evidence: [], ...extra }; if (e && x.evidence.length < 5 && !x.evidence.some((y) => y.file === e.file && y.line === e.line)) x.evidence.push(e); edges.set(k, x); };
  const reg = (name, id) => { if (name) alias.set(norm(name), id); };
  const unitNode = new Map(); // "repo/dir" -> id

  // 1) unidades
  for (const fl of factsList) for (const u of fl.units) {
    const mine = fl.facts.filter((f) => f.unit === u.dir);
    const isTest = /(^|[./_-])tests?$|\.tests?\b|[-_.]tests?[-_.]/i.test(`${u.name} ${u.dir}`) || fl.facts.some((f) => f.kind === 'dependency' && f.unit === u.dir && /^(Microsoft\.NET\.Test\.Sdk|jest|vitest|pytest|mocha)$/.test(f.name));
    const dotnet = u.ecosystem === 'dotnet';
    const runnable = !isTest && (u.hasStart || /Sdk\.(Web|Worker)/.test(u.sdk || '') || /Exe/i.test(u.outputType || '') || (!dotnet && mine.some((f) => f.kind === 'route' || (f.kind === 'queue' && f.role === 'consume'))) || mine.some((f) => f.kind === 'port' && /Dockerfile/.test(f.source)) || fl.facts.some((f) => f.kind === 'image' && f.role === 'base' && f.unit === u.dir && /Dockerfile/i.test(f.file)));
    const id = `svc:${norm(u.dir ? (u.name || basename(u.dir)) : u.name || fl.repo)}`;
    const nid = unitNode.has(`${fl.repo}/${u.dir}`) ? unitNode.get(`${fl.repo}/${u.dir}`) : id;
    unitNode.set(`${fl.repo}/${u.dir}`, nid);
    addNode(nid, { type: isTest ? 'test' : runnable ? 'service' : 'library', name: u.name || fl.repo, repo: fl.repo, unit: u.dir || '.', ecosystem: u.ecosystem }, u.manifest ? ev(fl.repo, u.manifest) : null);
    [u.name, u.dir ? basename(u.dir) : fl.repo.split('/').pop(), u.dir ? null : fl.repo].forEach((a) => { const n = norm(a || ''); if (n && !alias.has(n)) alias.set(n, nid); });
  }
  const resolve_ = (host) => { if (!host) return null; const h = host.toLowerCase(); return alias.get(norm(h)) || alias.get(norm(h.split('.')[0])) || null; };
  const infraNode = (type, label, id, repo, f) => addNode(id, { type, name: label, repo }, f ? ev(repo, f) : null);

  // 2) compose e k8s
  for (const fl of factsList) {
    for (const f of fl.facts.filter((x) => x.kind === 'compose-service')) {
      const composeDir = posix.dirname(f.file) === '.' ? '' : posix.dirname(f.file);
      let id = null;
      if (f.build) { const tgt = posix.normalize(posix.join(fl.repo, composeDir, f.build)); id = unitNode.get(tgt) || unitNode.get(tgt + '/') || [...unitNode].find(([k]) => posix.normalize(k) === tgt)?.[1] || null; }
      const it = infraTipo(f.image);
      if (!id && it) { id = `infra:${norm(f.name)}`; infraNode(it, f.name, id, fl.repo, f); nodes.get(id).image = f.image; }
      if (!id) id = resolve_(f.name) || (() => { const n = `svc:${norm(f.name)}`; addNode(n, { type: 'service', name: f.name, repo: fl.repo, unit: '.' }, ev(fl.repo, f)); return n; })();
      addNode(id, {}, ev(fl.repo, f)); reg(f.name, id); reg(f.containerName, id);
    }
    for (const f of fl.facts.filter((x) => x.kind === 'k8s-resource' && /^(Deployment|StatefulSet|DaemonSet)$/.test(x.k8sKind))) {
      const img = fl.facts.find((x) => x.kind === 'image' && x.role === 'k8s' && x.resource === f.name);
      const it = infraTipo(img?.image); let id = resolve_(f.name);
      if (!id) { id = `${it ? 'infra' : 'svc'}:${norm(f.name)}`; addNode(id, { type: it || 'service', name: f.name, repo: fl.repo }, ev(fl.repo, f)); } else addNode(id, {}, ev(fl.repo, f));
      reg(f.name, id); if (f.app) reg(f.app, id);
    }
    for (const f of fl.facts.filter((x) => x.kind === 'k8s-resource' && x.k8sKind === 'Service')) { const id = resolve_(f.app) || resolve_(f.name); if (id) { reg(f.name, id); addNode(id, {}, ev(fl.repo, f)); } }
  }
  // 3) arestas
  for (const fl of factsList) {
    const uid = (u) => unitNode.get(`${fl.repo}/${u}`);
    for (const f of fl.facts) {
      const from = uid(f.unit); const e = ev(fl.repo, f);
      if (from && nodes.get(from)?.type === 'test') continue;
      if (f.kind === 'depends-on') { const a = resolve_(f.service), b = resolve_(f.target); if (a && b) addEdge(a, b, 'depends_on', e); }
      else if (f.kind === 'project-ref') { const t = unitNode.get(posix.normalize(`${fl.repo}/${posix.dirname(f.target)}`)) || resolve_(f.targetName); if (from && t) addEdge(from, t, 'references', e); }
      else if (f.kind === 'ingress-backend') { const t = resolve_(f.service); if (t) { const iid = `ingress:${norm(f.host || f.resource || 'ingress')}`; addNode(iid, { type: 'ingress', name: f.host || f.resource, repo: fl.repo }, e); addEdge(iid, t, 'routes_to', e); } }
      else if (f.kind === 'connection') {
        if (!from) continue;
        let t = resolve_(f.host);
        if (!t) { t = `infra:${f.db}:${norm(f.host)}`; infraNode(['redis'].includes(f.db) ? 'cache' : ['rabbitmq', 'kafka', 'nats'].includes(f.db) ? 'broker' : 'database', `${f.db} @ ${f.host}${f.port ? ':' + f.port : ''}${f.database ? '/' + f.database : ''}`, t, fl.repo, f); }
        else if (f.database) nodes.get(t).databases = [...new Set([...(nodes.get(t).databases || []), f.database])];
        addEdge(from, t, 'uses', e, { via: f.db });
      } else if (f.kind === 'url' || f.kind === 'env-ref') {
        if (!from) continue;
        const t = resolve_(f.host);
        if (t && t !== from) { const tn = nodes.get(t); addEdge(from, t, tn && !['service', 'library', 'test'].includes(tn.type) ? 'uses' : 'calls', e, { via: f.scheme || 'host' }); }
        else if (!t && f.kind === 'url' && !/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(f.host)) { const xid = `ext:${norm(f.host)}`; infraNode('external', f.host, xid, fl.repo, f); addEdge(from, xid, 'calls_external', e); }
        else if (!t && f.kind === 'env-ref' && !/^(localhost|127\.|0\.0\.0\.0)/.test(f.host)) unresolved.push({ host: f.host, var: f.var, repo: fl.repo, evidence: e });
      } else if (f.kind === 'queue' && from) {
        const qid = `queue:${norm(f.name)}`; infraNode(f.queueKind === 'topic' ? 'topic' : f.queueKind === 'exchange' ? 'exchange' : 'queue', f.name, qid, fl.repo, f);
        const type = f.role === 'publish' ? 'publishes' : f.role === 'consume' ? 'consumes' : f.role === 'declare' ? 'declares' : 'references';
        addEdge(from, qid, type, e);
        if (f.role === 'publish') (flowsIdx.pub.get(qid) || flowsIdx.pub.set(qid, []).get(qid)).push([from, e]);
        if (f.role === 'consume') (flowsIdx.con.get(qid) || flowsIdx.con.set(qid, []).get(qid)).push([from, e]);
      }
    }
    // cliente sem conexão resolvida → liga ao tipo (parcial)
    for (const f of fl.facts.filter((x) => x.kind === 'client' && x.clientKind !== 'broker')) {
      const from = uid(f.unit); if (!from || nodes.get(from)?.type === 'test') continue;
      const has = [...edges.values()].some((x) => x.from === from && x.type === 'uses');
      if (!has) { const t = `infra:${f.type}:nao-resolvido`; infraNode(f.clientKind, `${f.type} (host NÃO CONFIRMADO)`, t, fl.repo, f); addEdge(from, t, 'uses', ev(fl.repo, f), { confidence: 'parcial', via: 'dependency' }); }
    }
  }
  const flows = [];
  for (const [qid, pubs] of flowsIdx.pub) for (const [p, pe] of pubs) for (const [c, ce] of flowsIdx.con.get(qid) || []) if (p !== c) flows.push({ from: p, to: c, via: qid, evidence: [pe, ce] });
  return { schema: 'discovery.graph/1', generatedAt: new Date().toISOString(), nodes: [...nodes.values()], edges: [...edges.values()], flows, unresolved: unresolved.slice(0, 100), stats: { nodes: nodes.size, edges: edges.size, flows: flows.length, unresolved: unresolved.length } };
}

const mid = (i) => `n${i}`;
export function graphToMermaid(g) {
  const show = g.nodes.filter((n) => !['library', 'test'].includes(n.type)); const idx = new Map(show.map((n, i) => [n.id, mid(i)]));
  const L = ['flowchart LR'];
  const shape = (n) => { const t = n.name.replace(/["\n]/g, ' '); return n.type === 'database' ? `${idx.get(n.id)}[("${t}")]` : /queue|topic|exchange|broker/.test(n.type) ? `${idx.get(n.id)}>"${t}"]` : n.type === 'external' ? `${idx.get(n.id)}(["${t}"])` : `${idx.get(n.id)}["${t}"]`; };
  show.forEach((n) => L.push('  ' + shape(n)));
  const lab = { publishes: 'publica', consumes: 'consome', declares: 'declara', references: 'cita', uses: 'usa', calls: 'chama', calls_external: 'chama (ext)', depends_on: 'depende', routes_to: 'roteia', references_: '' };
  for (const e of g.edges) { const a = idx.get(e.from), b = idx.get(e.to); if (!a || !b) continue; const l = lab[e.type] || e.type; L.push(e.type === 'consumes' ? `  ${b} -->|${l}| ${a}` : `  ${a} -->|${l}| ${b}`); }
  return L.join('\n') + '\n';
}
export function graphToC4(g) {
  const show = g.nodes.filter((n) => !['library', 'test'].includes(n.type)); const idx = new Map(show.map((n, i) => [n.id, mid(i)]));
  const L = ['C4Container', '  title Containers (gerado de graph.json)'];
  for (const n of show) { const t = n.name.replace(/"/g, "'"); const id = idx.get(n.id); L.push(n.type === 'database' || n.type === 'cache' || n.type === 'store' ? `  ContainerDb(${id}, "${t}", "${n.type}")` : /queue|topic|exchange|broker/.test(n.type) ? `  ContainerQueue(${id}, "${t}", "${n.type}")` : n.type === 'external' ? `  System_Ext(${id}, "${t}")` : `  Container(${id}, "${t}", "${n.ecosystem || n.type}")`); }
  for (const e of g.edges) { const a = idx.get(e.from), b = idx.get(e.to); if (a && b) L.push(`  Rel(${a}, ${b}, "${e.type}")`); }
  return L.join('\n') + '\n';
}

// ───────────────────────── catálogo Backstage ─────────────────────────
const q = (s) => JSON.stringify(String(s)); // JSON é YAML válido
const kebab = (s) => norm(s).slice(0, 63) || 'sem-nome';
export function catalogDocs(g, inv) {
  const out = {}; const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const repoInfo = (name) => inv?.repos?.find((r) => r.name === name);
  for (const n of g.nodes.filter((x) => x.type === 'service')) {
    const ri = repoInfo(n.repo); const own = ri?.owners?.[0];
    const deps = [...new Set(g.edges.filter((e) => e.from === n.id && ['uses', 'calls', 'depends_on', 'consumes', 'publishes'].includes(e.type)).map((e) => byId.get(e.to)).filter(Boolean).map((t) => (t.type === 'service' ? `component:default/${kebab(t.name)}` : `resource:default/${kebab(t.name)}`)))];
    const remote = ri?.remotes?.[0]?.url;
    const L = ['apiVersion: backstage.io/v1alpha1', 'kind: Component', 'metadata:', `  name: ${kebab(n.name)}`, `  title: ${q(n.name)}`, `  description: ${q('Gerado por Discovery a partir de fatos extraídos; revisar.')}`];
    L.push('  annotations:'); if (remote) L.push(`    backstage.io/source-location: ${q('url:' + remote)}`); L.push(`    discovery/evidence: ${q((n.evidence[0] ? `${n.evidence[0].file}:${n.evidence[0].line}` : 'NÃO CONFIRMADO'))}`);
    L.push('spec:', '  type: service', '  lifecycle: unknown # NÃO CONFIRMADO (não inferível do código)', `  owner: ${own ? q(own.owners[0]) : 'unknown'} # ${own ? `evidência ${own.file}:${own.line}` : 'NÃO CONFIRMADO (sem CODEOWNERS)'}`);
    if (deps.length) { L.push('  dependsOn:'); deps.forEach((d) => L.push(`    - ${d}`)); }
    out[`${kebab(n.name)}/catalog-info.yaml`] = L.join('\n') + '\n';
  }
  const res = g.nodes.filter((x) => ['database', 'cache', 'queue', 'topic', 'exchange', 'broker', 'store'].includes(x.type));
  if (res.length) out['_resources/catalog-info.yaml'] = res.map((r) => ['apiVersion: backstage.io/v1alpha1', 'kind: Resource', 'metadata:', `  name: ${kebab(r.name)}`, `  description: ${q(`${r.type}${r.evidence[0] ? ` — evidência ${r.evidence[0].file}:${r.evidence[0].line}` : ''}`)}`, 'spec:', `  type: ${r.type}`, '  owner: unknown # NÃO CONFIRMADO'].join('\n')).join('\n---\n') + '\n';
  return out;
}

// ───────────────────────── DER ─────────────────────────
export function schemaToEr(j) {
  const tables = (j.tables || []).map((t) => {
    const cols = (t.columns || []).map((c) => ({ name: c.name, type: c.type || 'unknown', pk: !!c.pk, uk: !!c.unique, nullable: c.nullable !== false, fk: c.fk ? { table: String(c.fk).split('.').slice(0, -1).join('.'), col: String(c.fk).split('.').pop() } : null }));
    for (const k of t.constraints || []) {
      const type = String(k.type || '').toUpperCase();
      for (const cn of k.columns || []) { const c = cols.find((x) => x.name === cn); if (!c) continue; if (type.startsWith('PRIMARY')) c.pk = true; if (type.startsWith('UNIQUE')) c.uk = true; if (type.startsWith('FOREIGN') && k.referenced_table) c.fk = { table: k.referenced_table, col: (k.referenced_columns || [])[0] }; }
    }
    return { name: t.name, cols };
  });
  for (const r of j.relations || []) { const t = tables.find((x) => x.name === r.table); const c = t?.cols.find((x) => x.name === (r.columns || [])[0]); if (c && !c.fk) c.fk = { table: r.parent_table, col: (r.parent_columns || [])[0] }; }
  const id = (s) => String(s).replace(/[^A-Za-z0-9_]/g, '_');
  const L = ['erDiagram']; const names = new Set(tables.map((t) => t.name));
  for (const t of tables) { L.push(`  ${id(t.name)} {`); for (const c of t.cols) { const keys = [c.pk && 'PK', c.fk && 'FK', c.uk && 'UK'].filter(Boolean).join(','); L.push(`    ${id(c.type).slice(0, 40)} ${id(c.name)}${keys ? ' ' + keys : ''}`); } L.push('  }'); }
  for (const t of tables) for (const c of t.cols) if (c.fk && names.has(c.fk.table)) L.push(`  ${id(c.fk.table)} ${c.nullable ? '|o' : '||'}--o{ ${id(t.name)} : "${c.name}"`);
  return L.join('\n') + '\n';
}

// ───────────────────────── verify-evidence ─────────────────────────
const CITE = /`([^`\s]+\/[^`\s:]+):(\d+)(?:-(\d+))?`/g;
const SNIP = /^\s*(?:[—–:-]|->)?\s*(?:“([^”]{3,200})”|"([^"]{3,200})")/;
const MARK = /\b(INFERIDO|NÃO CONFIRMADO|NAO CONFIRMADO|LACUNA|A CONFIRMAR)\b/;
const nws = (s) => s.replace(/\s+/g, ' ').trim();
const SKIP_HEADING = /lacuna|pergunta|como usar|sum[aá]rio|[ií]ndice|gloss[aá]rio de uso/i;

export function checkCitation(base, baseReal, path, l1, l2, snippet, strict, where, errors, cache) {
  const err = (m) => errors.push({ where, message: m });
  const abs = resolve(base, path);
  if (!isInside(base, abs)) return err(`caminho fora da raiz: ${path}`);
  let real; try { real = realpathSync(abs); } catch { return err(`arquivo não existe: ${path}`); }
  if (!isInside(baseReal, real)) return err(`caminho escapa da raiz (symlink): ${path}`);
  let lines = cache.get(real); if (!lines) { const t = lerTexto(real); if (t == null) return err(`arquivo ilegível/binário/grande: ${path}`); lines = t.split(/\r?\n/); cache.set(real, lines); }
  if (l1 < 1 || l2 > lines.length || l2 < l1) return err(`linha inexistente: ${path}:${l1}${l2 !== l1 ? '-' + l2 : ''} (arquivo tem ${lines.length} linhas)`);
  if (!snippet) { if (strict) err(`sem trecho citado para ${path}:${l1}`); return; }
  const alvo = nws(lines.slice(l1 - 1, l2).join(' ')); const s = nws(snippet);
  if (!alvo.includes(s) && !nws(redact(lines.slice(l1 - 1, l2).join(' '))).includes(s)) err(`trecho não está em ${path}:${l1}${l2 !== l1 ? '-' + l2 : ''}: "${s.slice(0, 60)}"`);
}

export function verifyEvidence(target, base, { strict = false } = {}) {
  const baseReal = realpathSync(base); const errors = []; const cache = new Map();
  const arqs = []; const rec = (p) => { const st = statSync(p); if (st.isDirectory()) { for (const n of readdirSync(p)) rec(join(p, n)); } else if (/\.(md|json)$/.test(p)) arqs.push(p); }; rec(target);
  let citations = 0, claims = 0, semEvidencia = 0;
  for (const f of arqs) {
    const nome = basename(f);
    if (f.endsWith('.json')) {
      let j; try { j = lerJson(f); } catch { continue; }
      const visit = (o, path) => { if (Array.isArray(o)) o.forEach((x, i) => visit(x, `${path}[${i}]`)); else if (o && typeof o === 'object') { if (Array.isArray(o.evidence)) o.evidence.forEach((e, i) => { if (e?.file) { citations++; checkCitation(base, baseReal, e.file, +e.line, +e.line, e.snippet, false, `${nome}:${path}.evidence[${i}]`, errors, cache); } }); for (const [k, v] of Object.entries(o)) if (k !== 'evidence') visit(v, `${path}.${k}`); } };
      visit(j, '$'); continue;
    }
    const lines = readFileSync(f, 'utf8').replace(/^﻿/, '').split(/\r?\n/);
    let fence = false, front = lines[0] === '---', noClaims = false, skipSection = false;
    lines.forEach((l, i) => {
      const where = `${nome}:${i + 1}`;
      if (front) { if (i > 0 && l === '---') front = false; return; }
      if (/^\s*```/.test(l)) { fence = !fence; return; } if (fence) return;
      if (/<!--\s*discovery:no-claims\s*-->/.test(l)) { noClaims = true; return; } if (/<!--\s*\/discovery:no-claims\s*-->/.test(l)) { noClaims = false; return; }
      const h = /^#{1,6}\s+(.*)/.exec(l); if (h) { skipSection = SKIP_HEADING.test(h[1]); return; }
      let n = 0; CITE.lastIndex = 0; let m;
      while ((m = CITE.exec(l))) { n++; citations++; const sm = SNIP.exec(l.slice(m.index + m[0].length)); checkCitation(base, baseReal, m[1], +m[2], m[3] ? +m[3] : +m[2], sm ? (sm[1] ?? sm[2]) : null, strict, where, errors, cache); }
      const isClaim = /^\s*([-*+]|\d+\.)\s+\S/.test(l) || (/^\s*\|/.test(l) && !/^\s*\|[\s:|-]+\|?\s*$/.test(l));
      if (!isClaim || noClaims || skipSection || /<!--\s*no-claim\s*-->/.test(l)) return;
      if (/^\s*[-*]\s*\[[^\]]+\]\([^)]*\)\s*$/.test(l)) return;
      if (/^\s*\|/.test(l)) { const nx = lines[i + 1] || ''; if (/^\s*\|[\s:|-]+\|?\s*$/.test(nx)) return; } // cabeçalho de tabela
      claims++;
      if (!n && !MARK.test(l)) { semEvidencia++; errors.push({ where, message: `afirmação sem evidência (cite \`repo/arquivo:linha\` ou marque INFERIDO / NÃO CONFIRMADO): ${l.trim().slice(0, 80)}` }); }
    });
  }
  return { ok: errors.length === 0, files: arqs.length, citations, claims, claimsWithoutEvidence: semEvidencia, errors };
}

// ───────────────────────── context-pack ─────────────────────────
// Português gasta mais tokens que inglês: 2,2 caracteres por token, medido no Claude Haiku 5.5. A conta comum (4) estourava o orçamento em ~80%.
const CHARS_TOKEN = 2.2;
export function contextPack(ws, budgetTokens = 3000) {
  const cfg = existsSync(join(ws, 'discovery.config.json')) ? lerJson(join(ws, 'discovery.config.json')) : {};
  const inv = existsSync(join(ws, 'inventory.json')) ? lerJson(join(ws, 'inventory.json')) : { repos: [] };
  const g = existsSync(join(ws, 'graph.json')) ? lerJson(join(ws, 'graph.json')) : { nodes: [], edges: [], flows: [], unresolved: [] };
  const docs = existsSync(join(ws, 'docs')) ? readdirSync(join(ws, 'docs'), { recursive: true }).filter((f) => String(f).endsWith('.md')).map((f) => { const p = join(ws, 'docs', String(f)); const t = readFileSync(p, 'utf8'); return { path: `docs/${px(String(f))}`, title: (/^#\s+(.+)/m.exec(t) || [])[1] || String(f), bytes: Buffer.byteLength(t), approxTokens: Math.ceil(t.length / 4) }; }) : [];
  const cite = (e) => (e ? `\`${e.file}:${e.line}\`${e.snippet ? ` “${e.snippet.replace(/”/g, '"').slice(0, 80)}”` : ''}` : 'NÃO CONFIRMADO');
  const byId = new Map(g.nodes.map((n) => [n.id, n])); const svcs = g.nodes.filter((n) => n.type === 'service');
  const sec = []; // [prioridade, texto]
  sec.push([0, `# Contexto: ${cfg.empresa || 'empresa'}\n\nPacote gerado por Discovery. Regra: nada aqui vale sem evidência \`repo/arquivo:linha\`; o que não tem está marcado INFERIDO ou NÃO CONFIRMADO. Detalhes em \`index.json\` e \`docs/\`.\n`]);
  sec.push([1, `## Repositórios (${inv.repos.length})\n\n<!-- discovery:no-claims -->\n| Repo | Linguagens | Dono (CODEOWNERS) |\n|---|---|---|\n${inv.repos.map((r) => `| ${r.name} | ${Object.entries(r.languages).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k).join(', ') || '-'} | ${r.owners[0]?.owners.join(' ') || 'NÃO CONFIRMADO'} |`).join('\n')}\n<!-- /discovery:no-claims -->\n`]);
  sec.push([2, `## Serviços (${svcs.length})\n\n${svcs.map((s) => { const out = g.edges.filter((e) => e.from === s.id && ['uses', 'calls', 'publishes', 'consumes'].includes(e.type)).map((e) => `${e.type} ${byId.get(e.to)?.name}`).slice(0, 6); return `- **${s.name}** (${s.repo}): ${out.length ? out.join('; ') : 'sem dependências extraídas'}. ${cite(s.evidence[0])}`; }).join('\n') || '_(nenhum)_'}\n`]);
  sec.push([3, `## Fluxos assíncronos\n\n${g.flows.map((f) => `- ${byId.get(f.from)?.name} → ${byId.get(f.to)?.name} via ${byId.get(f.via)?.name}. ${cite(f.evidence[0])}`).join('\n') || '_(nenhum extraído)_'}\n`]);
  sec.push([4, `## Infraestrutura\n\n${g.nodes.filter((n) => !['service', 'library'].includes(n.type)).map((n) => `- ${n.type}: ${n.name}. ${cite(n.evidence[0])}`).join('\n') || '_(nenhuma)_'}\n`]);
  sec.push([5, `## Lacunas\n\n- ${g.unresolved.length} referências a host sem destino resolvido (veja \`graph.json\` > unresolved).\n- Donos/times, ciclo de vida e regras de negócio NÃO CONFIRMADO onde não houver CODEOWNERS/catálogo.\n`]);
  sec.push([6, `## Onde olhar\n\n${docs.map((d) => `- \`${d.path}\` — ${d.title}`).join('\n') || '_(documentação ainda não gerada: rode discovery-document)_'}\n`]);
  const maxChars = Math.floor(budgetTokens * CHARS_TOKEN); let keep = [...sec]; const dropped = [];
  const size = (a) => a.reduce((n, s) => n + s[1].length, 0);
  while (size(keep) > maxChars - 170 && keep.length > 1) { const worst = keep.reduce((a, b) => (b[0] > a[0] ? b : a)); keep = keep.filter((s) => s !== worst); dropped.push(worst[0]); }
  let md = keep.sort((a, b) => a[0] - b[0]).map((s) => s[1]).join('\n');
  if (md.length > maxChars) md = md.slice(0, maxChars - 60) + '\n\n_(truncado pelo orçamento)_\n';
  if (dropped.length) md += `\n_Seções omitidas pelo orçamento de ${budgetTokens} tokens: prioridades ${dropped.join(', ')}. Veja index.json._\n`;
  const idx = { schema: 'discovery.index/1', generatedAt: new Date().toISOString(), empresa: cfg.empresa || null, modo: cfg.modo || null, budgetTokens, approxTokens: Math.ceil(md.length / CHARS_TOKEN), droppedSections: dropped, repos: inv.repos.map((r) => ({ name: r.name, head: r.head, languages: r.languages, owners: r.owners[0]?.owners || [] })), services: svcs.map((s) => ({ id: s.id, name: s.name, repo: s.repo, unit: s.unit, evidence: s.evidence[0] || null })), docs, files: ['graph.json', 'inventory.json', 'catalog/', 'diagrams/'] };
  const agents = `## Contexto da empresa (gerado por Discovery)\n\nLeia \`${posix.join('.discovery', 'context', 'CONTEXT.md')}\` antes de mexer em qualquer serviço. Use \`.discovery/graph.json\` para dependências (cada aresta tem evidência).\nNão afirme relações entre serviços sem citar \`repo/arquivo:linha\`; marque o resto como INFERIDO.\nPara atualizar: \`node scripts/discovery.mjs refresh <pasta>\` e reexecute só os repositórios listados.\n`;
  return { md, idx, agents };
}

// ───────────────────────── refresh ─────────────────────────
function snapshot(rp) {
  const files = {}; const stats = {};
  for (const p of walk(rp, stats)) { let st; try { st = statSync(p); } catch { continue; } if (st.size > 5 * MAX_TEXT) continue; files[px(relative(rp, p))] = sha1(readFileSync(p)); }
  const porcelain = git(rp, ['status', '--porcelain']);
  return { head: git(rp, ['rev-parse', 'HEAD']), clean: porcelain === '', files };
}
export function refresh(root, ws, { write = false } = {}) {
  const base = citationBase(root); const mf = join(ws, 'manifest.json');
  const prev = existsSync(mf) ? lerJson(mf) : null; const next = { schema: 'discovery.manifest/1', generatedAt: new Date().toISOString(), repos: {} };
  const res = { baseline: !prev, repos: {}, rescan: [] };
  const current = findRepos(resolve(root)).map((rp) => [px(relative(base, rp)) || basename(rp), rp]);
  for (const [name, rp] of current) {
    const old = prev?.repos?.[name];
    const head = git(rp, ['rev-parse', 'HEAD']); const clean = git(rp, ['status', '--porcelain']) === '';
    if (old && old.clean && clean && old.head === head) { next.repos[name] = old; res.repos[name] = { status: 'unchanged', fast: true }; continue; }
    const snap = snapshot(rp); next.repos[name] = snap;
    if (!old) { res.repos[name] = { status: prev ? 'new' : 'baseline', files: Object.keys(snap.files).length }; if (prev) res.rescan.push(name); continue; }
    const a = [], m = [], r = [];
    for (const [f, h] of Object.entries(snap.files)) { if (!(f in old.files)) a.push(f); else if (old.files[f] !== h) m.push(f); }
    for (const f of Object.keys(old.files)) if (!(f in snap.files)) r.push(f);
    const changed = a.length + m.length + r.length > 0 || old.head !== snap.head;
    res.repos[name] = { status: changed ? 'changed' : 'unchanged', headChanged: old.head !== snap.head, added: a.slice(0, 200), modified: m.slice(0, 200), removed: r.slice(0, 200), counts: { added: a.length, modified: m.length, removed: r.length } };
    if (changed) res.rescan.push(name);
  }
  if (prev) for (const name of Object.keys(prev.repos)) if (!(name in next.repos)) { res.repos[name] = { status: 'removed' }; res.rescan.push(name); }
  if (write || !prev) writeOut(mf, next);
  res.manifestWritten = write || !prev;
  return res;
}

// ───────────────────────── viewer (HTML único para leitura humana) ─────────────────────────
const filesUnder = (dir) => {
  if (!existsSync(dir)) return [];
  const out = []; const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    for (const e of readdirSync(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) stack.push(p); else if (e.isFile()) out.push(p); } // symlinks não são seguidos
  }
  return out.sort();
};
const VIEWER_MAX_BYTES = 12 * 1024 * 1024;

export function collectViewerData(ws) {
  const rd = (f) => (existsSync(f) ? lerJson(f) : null);
  const txt = (f) => readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
  const rel = (dir, f) => px(relative(dir, f));
  const { reposRoot: _r, citationBase: _c, ...config } = rd(join(ws, 'discovery.config.json')) || {}; // caminhos absolutos da máquina ficam de fora
  const factsDir = join(ws, 'facts'), secDir = join(ws, 'secrets'), catDir = join(ws, 'catalog'), dgDir = join(ws, 'diagrams'), docDir = join(ws, 'docs'), ctxDir = join(ws, 'context');
  const data = {
    schema: 'discovery.viewer/1', generatedAt: new Date().toISOString(), config,
    inventory: rd(join(ws, 'inventory.json')), graph: rd(join(ws, 'graph.json')),
    facts: filesUnder(factsDir).filter((f) => f.endsWith('.json')).map((f) => { const j = lerJson(f); return { repo: j.repo, head: j.head, stats: j.stats, facts: j.facts || [] }; }),
    secrets: filesUnder(secDir).filter((f) => f.endsWith('.json')).map((f) => { const j = lerJson(f); return { repo: j.repo, tool: j.tool, findings: (j.findings || []).map(({ file, line, type }) => ({ file, line, type })) }; }), // só local e tipo: nunca valor
    catalog: Object.fromEntries(filesUnder(catDir).filter((f) => /catalog-info\.ya?ml$/.test(f)).map((f) => [rel(catDir, f), txt(f)])),
    diagrams: filesUnder(dgDir).filter((f) => f.endsWith('.mmd')).map((f) => ({ name: basename(f, '.mmd'), src: txt(f) })).sort((x, y) => (x.name.includes('.c4') - y.name.includes('.c4')) || x.name.localeCompare(y.name)), // visão de containers primeiro
    context: { md: existsSync(join(ctxDir, 'CONTEXT.md')) ? txt(join(ctxDir, 'CONTEXT.md')) : '', agents: existsSync(join(ctxDir, 'AGENTS.snippet.md')) ? txt(join(ctxDir, 'AGENTS.snippet.md')) : '', index: rd(join(ctxDir, 'index.json')) },
    docs: filesUnder(docDir).filter((f) => f.endsWith('.md')).map((f) => ({ path: 'docs/' + rel(docDir, f), md: txt(f) })),
  };
  if (JSON.stringify(data).length > VIEWER_MAX_BYTES) { // guarda de tamanho: fatos são o que mais pesa
    for (const r of data.facts) if (r.facts.length > 2000) { r.truncated = r.facts.length; r.facts = r.facts.slice(0, 2000); }
  }
  return data;
}

// "<" vira \u003c: nada vindo de repositório consegue fechar o <script> nem abrir comentário HTML.
export const jsonForHtml = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export function buildViewer(ws, outFile) {
  const tpl = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'viewer.html'), 'utf8');
  if (!tpl.includes('__DISCOVERY_DATA__')) throw new Error('template do viewer sem o marcador __DISCOVERY_DATA__');
  const data = collectViewerData(ws);
  const f = outFile ? resolve(outFile) : join(ws, 'index.html');
  writeOut(f, tpl.replace('__DISCOVERY_DATA__', () => jsonForHtml(data))); // função: evita padrões "$&" do replace
  return { file: f, bytes: statSync(f).size, repos: data.inventory?.repos?.length ?? 0, nodes: data.graph?.nodes?.length ?? 0, facts: data.facts.reduce((a, r) => a + r.facts.length, 0), docs: data.docs.length, diagrams: data.diagrams.length };
}

// ───────────────────────── CLI ─────────────────────────
const BOOL = new Set(['strict', 'snippets', 'no-snippets', 'write', 'no-gitleaks', 'fail', 'no-authors', 'stdout']);
function parseArgs(argv) {
  const pos = [], flags = {};
  for (let i = 0; i < argv.length; i++) { const a = argv[i]; if (a.startsWith('--')) { const k = a.slice(2); if (BOOL.has(k) || argv[i + 1] === undefined || argv[i + 1].startsWith('--')) flags[k] = true; else flags[k] = argv[++i]; } else pos.push(a); }
  return { pos, flags };
}
const wsOf = (f) => resolve(f.out || '.discovery');
const cfgOf = (ws) => (existsSync(join(ws, 'discovery.config.json')) ? lerJson(join(ws, 'discovery.config.json')) : {});

function main(argv) {
  const [cmd, ...rest] = argv; const { pos, flags } = parseArgs(rest);
  const need = (v, msg) => { if (!v) { console.error(msg); process.exit(2); } return v; };
  switch (cmd) {
    case 'init': {
      const ws = wsOf(flags); const root = flags.root ? resolve(flags.root) : '';
      if (root) assertOutsideRepos(ws, root);
      for (const d of ['facts', 'secrets', 'catalog', 'docs', 'diagrams', 'context']) ensureDir(join(ws, d));
      const cf = join(ws, 'discovery.config.json');
      if (!existsSync(cf)) writeOut(cf, { schema: 'discovery.config/1', empresa: flags.name || '', reposRoot: root, citationBase: root ? citationBase(root) : '', modo: flags.mode || 'somente-metadados', politicaDados: { enviarTrechosDeCodigo: flags.mode === 'codigo-permitido', segredosOuPII: 'desconhecido', confirmadoPeloUsuario: false }, mcps: [], locais: [], arquivosDeContexto: [], paralelismo: 3 });
      return log({ workspace: ws, config: cf, criado: true });
    }
    case 'inventory': {
      const root = resolve(need(pos[0], 'uso: inventory <pasta> [--out ws]')); const ws = wsOf(flags); assertOutsideRepos(ws, root);
      const inv = inventory(root, { depth: +(flags.depth || 4), authors: !flags['no-authors'] });
      const { base: _b, ...invPub } = inv; const pub = { ...invPub, repos: inv.repos.map(({ _path, ...r }) => r) };
      writeOut(join(ws, 'inventory.json'), pub);
      const cf = join(ws, 'discovery.config.json'); if (existsSync(cf)) { const c = lerJson(cf); c.reposRoot ||= root; c.citationBase = inv.base; writeOut(cf, c); }
      return log({ inventory: join(ws, 'inventory.json'), repos: pub.repos.map((r) => ({ name: r.name, languages: Object.keys(r.languages), manifests: r.manifests.length, compose: r.infra.compose.length, k8s: r.infra.k8s.length, terraform: r.infra.terraform.length, ci: r.infra.ci.length, apiSpecs: r.apiSpecs.length, owners: r.owners.length, symlinksSkipped: r.symlinksSkipped })) });
    }
    case 'secrets-precheck': {
      const repo = resolve(need(pos[0], 'uso: secrets-precheck <repo>')); const ws = wsOf(flags);
      assertOutsideRepos(ws, repo);
      const name = flags.name || basename(repo); const r = secretsPrecheck(repo, { noGitleaks: !!flags['no-gitleaks'] });
      writeOut(join(ws, 'secrets', `${name.replace(/[\\/]/g, '__')}.json`), { schema: 'discovery.secrets/1', repo: name, ...r, note: 'Somente arquivo:linha e tipo. Valores nunca são gravados.' });
      log({ repo: name, tool: r.tool, findings: r.findings.length, items: r.findings.slice(0, 50) });
      if (flags.fail && r.findings.length) process.exit(2); return;
    }
    case 'facts': {
      const repo = resolve(need(pos[0], 'uso: facts <repo>')); const ws = wsOf(flags); assertOutsideRepos(ws, repo);
      const base = flags.base ? resolve(flags.base) : (existsSync(join(ws, 'inventory.json')) && cfgOf(ws).citationBase) || dirname(repo);
      const name = px(relative(base, repo)) || basename(repo); const cfg = cfgOf(ws);
      const snippets = flags.snippets ? true : flags['no-snippets'] ? false : cfg.modo === 'codigo-permitido';
      const flagged = new Map(); const sf = join(ws, 'secrets', `${name.replace(/[\\/]/g, '__')}.json`);
      if (existsSync(sf)) for (const f of lerJson(sf).findings || []) { if (!flagged.has(f.file)) flagged.set(f.file, new Set()); flagged.get(f.file).add(f.line); }
      const out = extractFacts(repo, name, { snippets, flagged }); out.head = git(repo, ['rev-parse', 'HEAD']); out.generatedAt = new Date().toISOString();
      const f = writeOut(join(ws, 'facts', `${name.replace(/[\\/]/g, '__')}.json`), out);
      const by = {}; for (const x of out.facts) by[x.kind] = (by[x.kind] || 0) + 1;
      return log({ repo: name, facts: f, snippets, stats: out.stats, units: out.units.length, byKind: by });
    }
    case 'graph': {
      const ws = wsOf(flags); const dir = join(ws, 'facts');
      const list = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => lerJson(join(dir, f))) : [];
      if (!list.length) { console.error('nenhum facts/*.json; rode `facts` antes'); process.exit(2); }
      const g = buildGraph(list); writeOut(join(ws, 'graph.json'), g); writeOut(join(ws, 'diagrams', 'containers.mmd'), graphToMermaid(g)); writeOut(join(ws, 'diagrams', 'containers.c4.mmd'), graphToC4(g));
      return log({ graph: join(ws, 'graph.json'), stats: g.stats, diagrams: ['diagrams/containers.mmd', 'diagrams/containers.c4.mmd'] });
    }
    case 'catalog': {
      const ws = wsOf(flags); const g = lerJson(join(ws, 'graph.json')); const inv = existsSync(join(ws, 'inventory.json')) ? lerJson(join(ws, 'inventory.json')) : null;
      const docs = catalogDocs(g, inv); for (const [k, v] of Object.entries(docs)) writeOut(join(ws, 'catalog', k), v);
      return log({ catalog: Object.keys(docs).map((k) => `catalog/${k}`) });
    }
    case 'er': {
      const mm = schemaToEr(lerJson(resolve(need(pos[0], 'uso: er <schema.json>')))); if (flags.out) { writeOut(resolve(flags.out), mm); return log({ er: resolve(flags.out) }); } return process.stdout.write(mm);
    }
    case 'verify-evidence': {
      const t = resolve(need(pos[0], 'uso: verify-evidence <docs>')); const ws = wsOf(flags);
      const base = flags.root ? resolve(flags.root) : cfgOf(ws).citationBase || cfgOf(dirname(t)).citationBase;
      need(base, 'informe --root <pasta-base> (ou rode `inventory`, que grava citationBase na config)');
      const r = verifyEvidence(t, base, { strict: !!flags.strict }); log(r); if (!r.ok) process.exit(1); return;
    }
    case 'context-pack': {
      const ws = wsOf(flags); const r = contextPack(ws, +(flags.budget || 3000));
      writeOut(join(ws, 'context', 'CONTEXT.md'), r.md); writeOut(join(ws, 'context', 'index.json'), r.idx); writeOut(join(ws, 'context', 'AGENTS.snippet.md'), r.agents);
      return log({ context: join(ws, 'context', 'CONTEXT.md'), approxTokens: r.idx.approxTokens, budgetTokens: r.idx.budgetTokens, droppedSections: r.idx.droppedSections });
    }
    case 'refresh': {
      const root = resolve(need(pos[0], 'uso: refresh <pasta>')); const ws = wsOf(flags); assertOutsideRepos(ws, root);
      return log(refresh(root, ws, { write: !!flags.write }));
    }
    case 'viewer': {
      const ws = wsOf(flags); if (!existsSync(ws)) { console.error(`workspace não encontrado: ${ws}`); process.exit(2); }
      const r = buildViewer(ws, flags.file); return log({ ...r, abrir: pathToFileURL(r.file).href, dica: 'Se o navegador bloquear file://, rode `python -m http.server` na pasta e abra http://localhost:8000/index.html. Os diagramas precisam de internet (Mermaid por CDN).' });
    }
    default:
      console.error('subcomandos: init | inventory | secrets-precheck | facts | graph | catalog | er | verify-evidence | context-pack | refresh | viewer');
      process.exit(cmd ? 2 : 0);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(`erro: ${e.message}`); process.exit(2); }
}
