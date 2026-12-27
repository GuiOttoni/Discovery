---
name: discovery-export
description: Empacota o resultado para uso: CONTEXT.md curto (dentro de um orçamento de tokens), index.json, trecho para AGENTS.md/CLAUDE.md, e, se o usuário quiser leitura humana navegável, uma página HTML de leitura (`index.html`) e, opcionalmente, docker-compose e guia do OpenDeepWiki. Use na fase 5 do Discovery, ou quando o usuário pedir "gerar o contexto para o Claude", "resumo para eu colar no CLAUDE.md", "pacote de contexto", "quero uma wiki navegável", "atualizar o contexto".
---

# Fase 5: exportar

```bash
S=".github/skills/discovery/scripts/discovery.mjs"
node "$S" context-pack --out "<saida>" --budget 3000     # context/CONTEXT.md, index.json, AGENTS.snippet.md
node "$S" verify-evidence "<saida>/context/CONTEXT.md" --root "<base>"
node "$S" viewer --out "<saida>"                         # index.html: leitura humana, um arquivo só
```

`--budget` é em tokens aproximados (2,2 caracteres por token, medido em português). Quando estoura, o script **descarta seções inteiras por prioridade** (do fim para o começo) e diz quais em `droppedSections`; nunca corta no meio de uma afirmação.

## O pacote

- `context/CONTEXT.md`: o que o dev lê primeiro; serviços com dependências e evidência, fluxos assíncronos, infra, lacunas, onde olhar. Comece sempre por ele.
- `context/index.json`: máquina-legível (repos, HEAD de cada um, serviços, docs com tamanho). A visualização humana e outros agentes usam isto como fonte.
- `context/AGENTS.snippet.md`: cole em `AGENTS.md`/`CLAUDE.md` do repositório de trabalho do dev (**o Discovery não escreve nos repos**; quem cola é o usuário).
- `index.html`: o visualizador (visão geral, diagramas com zoom, componentes, dependências, fatos, segredos, catálogo, documentos). Gere por último e entregue o caminho ao usuário: é o jeito mais rápido de ele ler o resultado. Regere sempre que `facts`, `graph` ou `context-pack` rodarem de novo.
- `graph.json`, `catalog/`, `diagrams/`, `docs/`: o resto, referenciado do `CONTEXT.md`.

Reexecução: `node "$S" refresh "<pasta>" --out "<saida>"` lista só os repos/arquivos que mudaram desde o último manifesto (use `--write` para avançar o manifesto depois de reescanear). Rode `facts`/`graph`/`context-pack` apenas para eles.

## Visualização humana com OpenDeepWiki (opcional)

OpenDeepWiki **não faz parte** do pacote e não é embutido. É só para leitura humana, e **gera seu próprio conteúdo com um LLM configurado por você**, ou seja, envia código do repo ao provedor escolhido: só ofereça se a política de dados permitir. Material em `assets/opendeepwiki/` (`docker-compose.yml` e `GUIA.md`). O guia foi escrito lendo o README do projeto em 2026-12-12 e marca como **NÃO VERIFICADO** tudo que não foi confirmado (nenhum container foi subido). Não suba nada sem o usuário pedir; ao subir, não repita comando Docker que falhe mais de duas vezes: pare e pergunte pelo ambiente.
