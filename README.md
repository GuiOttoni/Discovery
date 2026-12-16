<p align="center"><img src="assets/icon.svg" width="128" alt="Discovery"></p>

<h1 align="center">Discovery</h1>

<p align="center"><b>Entrou numa empresa com 30 repositórios e nenhuma explicação?</b><br>
Descobre, escaneia, mapeia e documenta tudo, com evidência <code>arquivo:linha</code> em cada afirmação.</p>

<p align="center">
<img src="https://img.shields.io/badge/licen%C3%A7a-MIT-e5303a" alt="MIT">
<img src="https://img.shields.io/badge/node-%E2%89%A520-f5b800" alt="Node 20+">
<img src="https://img.shields.io/badge/depend%C3%AAncias-0-0a0a0a" alt="sem dependências">
<img src="https://img.shields.io/badge/Claude%20Code-plugin-e5303a" alt="Claude Code">
<img src="https://img.shields.io/badge/Copilot%20%2F%20AGY-skills-f5b800" alt="Copilot e AGY">
</p>

Plugin de onboarding multi-repo. Pergunta onde estão os repositórios, que MCPs usar, que locais e arquivos ajudam e qual é a política de dados; depois **descobre, escaneia, mapeia e documenta**. A saída é um **pacote de contexto** que o desenvolvedor usa com o agente de IA, mais uma **página HTML** para leitura humana.

**Para quem:** devs que acabaram de entrar numa empresa, time ou projeto com muitos repositórios; tech leads que querem um mapa verificável; quem quer dar contexto amplo a um agente de IA sem inventar relações entre serviços.

Regra de ouro: toda afirmação em doc gerada cita evidência `repo/arquivo:linha` (com trecho) ou está marcada **INFERIDO** / **NÃO CONFIRMADO**. Um script confere isso (`verify-evidence`). O modelo não inventa relações entre serviços: elas vêm de fatos extraídos deterministicamente, cada um com `arquivo:linha`.

## Exemplo de saída

```text
orders-api      --publica-->  fila "orders.created"   orders-api/src/queue.ts:14        (extraido)
billing-worker  --consome-->  fila "orders.created"   billing-worker/Program.cs:31      (extraido)
orders-api      --usa------>  postgres                orders-api/docker-compose.yml:9   (extraido)
```

Ilustrativo (repositórios fictícios), no formato do grafo: aresta, destino, `arquivo:linha`, confiança. No `index.html` cada evidência é um botão que mostra o trecho.

## Instalar

As skills seguem o padrão aberto `SKILL.md`; o conteúdo é o mesmo nos três agentes, gerado de `skills/` por script.

### Claude Code (plugin, recomendado)

```text
/plugin marketplace add GuiOttoni/Discovery
/plugin install discovery@discovery
```

Uso: "entrei numa empresa e os repos estão em `D:/work/acme`, me ajuda a entender tudo" ou `/discovery D:/work/acme`.

### GitHub Copilot, Antigravity (AGY) e instalador por pasta

```bash
git clone https://github.com/GuiOttoni/Discovery.git && cd Discovery

node scripts/install.mjs --agent copilot --global     # ~/.copilot/skills
node scripts/install.mjs --agent copilot --project    # ./.github/skills
node scripts/install.mjs --agent agy --global         # ~/.gemini/config/skills
node scripts/install.mjs --agent agy --project        # ./.agents/skills
node scripts/install.mjs --agent claude --global      # ~/.claude/skills + agents (sem plugin)
```

Opções: `--dry-run` mostra o que mudaria sem escrever; `--target <dir>` troca a pasta-raiz do agente. É idempotente. O instalador copia as skills, o `discovery.mjs` e o `viewer.html`, e troca `${CLAUDE_PLUGIN_ROOT}` pelo caminho real do script. Sem dependências.

Abrindo este repositório direto no Copilot ou no AGY, as cópias geradas em `.github/skills/` e `.agents/skills/` já valem como skills de projeto. Para regerar depois de editar `skills/`: `node scripts/sync-agents.mjs` (`--check` só confere).

