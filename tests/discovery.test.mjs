// node --test tests/discovery.test.mjs
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync, symlinkSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyEvidence, schemaToEr, findSecrets, redact } from '../scripts/discovery.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'discovery.mjs');
// Segredos FALSOS plantados (não são credenciais reais).
const FAKE_AWS = 'AKIAZXCVBNMASDFGHJKL';
const FAKE_PWD = 'Sup3rS3cretPwd99';
const FAKE_STRIPE = 'sk_live_' + 'a1b2c3d4e5f6g7h8i9j0';
const SEGREDOS = [FAKE_AWS, FAKE_PWD, FAKE_STRIPE];

let tmp, company, ws, outside;
const run = (...args) => { const r = execFileSync('node', [CLI, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DISCOVERY_NO_GITLEAKS: '1' } }); return r; };
const runJson = (...a) => JSON.parse(run(...a));
const put = (rel, txt) => { const p = join(company, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, txt); };
const lineOf = (rel, needle) => readFileSync(join(company, rel), 'utf8').split('\n').findIndex((l) => l.includes(needle)) + 1;
const gitIn = (repo, ...a) => execFileSync('git', ['-C', join(company, repo), '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore' });
const allFiles = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFiles(join(d, e.name)) : [join(d, e.name)]));
const lerSaidas = () => allFiles(ws).map((f) => readFileSync(f, 'utf8')).join('\n');

before(() => {
  tmp = mkdtempSync(join(tmpdir(), 'discovery-test-'));
  company = join(tmp, 'company'); ws = join(tmp, 'ws'); outside = join(tmp, 'outside');
  mkdirSync(company);
  put('orders-api/package.json', JSON.stringify({ name: 'orders-api', version: '1.0.0', scripts: { start: 'node src/server.js' }, dependencies: { express: '^4', amqplib: '^0.10', pg: '^8' } }, null, 2));
  put('orders-api/Dockerfile', 'FROM node:20-alpine\nWORKDIR /app\nEXPOSE 3000\nCMD ["node","src/server.js"]\n');
  put('orders-api/CODEOWNERS', '# donos\n* @acme/payments-team\n');
  put('orders-api/src/server.js', [
    "const express = require('express');", "const amqp = require('amqplib');", "const { Pool } = require('pg');",
    `const pool = new Pool({ connectionString: 'postgres://app:${FAKE_PWD}@postgres:5432/orders' });`,
    'const app = express();', "app.get('/orders/:id', (req, res) => res.json({}));", "app.post('/orders', async (req, res) => {",
    "  const ch = await (await amqp.connect('amqp://rabbitmq:5672')).createChannel();", "  ch.sendToQueue('orders.created', Buffer.from('{}'));", '});', 'app.listen(3000);', ''].join('\n'));
  put('orders-api/src/config.js', `module.exports = { awsKey: "${FAKE_AWS}", stripe: "${FAKE_STRIPE}" };\n`);
  put('orders-api/.env', `DB_PASSWORD=${FAKE_PWD}\n`);
  put('billing-worker/BillingWorker.csproj', '<Project Sdk="Microsoft.NET.Sdk.Worker">\n  <ItemGroup>\n    <PackageReference Include="RabbitMQ.Client" Version="6.8.1" />\n    <PackageReference Include="Npgsql" Version="8.0.0" />\n  </ItemGroup>\n</Project>\n');
  put('billing-worker/Program.cs', ['using RabbitMQ.Client;', 'var ch = conn.CreateModel();', 'ch.QueueDeclare(queue: "orders.created", durable: true);', 'ch.BasicConsume(queue: "orders.created", autoAck: false, consumer: c);',
    'ch.BasicPublish(exchange: "", routingKey: "invoices.issued", body: b);', ''].join('\n'));
  put('billing-worker/appsettings.json', `{\n  "OrdersApi": "http://orders-api:3000",\n  "Db": "Host=postgres;Database=billing;Username=app;Password=${FAKE_PWD}"\n}\n`);
  put('platform/docker-compose.yml', ['services:', '  orders-api:', '    build: ../orders-api', '    ports:', '      - "3000:3000"', '    depends_on:', '      - postgres', '      - rabbitmq',
    '  billing-worker:', '    build: ../billing-worker', '    depends_on:', '      - rabbitmq', '  postgres:', '    image: postgres:16', '  rabbitmq:', '    image: rabbitmq:3-management', ''].join('\n'));
  put('platform/k8s/orders.yaml', ['apiVersion: apps/v1', 'kind: Deployment', 'metadata:', '  name: orders-api', '  namespace: shop', 'spec:', '  template:', '    spec:', '      containers:', '        - name: app', '          image: registry.local/orders-api:1.0', '          ports:', '            - containerPort: 3000',
    '---', 'apiVersion: v1', 'kind: Service', 'metadata:', '  name: orders-api', 'spec:', '  selector:', '    app: orders-api', '  ports:', '    - port: 80', '      targetPort: 3000', ''].join('\n'));
  for (const r of ['orders-api', 'billing-worker', 'platform']) { execFileSync('git', ['init', '-q', join(company, r)]); gitIn(r, 'add', '-A'); gitIn(r, 'commit', '-q', '-m', 'init'); }
  // symlink/junction para fora da pasta, apontando para um repo "vazado"
  mkdirSync(join(outside, 'leaked-repo', '.git'), { recursive: true }); writeFileSync(join(outside, 'leaked-repo', 'package.json'), '{"name":"leaked"}');
  try { symlinkSync(outside, join(company, 'escape'), 'junction'); } catch { /* sem permissão: teste de symlink é pulado */ }
  run('init', '--out', ws, '--root', company, '--name', 'Acme', '--mode', 'codigo-permitido');
});
after(() => rmSync(tmp, { recursive: true, force: true }));

