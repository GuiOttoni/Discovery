---
name: discovery-map
description: Constrói o mapa do ecossistema a partir dos fatos extraídos: grafo de serviços, filas, bancos e dependências externas com evidência, catalog-info.yaml do Backstage por serviço, diagramas Mermaid (containers/C4) e DER do banco a partir do schema (metadados via MCP de banco em somente leitura). Use na fase 3 do Discovery, ou quando o usuário pedir "quem fala com quem", "mapa de serviços", "diagrama C4", "DER do banco", "catálogo Backstage", "quais serviços consomem essa fila".
---

# Fase 3: mapa

Pré-requisito: `facts/*.json` (fase 2). Tudo aqui é determinístico; o modelo só revisa e narra.

```bash
S=".github/skills/discovery/scripts/discovery.mjs"
node "$S" graph   --out "<saida>"   # graph.json + diagrams/containers.mmd + diagrams/containers.c4.mmd
node "$S" catalog --out "<saida>"   # catalog/<servico>/catalog-info.yaml + catalog/_resources/
```

## Como ler o grafo

- `nodes[].type`: `service`, `library`, `database`, `cache`, `queue`/`topic`/`exchange`, `broker`, `store`, `ingress`, `external`. `evidence[]` sempre com `file:line`.
- `edges[].type`: `publishes`, `consumes`, `declares`, `references`, `uses` (banco/broker/cache), `calls` (HTTP entre serviços), `calls_external`, `depends_on` (compose), `routes_to` (ingress). `confidence: parcial` = só a dependência foi vista (ex.: driver de Postgres sem host).
- `flows[]`: produtor → consumidor **via a mesma fila** (mesmo nome literal). É o único jeito de o grafo afirmar fluxo assíncrono; nomes diferentes entre serviços não são ligados.
- `unresolved[]`: variáveis de host/URL cujo destino não bate com nenhum serviço conhecido. **Isso é a lista de perguntas ao humano**, não uma falha: copie para as lacunas.

Os nomes batem por normalização (`BillingWorker`, `billing-worker`, `billing_worker` → `billing-worker`) e por aliases de compose/k8s (`container_name`, Service, label `app`). Dois repos com serviços de mesmo nome colidem num nó só; se acontecer, avise.

## Revisão (o que o modelo pode fazer)

1. Leia `graph.json` e os `.mmd`; aponte nós suspeitos (biblioteca marcada como serviço, fila duplicada por grafia).
2. Para relações que o grafo não tem mas o código sugere, crie nota **INFERIDO** com o motivo e a evidência parcial; **nunca** adicione aresta ao `graph.json` à mão.
3. Complete o `catalog-info.yaml`: `lifecycle` e `owner` saem como `unknown # NÃO CONFIRMADO` quando não há evidência (owner só vem de CODEOWNERS). Pergunte ao usuário, não preencha por palpite.
4. Renderize a cena: o Mermaid gerado **não foi validado por renderizador** pelo script; se houver `mmdc` ou o navegador, confira.

## Banco de dados (somente via MCP do usuário)

O plugin **não** conecta em banco. Use o MCP que o usuário nomeou na entrevista, em modo somente leitura, **só metadados**: tabelas, colunas, tipos, PKs/FKs, índices, contagens aproximadas (estatísticas do catálogo, não `COUNT(*)` em tabela grande). Sem `SELECT` em dados de linha; amostras só com consentimento explícito e mascaramento (diga quais colunas).

- "Somente leitura" do MCP é guardrail, não fronteira: exija ou recomende um login dedicado com `GRANT SELECT` numa **réplica**, e timeout de statement. Veja `references/banco-metadados.md` (consultas prontas e exemplo de role).
- Converta o schema em Mermaid: monte o JSON (formato do `tbls` ou o simples em `references/formato-er.md`) e rode `node "$S" er schema.json --out "<saida>/diagrams/er-<banco>.mmd"`.
- Registre no pacote **qual usuário/role e qual host** foram usados e a data. Credenciais: só via variável de ambiente do MCP, nunca no chat nem em arquivo do pacote.