### O que foi verificado e o que não foi

| Agente | Pasta de skills | Situação |
|---|---|---|
| Claude Code | plugin via `.claude-plugin/` | formato conferido na documentação (2026-12-16). Instalação real pelo `/plugin` **não verificada** por mim |
| GitHub Copilot | projeto: `.github/skills`, `.claude/skills`, `.agents/skills`; pessoal: `~/.copilot/skills`, `~/.agents/skills` | caminhos confirmados na documentação do GitHub. Funcionamento dentro do Copilot **não verificado** |
| Copilot CLI (plugin) | `copilot plugin marketplace add OWNER/REPO` | comando está na documentação, mas **não verificado** se lê `.claude-plugin/marketplace.json`; use o instalador |
| Antigravity / AGY | projeto: `.agents/skills` (`.agent/skills` legado); global: `~/.gemini/config/skills` (legado `~/.gemini/antigravity/skills`) | caminhos confirmados na documentação; docs e guias divergem no global, confira em Customizations. Funcionamento **não verificado** |

O instalador foi testado de verdade (`node --test`) só em diretórios temporários: dry-run, instalação, idempotência e execução do script instalado.

Fora do Claude Code (**não verificado** como cada agente reage): o subagente `repo-scanner` e a ferramenta `AskUserQuestion` são do Claude Code; nos outros, as skills pedem a mesma informação no chat e analisam cada repositório sem subagente dedicado.

## Fluxo

```text
entrevista ─▶ 1 inventory ─▶ 2 scan ─▶ 3 map ─▶ 4 document ─▶ 5 export
 (a)pasta      repos, infra   segredos   grafo     C4, DER, ADRs   CONTEXT.md
 (b)MCPs       manifestos     primeiro;  catalog   INFERIDOS,      index.json
 (c)locais     donos          fatos por  Mermaid   runbooks,       AGENTS.md
 (d)arquivos                  repo       DER       glossário,      index.html (visualizador)
 (e)dados                                           lacunas         (+ OpenDeepWiki opcional)
```

| Skill | Faz |
|---|---|
| `discovery` | Orquestra e faz a entrevista (AskUserQuestion, sempre com recomendação) |
| `discovery-inventory` | Varre a pasta: repos git, remotes, linguagens, manifestos, Docker/compose/k8s/terraform/CI, OpenAPI/AsyncAPI, CODEOWNERS |
| `discovery-scan` | Gate de segredos e extração de fatos; um subagente (`repo-scanner`) por repo em paralelo limitado |
| `discovery-map` | Grafo de serviços/filas/bancos, `catalog-info.yaml`, diagramas Mermaid (containers e C4) e DER; banco só via MCP, só metadados |
| `discovery-document` | Visão geral, C4, dados, ADRs retroativos INFERIDOS, runbooks, glossário, como rodar, lacunas; fecha com `verify-evidence` |
| `discovery-export` | `CONTEXT.md` dentro de orçamento, `index.json`, trecho de AGENTS.md, **página HTML de leitura (`index.html`)**, guia opcional do OpenDeepWiki |

Manutenção contínua **não** é obrigatória. A saída é reexecutável: `refresh` compara um manifesto de hashes (HEAD + hash por arquivo) e lista só o que mudou.

## O script (`scripts/discovery.mjs`, Node ≥ 20, sem dependências)

```bash
node scripts/discovery.mjs init --out .discovery --root <pasta> --name "Acme" [--mode codigo-permitido]
node scripts/discovery.mjs inventory <pasta> --out .discovery
node scripts/discovery.mjs secrets-precheck <repo> --out .discovery      # gitleaks se existir, senão detector embutido
node scripts/discovery.mjs facts <repo> --out .discovery                 # fatos com file:line (sem trechos no modo somente-metadados)
node scripts/discovery.mjs graph --out .discovery                        # graph.json + diagrams/containers(.c4).mmd
node scripts/discovery.mjs catalog --out .discovery                      # catalog/<servico>/catalog-info.yaml
node scripts/discovery.mjs er schema.json --out er.mmd                   # tbls JSON ou formato simples -> erDiagram
node scripts/discovery.mjs verify-evidence <docs|graph.json> [--root base] [--strict]
node scripts/discovery.mjs context-pack --out .discovery --budget 2000
node scripts/discovery.mjs refresh <pasta> --out .discovery [--write]
node scripts/discovery.mjs viewer --out .discovery                        # gera .discovery/index.html (leitura humana)
node --test tests/discovery.test.mjs
```

