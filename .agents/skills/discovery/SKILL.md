---
name: discovery
description: Orquestra o onboarding em uma empresa nova: entrevista (pasta dos repositórios, MCPs de banco/git/wiki, locais extras, arquivos de apoio, política de dados) e depois descobre, escaneia, mapeia e documenta todos os repositórios, entregando um pacote de contexto com evidência arquivo:linha. Use sempre que o usuário disser que entrou numa empresa/time/projeto novo, quer "entender todos os repos", "mapear os sistemas", "documentar a arquitetura que existe", "quem fala com quem", "gerar contexto para o Claude", "onboarding técnico", mesmo que não cite Discovery.
argument-hint: "[pasta-dos-repos] [--out pasta-de-saida] [--modo metadados|codigo]"
---

# Discovery: orquestrador

Quem chega numa empresa recebe 30 repositórios, um banco e nenhuma explicação. O Discovery transforma isso num **pacote de contexto verificável**: o que existe, quem depende de quem, onde estão os dados, e o que ninguém sabe. O valor está na honestidade: toda afirmação cita `repo/arquivo:linha` ou é marcada INFERIDO / NÃO CONFIRMADO. Um mapa bonito e inventado é pior que nenhum mapa.

Argumentos (`$ARGUMENTS`): pasta dos repositórios e, opcionalmente, `--out` e `--modo`. O que vier nos argumentos não precisa ser perguntado de novo.

## Princípios (valem para todas as fases)

1. **Determinístico primeiro, LLM depois.** O script `scripts/discovery.mjs` extrai fatos (manifestos, portas, filas, rotas, conexões). O modelo só interpreta fatos já extraídos e escreve texto. Ele nunca cria relação entre serviços que o script não achou; se achar plausível, escreve INFERIDO e diz por quê.
2. **Segredos antes de tudo.** `secrets-precheck` roda antes de qualquer conteúdo ir ao modelo. Arquivos e linhas sinalizados não são lidos; o relatório só tem arquivo:linha e tipo.
3. **Somente leitura.** Nada é escrito nos repositórios. A saída vai para `.discovery/` (ou `--out`) **fora** dos repos; o script recusa saída dentro de um repo escaneado. Banco: só via MCP do usuário, só metadados.
4. **Reexecutável e barato.** `refresh` compara hashes e diz o que mudou; só esses repos são reescaneados.
5. **Sem manutenção obrigatória.** Entregue o pacote e pare; atualizar é opção do usuário.

Caminho do script: `.agents/skills/discovery/scripts/discovery.mjs` (`node` ≥ 20, sem dependências).

## Passo 0: entrevista (AskUserQuestion)

Faça as perguntas **nesta ordem**, agrupadas, cada uma com a sua recomendação como primeira opção marcada "(Recomendado)" para o usuário só corrigir. Antes de perguntar, olhe o que já existe: `$ARGUMENTS`, um índice de projetos local (ex.: `projects.json`) se existir, pastas irmãs, `.mcp.json`, `claude mcp list`.

| # | Pergunta | Recomendação a oferecer |
|---|---|---|
| a | Em qual **pasta** estão todos os repositórios? | A pasta dos argumentos; senão a pasta-pai comum que você achou (verifique com `inventory` depois) |
| b | Quais **MCPs** usar e em que modo? Bancos (dbhub, postgres-mcp, MongoDB...), git/GitHub, wiki/Confluence/Jira | Só os que já estão configurados; **SOMENTE LEITURA, só metadados**; banco via réplica com role `GRANT SELECT` |
| c | Quais **locais** olhar além dos repos? Pastas de docs, wikis, k8s/terraform/infra, CI, planilhas de times | Os que o `inventory` mostrar (compose/k8s/terraform dentro dos repos) + a pasta de docs que o usuário apontar |
| d | Quais **arquivos de apoio**? README, ADRs, CODEOWNERS, docker-compose, catalog-info.yaml, OpenAPI/AsyncAPI, runbooks, glossário | Todos que existirem (o `inventory` lista em `contextFiles`/`apiSpecs`) |
| e | **Política de dados**: pode mandar trecho de código para a API? Há segredos/PII nos repos? | Se o usuário não confirmar explicitamente: **modo somente-metadados** |

Regras da política de dados:
- **somente-metadados** (padrão): `facts` roda sem trechos (`snippet`); os subagentes só leem JSONs de fatos e nomes de arquivos; evidência fica `arquivo:linha` sem citação de código. Nenhum arquivo de código é aberto pelo modelo.
- **codigo-permitido**: só com confirmação clara ("sim, pode enviar trechos") e depois de rodar `secrets-precheck`. Trechos curtos, já redigidos.
- Se há PII ou segredos conhecidos e o usuário não tem ZDR/contrato adequado: fique em somente-metadados e avise.

Grave as respostas: `node .agents/skills/discovery/scripts/discovery.mjs init --out <saida> --root <pasta> --name "<empresa>" --mode <somente-metadados|codigo-permitido>` e depois complete `discovery.config.json` (campos `mcps`, `locais`, `arquivosDeContexto`, `politicaDados`). Mostre ao usuário o que vai ser feito e peça um "ok" curto antes da fase 2.

## Fases (cada uma é uma skill; invoque na ordem)

1. `discovery-inventory`: varre a pasta; JSON com repos, remotes, linguagens, manifestos, infra, specs de API, donos.
2. `discovery-scan`: um subagente por repo (em paralelo limitado, padrão 3); segredos primeiro; fatos estruturados com evidência.
3. `discovery-map`: grafo, `catalog-info.yaml`, diagramas Mermaid (C4/contexto e DER), usando o MCP de banco só para metadados.
4. `discovery-document`: documentação com ADRs INFERIDOS, runbooks, glossário, como rodar, lacunas. Termina em `verify-evidence`.
5. `discovery-export`: `CONTEXT.md`, `index.json`, trecho de AGENTS.md/CLAUDE.md, e (opcional) OpenDeepWiki para leitura humana.

Se o usuário pedir só uma fase ("só mapeia"), rode a fase com as anteriores que faltarem. Se já existe `.discovery/`, comece por `refresh` e reaproveite.

## O que dizer no fim

Entregue: onde está o pacote, quantos repos/serviços/arestas, **quantas lacunas e referências sem destino**, o resultado do `verify-evidence`, e o que NÃO foi feito (banco não consultado, OpenDeepWiki não verificado, etc.). Sem adjetivo, sem prometer cobertura que o script não mede.
