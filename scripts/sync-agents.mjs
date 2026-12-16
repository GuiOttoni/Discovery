#!/usr/bin/env node
// Gera .github/skills (Copilot) e .agents/skills (AGY) a partir de skills/ (fonte unica).
// uso: node scripts/sync-agents.mjs [--check]   (--check falha se algo estiver defasado)
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, plan, apply } from './lib/agents.mjs';

export function sync({ check = false } = {}) {
  let stale = 0;
  for (const dir of ['.github', '.agents']) {
    const skillsRoot = join(ROOT, dir, 'skills');
    // caminho relativo a raiz do workspace: o agente roda com cwd no repo
    const files = plan({ skillsRoot, scriptPath: `${dir}/skills/discovery/scripts/discovery.mjs` });
    const r = apply(files, { dry: check });
    stale += r.created + r.updated;
    console.log(`${dir}/skills: novos ${r.created}, atualizados ${r.updated}, iguais ${r.same}`);
  }
  return stale;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes('--check');
  const stale = sync({ check });
  if (check && stale) { console.error('defasado: rode node scripts/sync-agents.mjs'); process.exit(1); }
}
