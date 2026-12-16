#!/usr/bin/env node
// Instala as skills do Discovery em Claude Code, GitHub Copilot ou Antigravity (AGY).
// uso: node scripts/install.mjs --agent claude|copilot|agy [--global|--project] [--target <dir>] [--dry-run]
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TARGETS, plan, apply } from './lib/agents.mjs';

export function install(argv) {
  const f = { agent: null, scope: 'project', target: null, dry: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--agent') f.agent = argv[++i];
    else if (a === '--global') f.scope = 'global';
    else if (a === '--project') f.scope = 'project';
    else if (a === '--target') f.target = argv[++i];
    else if (a === '--dry-run') f.dry = true;
    else throw new Error(`argumento desconhecido: ${a}`);
  }
  const t = TARGETS[f.agent];
  if (!t) throw new Error('uso: --agent claude|copilot|agy [--global|--project] [--target <dir>] [--dry-run]');
  // --target substitui a raiz do agente (ex.: <repo>/.github ou ~/.copilot); sem ele: projeto = cwd/<pasta>, global = home.
  const base = f.target ? resolve(f.target) : f.scope === 'global' ? t.global : resolve(t.project);
  const skillsRoot = join(base, 'skills');
  const scriptPath = join(skillsRoot, 'discovery', 'scripts', 'discovery.mjs').replace(/\\/g, '/');
  const files = plan({ skillsRoot, scriptPath, withAgents: t.agents, agentsRoot: join(base, 'agents') });
  const r = apply(files, { dry: f.dry });
  return { base, scriptPath, dry: f.dry, ...r };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const r = install(process.argv.slice(2));
    console.log(`${r.dry ? '[dry-run] ' : ''}destino: ${r.base}\n  novos: ${r.created}  atualizados: ${r.updated}  iguais: ${r.same}\n  script: ${r.scriptPath}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
