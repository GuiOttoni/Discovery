---
name: discovery-inventory
description: Varre a pasta com os repositórios da empresa e produz o inventário determinístico (repos git, remotes sem credenciais, linguagens, manifestos, Dockerfile/compose/k8s/terraform/CI, OpenAPI/AsyncAPI, CODEOWNERS e autores recentes). Use na fase 1 do Discovery, quando o usuário pergunta "quais repos eu tenho aqui", "o que tem nessa pasta", "lista os projetos e stacks", ou antes de escanear qualquer coisa.
---

# Fase 1: inventário

Sem LLM. O script percorre a pasta, não segue symlinks/junctions para fora dela e nunca escreve nos repos.

```bash
node ".github/skills/discovery/scripts/discovery.mjs" inventory "<pasta>" --out "<saida>" [--depth 4] [--no-authors]
```

Grava `<saida>/inventory.json` e imprime um resumo. Campos por repo: `name` (caminho relativo à base de citação), `head`, `branch`, `remotes` (credenciais removidas), `languages` (contagem de arquivos), `manifests`, `infra.{dockerfiles,compose,k8s,terraform,ci}`, `apiSpecs`, `contextFiles`, `owners` (CODEOWNERS com `file:line`), `topAuthors` (nomes de commit do último ano; é dado pessoal: use `--no-authors` se o usuário preferir), `symlinksSkipped`, `truncated`.

## Depois de rodar

1. Mostre uma tabela curta (repo, linguagens, manifestos, infra) e **destaque o que parece fora do esperado**: pasta sem `.git`, repo com 0 manifestos, `truncated: true` (varredura cortada em 20000 arquivos), `symlinksSkipped > 0`.
2. Confirme com o usuário a lista de repos a escanear (recomende todos; exclua clones de terceiros/vendors que ele apontar).
3. `owners` vazio significa **NÃO CONFIRMADO**, não "sem dono". Donos e times quase nunca são inferíveis do código: vão para a lista de perguntas abertas.
4. Os `contextFiles` e `apiSpecs` respondem à pergunta (d) da entrevista; leia-os só no modo `codigo-permitido` e depois do `secrets-precheck`.

## Limites

Repositórios aninhados dentro de outro repo não são listados (o pai vence). Detecção de k8s é heurística (YAML com `apiVersion` + `kind` em pastas conhecidas ou `Chart.yaml`/`kustomization.yaml`). Linguagem é por extensão, não por linhas.