Layout da saída (fora dos repos): `discovery.config.json`, `inventory.json`, `manifest.json`, `secrets/`, `facts/`, `graph.json`, `catalog/`, `diagrams/`, `docs/`, `context/`.

### Fatos extraídos (cada um com `arquivo:linha`)

Manifestos e dependências (package.json, csproj, pom.xml, go.mod, requirements.txt, pyproject.toml), portas e imagens (Dockerfile, compose, k8s), serviços/`depends_on` do compose, Deployments/Services/Ingress do k8s, variáveis de ambiente e chaves de config que referenciam URLs/hosts, strings de conexão **sem credenciais**, filas/exchanges/tópicos (RabbitMQ, Kafka, Service Bus por chamadas conhecidas), rotas HTTP (Express/Fastify, ASP.NET, FastAPI/Flask, Spring, Go) e clientes de banco/broker.

## Ver o resultado: página HTML (`viewer`)

```bash
node scripts/discovery.mjs viewer --out .discovery      # gera .discovery/index.html
```

Gera **um único arquivo** `index.html` com os dados embutidos (sem servidor, sem build). Abra no navegador; se ele bloquear `file://`, rode `python -m http.server` dentro da pasta e abra `http://localhost:8000/index.html`. Os diagramas usam Mermaid por CDN, então precisam de internet (sem ela a página mostra o código Mermaid).

| Aba | O que mostra |
|---|---|
| Visão geral | Indicadores, linguagens por repositório e o `CONTEXT.md` renderizado |
| Diagramas | Containers e C4 com zoom, arrastar, tela cheia; clique num bloco para ver o componente e a evidência |
| Componentes | Serviços, bibliotecas, filas, bancos, testes, com filtro; clique para ver dependências de entrada e saída |
| Dependências | Cada aresta do grafo com a confiança (`extraido` ou `parcial`) e a evidência |
| Fatos | Tudo que o extrator leu, filtrável por tipo e texto |
| Segredos | Só `arquivo:linha` e tipo; o valor nunca é gravado |
| Catálogo | Os `catalog-info.yaml`, com botão de copiar |
| Documentos | `CONTEXT.md`, o trecho de AGENTS.md e tudo que a fase `document` gerou em `docs/` |

Toda evidência `arquivo:linha` é um botão: mostra o trecho, quando o modo permitiu guardá-lo, e copia o caminho. A página nunca executa nada vindo dos repositórios: o conteúdo é escapado, o bloco de dados não aceita `<` literal (há teste com `</script>` hostil) e o Mermaid roda em `securityLevel: strict`. Caminhos absolutos da sua máquina não entram na página. Regere a página sempre que rodar `facts`, `graph` ou `context-pack` de novo.

## Visão navegável com OpenDeepWiki (opcional)

