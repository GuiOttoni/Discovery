import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { install } from '../scripts/install.mjs';
import { sync } from '../scripts/sync-agents.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'disc-inst-'));

for (const agent of ['claude', 'copilot', 'agy']) {
  test(`${agent}: dry-run nao escreve; real instala; segunda vez e idempotente`, () => {
    const d = tmp();
    try {
      const dry = install(['--agent', agent, '--target', d, '--dry-run']);
      assert.ok(dry.created > 0);
      assert.equal(readdirSync(d).length, 0, 'dry-run nao pode criar nada');
      const r1 = install(['--agent', agent, '--target', d]);
      assert.equal(r1.updated, 0);
      const skill = readFileSync(join(d, 'skills', 'discovery-scan', 'SKILL.md'), 'utf8');
      assert.ok(!skill.includes('CLAUDE_PLUGIN_ROOT'), 'variavel do Claude deve ser trocada');
      assert.ok(skill.includes(r1.scriptPath));
      assert.ok(existsSync(join(d, 'skills', 'discovery', 'scripts', 'discovery.mjs')));
      assert.ok(existsSync(join(d, 'skills', 'discovery', 'assets', 'viewer.html')));
      assert.equal(existsSync(join(d, 'agents', 'repo-scanner.md')), agent === 'claude');
      const r2 = install(['--agent', agent, '--target', d]);
      assert.deepEqual([r2.created, r2.updated, r2.same], [0, 0, r1.created]);
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
}

test('agente invalido e argumento desconhecido falham', () => {
  assert.throws(() => install(['--agent', 'x']));
  assert.throws(() => install(['--agent', 'claude', '--foo']));
});

test('copias geradas (.github/skills, .agents/skills) estao em sincronia com skills/', () => {
  assert.equal(sync({ check: true }), 0);
});