test('inventário acha os 3 repos, não escapa por symlink e não lista donos inventados', (t) => {
  assert.ok(existsSync(join(company, 'escape', 'leaked-repo')), 'junction de teste não foi criada (sem permissão?)');
  const r = runJson('inventory', company, '--out', ws);
  assert.deepEqual(r.repos.map((x) => x.name).sort(), ['billing-worker', 'orders-api', 'platform']);
  assert.ok(!JSON.stringify(r).includes('leaked'));
  const inv = JSON.parse(readFileSync(join(ws, 'inventory.json'), 'utf8'));
  const orders = inv.repos.find((x) => x.name === 'orders-api');
  assert.equal(orders.owners[0].owners[0], '@acme/payments-team');
  assert.equal(orders.owners[0].line, 2);
  assert.ok(inv.repos.find((x) => x.name === 'platform').infra.compose.length === 1);
  assert.ok(!JSON.stringify(inv).includes(tmp.replace(/\\/g, '/')) && !JSON.stringify(inv).includes(tmp.replace(/\\/g, '\\\\')), 'inventário não deve conter caminho absoluto');
});

test('secrets-precheck acha os segredos por arquivo:linha e tipo, sem o valor', () => {
  const r = runJson('secrets-precheck', join(company, 'orders-api'), '--out', ws, '--base', company, '--no-gitleaks');
  const k = (f, l, tp) => r.items.some((x) => x.file === f && x.line === l && x.type === tp);
  assert.ok(k('src/config.js', 1, 'aws-access-key'), JSON.stringify(r.items));
  assert.ok(k('src/config.js', 1, 'stripe-key'));
  assert.ok(k('src/server.js', 4, 'url-credentials'));
  assert.ok(k('.env', 0, 'sensitive-file'));
  for (const s of SEGREDOS) assert.ok(!JSON.stringify(r).includes(s));
  runJson('secrets-precheck', join(company, 'billing-worker'), '--out', ws, '--no-gitleaks');
});

test('detector: placeholders não são segredo; redact troca o valor', () => {
  assert.equal(findSecrets('password = "${DB_PASSWORD}"').length, 0);
  assert.equal(findSecrets("const pwd = process.env.DB_PASSWORD").length, 0);
  assert.ok(findSecrets('c: amqp://${U:-boleta}:${P:-dev_pwd_01}@rabbitmq:5672/').length > 0, 'default de ${VAR:-valor} em credencial');
  assert.ok(findSecrets('POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-dev_pwd_01}').length > 0);
  assert.ok(!redact(`x Password=${FAKE_PWD};`).includes(FAKE_PWD));
});