O [OpenDeepWiki](https://github.com/AIDotNet/OpenDeepWiki) é uma ferramenta de terceiros que transforma repositórios Git, ZIPs ou pastas locais em um site navegável com busca e chat. Ele **não lê o pacote do Discovery**: ele gera as próprias páginas a partir do código, com um LLM que você configura. Use-o como uma segunda visão, para ler o código por assunto, e o `index.html` acima como a visão de arquitetura com evidência.

**Antes de usar, decida:** ele envia o código dos repositórios ao provedor de LLM escolhido. Se a política de dados da empresa não permite isso, não use (o modo `somente-metadados` do Discovery não envia código a ninguém). O conteúdo que ele gera não passa pela regra de evidência `arquivo:linha`: trate como apoio de leitura, não como fonte de verdade.

Passo a passo (os passos 1 a 4 vêm do README do projeto, lido em 2026-12-12; **nada disto foi executado por mim**, então confira cada passo contra o README atual):

1. Pré-requisitos: Docker com Compose e uma chave de um LLM compatível com a API OpenAI (ou um endpoint local, ver adiante).
2. Clone o projeto e entre nele:
   ```bash
   git clone https://github.com/AIDotNet/OpenDeepWiki.git && cd OpenDeepWiki
   ```
3. Configure as variáveis, sem gravar chaves em arquivo versionado:
   ```bash
   export JWT_SECRET_KEY="$(openssl rand -base64 48)"
   export LLM_ENDPOINT=<endpoint do provedor aprovado> LLM_MODEL=<modelo> LLM_API_KEY=<chave>
   export DISCOVERY_REPOS_DIR=<pasta com os repositórios>
   ```
4. Suba com o override deste plugin (monta a pasta dos repositórios como somente leitura em `/discovery-repos`):
   ```bash
   docker compose -f compose.yaml -f <caminho-do-plugin>/assets/opendeepwiki/docker-compose.yml up -d --build
   ```
   Abra `http://localhost:3000`. O health do back-end fica em `http://localhost:8080/health`. O README manda trocar a senha do administrador padrão e o segredo JWT antes de qualquer uso real.
5. Importe os repositórios. As formas citadas no README são URL Git, ZIP e "diretórios locais aprovados". **Não verifiquei como aprovar um diretório local nem qual caminho o container enxerga.** Se não achar, é mais simples importar pela URL Git, ou adicionar o `DISCOVERY_REPOS_DIR` pela configuração que o projeto documentar.
6. (Opcional, não verificado) Para ver também o que o Discovery gerou dentro do OpenDeepWiki, publique `docs/`, `context/`, `catalog/` e `diagrams/` num repositório Git **interno** e importe esse repositório como mais um. Nunca inclua `secrets/` nem `facts/` (os fatos podem ter trechos de código) e confirme que o repositório é privado.

Se o `docker compose up` falhar, **não insista**: o nome do serviço (`opendeepwiki`) e as variáveis do override vieram do README e podem não bater com o `compose.yaml` real. Abra o `compose.yaml` do projeto e ajuste o override. Para LLM local (sem enviar código para fora), a ideia é apontar `LLM_ENDPOINT` para um servidor compatível com a API OpenAI, como o Ollama; isso é inferência minha e **não foi verificado**. Detalhes e lacunas em [`assets/opendeepwiki/GUIA.md`](assets/opendeepwiki/GUIA.md).

## Segurança e privacidade

- **Somente leitura nos repos.** Nada é escrito neles; o script recusa `--out` dentro de um repositório escaneado. Não segue symlinks nem junctions para fora da pasta. Roda `git` com `core.fsmonitor=false` e só comandos de leitura.
- **Segredos nunca saem.** `secrets-precheck` reporta só `arquivo:linha` e tipo. `.env`, `*.pem`, `*.key`, `id_rsa*` nunca são lidos; linhas com segredo viram `[REDACTED]`; strings de conexão perdem usuário e senha. Há teste que planta segredos falsos e prova que nenhum aparece em nenhuma saída.
- **Modo somente-metadados é o padrão.** Sem confirmação explícita de que trechos de código podem ir à API, `facts` omite os trechos e o assistente não abre arquivos de código. Citações ficam `arquivo:linha`.
- **Banco de dados: o plugin não conecta.** Ele instrui o uso do MCP que você nomeou, em somente leitura, só metadados (tabelas, colunas, FKs, índices, contagens aproximadas). O modo read-only do MCP é guardrail, não fronteira: use role com `GRANT SELECT` em uma réplica. Amostras de dados só com consentimento explícito e mascaramento. Veja `skills/discovery-map/references/banco-metadados.md`.
- Nomes de autores de commit (`topAuthors`) são dado pessoal; `--no-authors` desliga.
- OpenDeepWiki, se usado, envia código a um LLM: só com política de dados que permita.

## Limitações (leia antes de confiar)

- **O extrator é regex por linha, não parser.** Perde chamadas multi-linha, nomes de fila definidos como constantes em outro arquivo, hosts vindos de configuração externa, rotas dinâmicas e injeção de clientes HTTP por nome. Ausência de fato não prova ausência de relação.
- **Compose/k8s só se ligam ao código quando o nome bate** (normalizado) ou o `build:` aponta para a pasta do serviço. Builds com `context: .` e `args` (Dockerfile genérico) geram nós de compose duplicados ao lado dos projetos. No teste real (um repositório real de teste) isso aconteceu.
- **Fila só liga produtor a consumidor se o nome literal for o mesmo e o fato estiver no código do serviço.** Se os nomes vivem numa biblioteca compartilhada, o fluxo fica `references` na biblioteca e `flows` vem vazio (também aconteceu no teste real).
- Detector de segredos embutido pega padrões conhecidos, não entropia. Prefira `gitleaks` instalado (a integração com gitleaks **não foi testada** aqui: não estava instalado).
- `verify-evidence` prova que a citação existe e que o trecho está na linha; não prova que a frase em volta a interpreta bem. Revisão humana continua necessária.
- Donos, times, ciclo de vida, motivação de decisões e regras de negócio não são inferíveis do código: saem como NÃO CONFIRMADO/LACUNA.
- Diagramas Mermaid são gerados por script e **não foram validados por um renderizador**. O conversor de `tbls` foi testado apenas com JSON escrito à mão.
- Colisão: dois repos com serviços de mesmo nome viram um nó só.
- O visualizador foi testado em Chromium headless servido por HTTP local, não abrindo `file://` direto, e só com o resultado de um repositório (um repositório real de teste). O diagrama de containers lista nós isolados em coluna quando o extrator não achou a ligação; o botão Ajustar prioriza a largura nesse caso.
- Limites de varredura: 20000 arquivos por repo, arquivos de texto até 512 KB; repos aninhados em outro repo não são listados.

## Estrutura

```text
.claude-plugin/  plugin.json, marketplace.json
skills/          discovery, discovery-inventory, -scan, -map, -document, -export (+ references/)
agents/          repo-scanner.md
scripts/         discovery.mjs, install.mjs, sync-agents.mjs, lib/agents.mjs
.github/skills/  cópia gerada para o Copilot (sync-agents)
.agents/skills/  cópia gerada para o AGY (sync-agents)
assets/          icon*.svg, viewer.html (template da página de leitura), opendeepwiki/
tests/           discovery.test.mjs, install.test.mjs (fixtures criadas pelos testes)
schema/          er-simple.schema.json, discovery.config.schema.json
evals/           evals.json, trigger-eval.json (não executados)
examples/        er-simples.json, discovery.config.exemplo.json
assets/opendeepwiki/  docker-compose.yml (override) e GUIA.md (marcado NÃO VERIFICADO onde não confirmado)
```

Convenções herdadas do OttoPlan: Node sem dependências, testes com fixtures, schema, evals e README em português.

## English (short)

Discovery is a multi-repo onboarding plugin: it inventories repositories, runs a secrets gate, extracts deterministic facts (ports, queues, routes, connections) with `file:line` evidence, builds a service graph and writes docs where every claim cites evidence or is marked INFERRED. It ships as a Claude Code plugin and as standard `SKILL.md` skills for GitHub Copilot and Antigravity via `node scripts/install.mjs --agent claude|copilot|agy [--global|--project] [--dry-run]`. Metadata-only by default; no code is sent to a model unless you opt in. Copilot/AGY support rests on documented paths only and is untested here.

## Licença

MIT, ver [LICENSE](LICENSE). Mudanças em [CHANGELOG.md](CHANGELOG.md).
