// Logica compartilhada por install.mjs e sync-agents.mjs. Sem dependencias.
import { readFileSync, readdirSync, statSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const VAR = '${CLAUDE_PLUGIN_ROOT}/scripts/discovery.mjs';

// Pastas de skills por agente (confirmadas na documentacao em 2026-12-16; ver README).
export const TARGETS = {
  claude: { project: '.claude', global: join(homedir(), '.claude'), agents: true },
  copilot: { project: '.github', global: join(homedir(), '.copilot'), agents: false },
  agy: { project: '.agents', global: join(homedir(), '.gemini', 'config'), agents: false },
};

export const skillNames = () => readdirSync(join(ROOT, 'skills')).filter((d) => existsSync(join(ROOT, 'skills', d, 'SKILL.md'))).sort();

// Troca a variavel exclusiva do Claude Code pelo caminho real do script.
export const render = (text, scriptPath) => text.split(VAR).join(scriptPath);

function walk(dir) {
  return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
}

// Mapa { caminhoRelativoAoSkillsRoot: conteudo } do que deve existir.
export function plan({ skillsRoot, scriptPath, withAgents = false, agentsRoot }) {
  const out = new Map();
  const rel = (p) => p.slice(ROOT.length + 1).replace(/\\/g, '/');
  for (const s of skillNames()) {
    for (const f of walk(join(ROOT, 'skills', s))) {
      out.set(join(skillsRoot, s, f.slice(join(ROOT, 'skills', s).length + 1)), render(readFileSync(f, 'utf8'), scriptPath));
    }
  }
  const base = join(skillsRoot, 'discovery');
  out.set(join(base, 'scripts', 'discovery.mjs'), readFileSync(join(ROOT, 'scripts', 'discovery.mjs'), 'utf8'));
  out.set(join(base, 'assets', 'viewer.html'), readFileSync(join(ROOT, 'assets', 'viewer.html'), 'utf8'));
  if (withAgents) for (const f of walk(join(ROOT, 'agents'))) out.set(join(agentsRoot, f.slice(join(ROOT, 'agents').length + 1)), readFileSync(f, 'utf8'));
  return out;
}

// Grava so o que mudou. Retorna { created, updated, same }.
export function apply(files, { dry = false } = {}) {
  const r = { created: 0, updated: 0, same: 0 };
  for (const [p, c] of files) {
    const cur = existsSync(p) ? readFileSync(p, 'utf8') : null;
    if (cur === c) { r.same++; continue; }
    cur === null ? r.created++ : r.updated++;
    if (!dry) { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, c); }
  }
  return r;
}