test('facts extrai portas, rotas, filas, conexões e dependências com file:line, sem segredo', () => {
  for (const r of ['orders-api', 'billing-worker', 'platform']) run('facts', join(company, r), '--out', ws);
  const f = JSON.parse(readFileSync(join(ws, 'facts', 'orders-api.json'), 'utf8'));
  const has = (kind, pred) => f.facts.find((x) => x.kind === kind && pred(x));
  assert.equal(has('port', (x) => x.port === 3000 && x.file === 'Dockerfile').line, 3);
  assert.equal(has('route', (x) => x.method === 'GET' && x.path === '/orders/:id').line, lineOf('orders-api/src/server.js', "app.get('/orders/:id'"));
  assert.equal(has('queue', (x) => x.name === 'orders.created' && x.role === 'publish').line, lineOf('orders-api/src/server.js', 'sendToQueue'));
  const c = has('connection', (x) => x.db === 'postgres'); assert.equal(c.host, 'postgres'); assert.equal(c.database, 'orders'); assert.equal(c.credentialsRedacted, true);
  assert.ok(has('client', (x) => x.type === 'postgres'));
  assert.ok(!JSON.stringify(f).includes(FAKE_PWD) && !JSON.stringify(f).includes(FAKE_AWS));
  assert.ok(!f.facts.some((x) => x.file === '.env'), '.env nunca é lido');
  const b = JSON.parse(readFileSync(join(ws, 'facts', 'billing-worker.json'), 'utf8'));
  assert.ok(b.facts.some((x) => x.kind === 'queue' && x.role === 'consume' && x.name === 'orders.created' && x.line === lineOf('billing-worker/Program.cs', 'BasicConsume')));
  assert.ok(b.facts.some((x) => x.kind === 'queue' && x.role === 'publish' && x.name === 'invoices.issued'));
  assert.ok(b.facts.some((x) => x.kind === 'connection' && x.host === 'postgres' && x.database === 'billing'));
});

test('graph liga serviços, filas e bancos com evidência correta', () => {
  runJson('graph', '--out', ws);
  const g = JSON.parse(readFileSync(join(ws, 'graph.json'), 'utf8'));
  const edge = (from, to, type) => g.edges.find((e) => e.from === from && e.to === to && e.type === type);
  const e1 = edge('svc:billing-worker', 'queue:orders-created', 'consumes');
  assert.ok(e1, 'billing-worker consome orders.created');
  assert.ok(e1.evidence.some((e) => e.file === 'billing-worker/Program.cs' && e.line === lineOf('billing-worker/Program.cs', 'BasicConsume')));
  const e2 = edge('svc:orders-api', 'queue:orders-created', 'publishes');
  assert.ok(e2.evidence.some((e) => e.file === 'orders-api/src/server.js' && e.line === lineOf('orders-api/src/server.js', 'sendToQueue')));
  assert.ok(g.flows.some((f) => f.from === 'svc:orders-api' && f.to === 'svc:billing-worker' && f.via === 'queue:orders-created'));
  const call = edge('svc:billing-worker', 'svc:orders-api', 'calls');
  assert.ok(call && call.evidence[0].file === 'billing-worker/appsettings.json' && call.evidence[0].line === 2);
  assert.ok(edge('svc:orders-api', 'infra:postgres', 'uses'), 'orders-api usa o postgres do compose');
  assert.ok(g.edges.some((e) => e.type === 'depends_on' && e.from === 'svc:orders-api' && e.to === 'infra:rabbitmq'));
  assert.ok(g.nodes.find((n) => n.id === 'svc:orders-api').evidence.length >= 1);
  assert.ok(!JSON.stringify(g).includes('leaked'));
});

