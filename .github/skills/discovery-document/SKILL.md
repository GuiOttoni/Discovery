---
name: discovery-document
description: Gera a documentação do ecossistema a partir do grafo e dos fatos, sem inventar: visão geral da empresa e dos sistemas, C4, DER, ADRs retroativos marcados INFERIDO, runbooks, glossário de domínio, "como rodar", lacunas e perguntas abertas, e termina rodando verify-evidence. Use na fase 4 do Discovery, ou quando o usuário pedir "documenta o que existe", "ADRs retroativos", "runbook desse serviço", "glossário do domínio", "como subir tudo local".
---

# Fase 4: documentar

Entrada: `graph.json`, `facts/*.json`, `inventory.json`, diagramas. Saída: `<saida>/docs/*.md`. A documentação é **derivada**; se um fato não existe, a doc diz que não existe.

## Regra de ouro (verificada por script)

Cada bullet e cada linha de tabela é uma afirmação e precisa de **uma** destas:

- Evidência: `` `repo/caminho/arquivo.ext:LINHA` `` (ou `:INICIO-FIM`), de preferência seguida do trecho entre aspas: `` `orders-api/src/server.js:11` "app.listen(3000)" `` (aspas retas ou “curvas”). O caminho é relativo à base de citação (a pasta-pai dos repos), então começa pelo nome do repo.
- Marcador `INFERIDO` (com o motivo), `NÃO CONFIRMADO` ou `LACUNA`.

No modo somente-metadados cite só `arquivo:linha`, sem trecho. Parágrafos de texto corrido não são checados: use-os só para ligar ideias, nunca para afirmar fatos. Seções "Lacunas" e "Perguntas abertas" são isentas. Blocos entre `<!-- discovery:no-claims -->` e `<!-- /discovery:no-claims -->` também (use só para tabelas derivadas de JSON, e diga a fonte).

## Documentos a gerar (todos opcionais exceto 1, 2 e 8)

| # | Arquivo | Conteúdo e de onde vem |
|---|---|---|
| 1 | `00-visao-geral.md` | O que cada repo/serviço é (manifesto, portas, rotas principais), tabela de serviços com evidência |
| 2 | `01-arquitetura-c4.md` | Contexto e containers (cole `diagrams/containers.mmd`/`.c4.mmd`), seguido de bullets, **um por aresta importante**, citando a evidência da aresta |
| 3 | `02-dados.md` | DER (`diagrams/er-*.mmd`), donos de cada banco (quem tem `uses` para ele), filas e quem produz/consome (`flows`) |
| 4 | `adr/NNNN-*.md` | ADRs retroativos: veja abaixo |
| 5 | `runbooks/<servico>.md` | Como subir, portas, dependências, healthcheck se existir. Alertas/incidentes: NÃO CONFIRMADO (não estão no código) |
| 6 | `glossario.md` | Termos de domínio vindos de nomes de filas, tabelas, rotas, namespaces; cada termo com a evidência de onde aparece; significado de negócio: INFERIDO |
| 7 | `como-rodar.md` | compose/Dockerfile/scripts de cada repo, ordem de dependência (`depends_on`), variáveis exigidas (nomes, nunca valores) |
| 8 | `lacunas.md` | `unresolved` do grafo, donos desconhecidos, ciclos de vida, regras de negócio, o que o banco não mostrou, o que foi pulado por segredo |

### ADRs retroativos

Um ADR por decisão **observável** (ex.: "usa RabbitMQ para eventos de pedido", "um banco por serviço", "k8s com Ingress"). Formato: Título; **Status: INFERIDO** (nunca "Aceito"); Contexto observado (com evidência); Decisão aparente (com evidência); Alternativas: NÃO CONFIRMADO; Consequências visíveis (com evidência); "Quem decidiu e por quê": LACUNA, a perguntar. Não invente motivação. Se só existe um indício, a decisão é INFERIDO e diz qual é o indício.

## Fechamento obrigatório

```bash
node ".github/skills/discovery/scripts/discovery.mjs" verify-evidence "<saida>/docs" --root "<base>" [--strict]
node ".github/skills/discovery/scripts/discovery.mjs" verify-evidence "<saida>/graph.json" --root "<base>"
```

Sai com código 1 e lista `arquivo:linha` do doc de cada problema: citação de arquivo/linha inexistente, trecho que não está na linha, caminho fora da base, afirmação sem evidência. **Corrija o doc**, não o verificador, e rode de novo até passar. `--strict` exige trecho em toda citação (recomendado no modo codigo-permitido). O script confere que a citação existe e que o trecho está lá; **não** confere que a frase em volta é uma boa interpretação dela. Isso continua sendo revisão humana.
