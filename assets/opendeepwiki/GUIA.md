# OpenDeepWiki (opcional) — guia

Fonte: README do projeto em `https://github.com/AIDotNet/OpenDeepWiki`, lido em 2026-12-12 (via download do `README.md` da branch `main`). Nada foi executado.
Legenda: **FATO (README)** = está no README; **NÃO VERIFICADO** = não consegui confirmar.

## O que é (FATO, README)

Transforma repositórios Git, ZIPs ou diretórios locais em uma base de conhecimento pesquisável: gera README/overview/catálogo/páginas por IA, publica um site Next.js, e expõe chat, embed e endpoints MCP por repositório. Licença MIT. Backend ASP.NET Core (.NET 10), frontend Next.js 16, banco SQLite (padrão) ou PostgreSQL.

## Por que é opcional aqui

- Serve para **leitura humana**. O pacote do Discovery (`CONTEXT.md`, `index.json`, `graph.json`) é a fonte para o dev e o Claude; o OpenDeepWiki não alimenta nem substitui nada disso.
- Ele **chama um LLM com o código dos repos** para gerar as páginas (FATO, README: exige ao menos uma chave de LLM). Só use se a política de dados permitir enviar código àquele provedor. Isto contradiz o modo `somente-metadados`.
- Gera conteúdo próprio por IA, sem a regra de evidência `arquivo:linha` do Discovery. Trate como complemento, não como verdade.

## Passos (FATO, README) e lacunas

1. Clonar o repositório e editar o `compose.yaml` dele: no mínimo `JWT_SECRET_KEY` e as credenciais de LLM (variáveis `CHAT_*`, `WIKI_CATALOG_*`, `WIKI_CONTENT_*`). **FATO (README).**
2. `docker compose up -d --build`. **FATO (README).** O README não cita imagem pré-construída; se existe uma publicada: **NÃO VERIFICADO**.
3. Web em `http://localhost:3000`; health do backend em `http://localhost:8080/health`. **FATO (README).**
4. Há um usuário administrador semeado com credenciais padrão documentadas no README; **troque a senha e o segredo JWT antes de qualquer uso real** (o README manda). Não repito as credenciais aqui de propósito.
5. Importar repos: Git URL, ZIP ou "approved local directories". **Como aprovar um diretório local e qual caminho o container enxerga: NÃO VERIFICADO.** O override deste plugin monta a pasta dos repos como somente leitura em `/discovery-repos` apenas como ponto de partida.
6. MCP: endpoints `/api/mcp` e `/api/mcp/{owner}/{repo}` (**FATO, README**). Isso permitiria o Claude consultar a wiki; **não é necessário** para o Discovery.
7. Banco PostgreSQL em vez de SQLite: o README mostra `compose.pgsql.yaml` e as variáveis `Database__Type`/`ConnectionStrings__Default` (**FATO**). Não necessário para uso individual.

## Usando o override deste plugin

```bash
git clone https://github.com/AIDotNet/OpenDeepWiki.git && cd OpenDeepWiki
export JWT_SECRET_KEY="$(openssl rand -base64 48)"
export LLM_ENDPOINT=<provedor aprovado> LLM_MODEL=<modelo> LLM_API_KEY=<via secret manager>
export DISCOVERY_REPOS_DIR=<pasta dos repos>
docker compose -f compose.yaml -f <plugin>/assets/opendeepwiki/docker-compose.yml up -d --build
```

Se o `up` falhar, **não insista**: o nome do serviço (`opendeepwiki`) e as variáveis do override vêm do README e podem não bater com o `compose.yaml` real (**NÃO VERIFICADO**). Abra o `compose.yaml` do projeto e ajuste o override.

## Alternativas já pesquisadas (não embutidas)

DeepWiki-Open (suporta Ollama para LLM local, segundo a pesquisa prévia; sem MCP) e leitura direta de `docs/` do Discovery em qualquer visualizador de Markdown/Mermaid. A visualização própria do Discovery é o `index.html` gerado por `discovery.mjs viewer` (veja o README); o OpenDeepWiki fica como segunda visão, opcional.