test('catalog gera catalog-info.yaml com dono só quando há CODEOWNERS', () => {
  runJson('catalog', '--out', ws);
  const y = readFileSync(join(ws, 'catalog', 'orders-api', 'catalog-info.yaml'), 'utf8');
  assert.match(y, /kind: Component/); assert.match(y, /@acme\/payments-team/);
  const w = readFileSync(join(ws, 'catalog', 'billing-worker', 'catalog-info.yaml'), 'utf8');
  assert.match(w, /owner: unknown # NÃO CONFIRMADO/);
});

test('er converte formato simples e tbls em Mermaid erDiagram', () => {
  const m = schemaToEr({ tables: [{ name: 'users', columns: [{ name: 'id', type: 'uuid', pk: true }] }, { name: 'orders', columns: [{ name: 'id', type: 'uuid', pk: true }, { name: 'user_id', type: 'uuid', fk: 'users.id', nullable: false }] }] });
  assert.match(m, /^erDiagram/); assert.match(m, /users \|\|--o\{ orders : "user_id"/);
  const t = schemaToEr({ tables: [{ name: 'a', columns: [{ name: 'id', type: 'int' }], constraints: [{ type: 'PRIMARY KEY', columns: ['id'] }] }, { name: 'b', columns: [{ name: 'a_id', type: 'int', nullable: true }], constraints: [{ type: 'FOREIGN KEY', columns: ['a_id'], referenced_table: 'a', referenced_columns: ['id'] }] }] });
  assert.match(t, /a \|o--o\{ b : "a_id"/); assert.match(t, /int id PK/);
});

test('verify-evidence aprova doc correto e reprova linha errada, inexistente, trecho falso e afirmação sem evidência', () => {
  const l = lineOf('orders-api/src/server.js', 'app.listen(3000)');
  const dir = join(tmp, 'docs'); mkdirSync(dir, { recursive: true });
  const ok = [`# Orders`, '', `- A API escuta na 3000: \`orders-api/src/server.js:${l}\` "app.listen(3000)"`, `- Consome fila X (INFERIDO, sem código)`, '', '## Lacunas', '- quem é o dono?', ''].join('\n');
  writeFileSync(join(dir, 'ok.md'), ok);
  const r = verifyEvidence(join(dir, 'ok.md'), company, { strict: true }); assert.deepEqual(r.errors, []); assert.ok(r.ok);
  const ruim = (txt) => { writeFileSync(join(dir, 'ruim.md'), txt); return verifyEvidence(join(dir, 'ruim.md'), company); };
  assert.match(ruim(`- x \`orders-api/src/server.js:${l + 1}\` "app.listen(3000)"\n`).errors[0].message, /trecho não está/);
  assert.match(ruim('- x `orders-api/src/server.js:999`\n').errors[0].message, /linha inexistente/);
  assert.match(ruim('- x `orders-api/src/nao-existe.js:1`\n').errors[0].message, /não existe/);
  assert.match(ruim('- x `../fora/arquivo.js:1`\n').errors[0].message, /fora da raiz/);
  assert.match(ruim('- A API publica no Kafka\n').errors[0].message, /sem evidência/);
  // CLI: exit 1 em doc ruim
  assert.throws(() => run('verify-evidence', join(dir, 'ruim.md'), '--root', company), /./);
  // graph.json também é verificável
  assert.ok(verifyEvidence(join(ws, 'graph.json'), company).ok);
  // linha com segredo: citar o trecho redigido é aceito; o segredo nunca precisa aparecer
  const ls = lineOf('orders-api/src/config.js', 'awsKey');
  writeFileSync(join(dir, 'red.md'), `- chave: \`orders-api/src/config.js:${ls}\` “awsKey: \"[REDACTED]\"”\n`);
  assert.deepEqual(verifyEvidence(join(dir, 'red.md'), company, { strict: true }).errors, []);
});

test('modo somente-metadados: facts sem snippets por padrão', () => {
  const ws2 = join(tmp, 'ws2'); run('init', '--out', ws2, '--root', company);
  const r = JSON.parse(run('facts', join(company, 'orders-api'), '--out', ws2));
  assert.equal(r.snippets, false);
  assert.ok(!readFileSync(join(ws2, 'facts', 'orders-api.json'), 'utf8').includes('"snippet"'));
});

test('context-pack respeita o orçamento e verify-evidence aprova o CONTEXT.md', () => {
  const r = runJson('context-pack', '--out', ws, '--budget', '2000');
  assert.ok(r.approxTokens <= 2000);
  const small = runJson('context-pack', '--out', ws, '--budget', '120');
  assert.ok(small.approxTokens <= 130 && small.droppedSections.length > 0);
  runJson('context-pack', '--out', ws, '--budget', '2000');
  const vr = verifyEvidence(join(ws, 'context', 'CONTEXT.md'), company, { strict: true }); assert.deepEqual(vr.errors, []);
  assert.ok(existsIn(join(ws, 'context', 'AGENTS.snippet.md')));
});
const existsIn = (f) => statSync(f).isFile();

test('nenhum segredo plantado aparece em qualquer saída do workspace', () => {
  const tudo = lerSaidas();
  for (const s of SEGREDOS) assert.ok(!tudo.includes(s), `vazou ${s.slice(0, 6)}...`);
});

test('refresh: baseline, depois só o que mudou', () => {
  const ws3 = join(tmp, 'ws3');
  const b = runJson('refresh', company, '--out', ws3); assert.equal(b.baseline, true);
  const n = runJson('refresh', company, '--out', ws3); assert.deepEqual(n.rescan, []); assert.ok(Object.values(n.repos).every((x) => x.status === 'unchanged'));
  appendFileSync(join(company, 'billing-worker', 'Program.cs'), '// mudou\n');
  writeFileSync(join(company, 'billing-worker', 'novo.txt'), 'x');
  const c = runJson('refresh', company, '--out', ws3);
  assert.deepEqual(c.rescan, ['billing-worker']);
  assert.deepEqual(c.repos['billing-worker'].modified, ['Program.cs']); assert.deepEqual(c.repos['billing-worker'].added, ['novo.txt']);
  assert.equal(c.repos['orders-api'].status, 'unchanged');
  // sem --write o manifesto não avança; com --write avança
  assert.deepEqual(runJson('refresh', company, '--out', ws3).rescan, ['billing-worker']);
  runJson('refresh', company, '--out', ws3, '--write');
  assert.deepEqual(runJson('refresh', company, '--out', ws3).rescan, []);
});

test('segurança: saída dentro de um repositório escaneado é recusada e nada é escrito nos repos', () => {
  assert.throws(() => run('inventory', company, '--out', join(company, 'orders-api', '.discovery')), /./);
  assert.throws(() => run('init', '--out', join(company, 'platform', 'x'), '--root', company), /./);
  assert.ok(!allFiles(company).some((f) => f.includes('.discovery')));
});

test('viewer: HTML único com dados embutidos, sem segredo, sem caminho absoluto e à prova de </script>', () => {
  const evil = '# Doc hostil\n</script><img src=x onerror=alert(1)> e padrão de replace $& $1 <!-- x -->\n';
  mkdirSync(join(ws, 'docs'), { recursive: true }); writeFileSync(join(ws, 'docs', 'hostil.md'), evil);
  const r = runJson('viewer', '--out', ws);
  assert.ok(r.bytes > 20000 && r.nodes > 0 && r.facts > 0 && r.diagrams >= 1 && r.docs >= 1);
  const html = readFileSync(join(ws, 'index.html'), 'utf8');
  const m = html.match(/<script type="application\/json" id="dados">([\s\S]*?)<\/script>/);
  assert.ok(m, 'bloco de dados não encontrado');
  assert.ok(!m[1].includes('<'), 'nenhum "<" literal pode ficar dentro do bloco de dados');
  const data = JSON.parse(m[1]);
  assert.equal(data.docs.find((d) => d.path === 'docs/hostil.md').md, evil, 'o conteúdo hostil deve voltar idêntico (só escapado, nunca executado)');
  assert.ok(!html.includes('<img src=x onerror'), 'a tag hostil não pode aparecer fora do JSON escapado');
  for (const s of SEGREDOS) assert.ok(!html.includes(s), `segredo plantado vazou no HTML: ${s}`);
  const abs = [tmp, tmp.replace(/\\/g, '/'), tmp.replace(/\\/g, '\\\\')];
  for (const a of abs) assert.ok(!html.includes(a), 'caminho absoluto da máquina no HTML');
  assert.ok(!('reposRoot' in data.config) && !('citationBase' in data.config));
  assert.ok(data.secrets.every((s) => s.findings.every((f) => Object.keys(f).sort().join() === 'file,line,type')), 'segredos só com arquivo, linha e tipo');
  assert.ok(html.includes('__mm') && !html.includes('__DISCOVERY_DATA__'));
});
