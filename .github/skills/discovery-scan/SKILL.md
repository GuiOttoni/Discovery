---
name: discovery-scan
description: Escaneia cada repositório com segurança: roda a varredura de segredos (gitleaks se instalado, senão detector embutido) ANTES de qualquer conteúdo ir ao modelo e extrai fatos estruturados com evidência arquivo:linha (dependências, portas, imagens, k8s, filas/tópicos, rotas HTTP, conexões sem credenciais, clientes de banco), com um subagente por repo em paralelo limitado. Use na fase 2 do Discovery, ou quando o usuário pedir "escaneia os repos", "extrai dependências e filas", "tem segredo vazado aqui?".
---

# Fase 2: scan

Dois estágios por repositório. O estágio A é script puro; o estágio B é opcional e feito pelo subagente `repo-scanner`.

## A. Gate de segredos e fatos (script)

Para cada repo confirmado no inventário (use o mesmo `--base`/`--out`):

```bash
S=".github/skills/discovery/scripts/discovery.mjs"
node "$S" secrets-precheck "<repo>" --out "<saida>"      # grava secrets/<repo>.json: só arquivo:linha e tipo
node "$S" facts "<repo>" --out "<saida>"                  # grava facts/<repo>.json
```

- `secrets-precheck` usa `gitleaks` se estiver no PATH (união com o detector embutido) e relata qual usou em `tool`. Sem `gitleaks`, só o embutido: ele pega padrões conhecidos (AWS, chaves privadas, tokens GitHub/Slack/Stripe, JWT, `user:senha@` em URL, `Password=` em string de conexão, atribuições `senha = "..."`), **não** entropia genérica. Diga isso ao usuário.
- `facts` já consome esse relatório: linhas sinalizadas viram `[REDACTED]`, `.env`/`*.pem`/`*.key` nunca são lidos, e strings de conexão perdem usuário/senha (`credentialsRedacted: true`).
- No modo **somente-metadados** (padrão da config) o `facts` omite `snippet`. Só use `--snippets` se a política de dados permitir.
- Se `secrets-precheck` achar algo, **avise o usuário** (arquivo:linha e tipo, jamais o valor), recomende rotacionar e não abra esses arquivos.
- Nunca imprima, cole ou resuma um valor de segredo, nem "só os primeiros caracteres".

Cada fato: `{kind, file, line, unit, ...}`. Tipos: `manifest`, `dependency`, `client`, `project-ref`, `port`, `image`, `compose-service`, `depends-on`, `k8s-resource`, `ingress-backend`, `env-ref`, `url`, `connection`, `queue` (`role`: publish/consume/declare/reference), `route`, `api-spec`, `infra-resource`.

## B. Subagente por repo (opcional, só se houver o que interpretar)

Quando o usuário quer mais que o extrator (resumir propósito do serviço, domínio, como roda), dispare um subagente `repo-scanner` por repo, **no máximo `paralelismo` por vez** (config, padrão 3), em um único bloco de chamadas por lote. Dê a cada um: caminho do repo, caminho de `facts/<repo>.json` e de `secrets/<repo>.json`, o modo de dados, e o formato de saída abaixo. Não rode `npm install` nem builds nos repos escaneados.

Saída de cada subagente: `<saida>/facts/<repo>.notes.md` com bullets, cada um terminando em `` `repo/arquivo:linha` `` (e trecho quando o modo permitir) ou marcado INFERIDO/NÃO CONFIRMADO. Nada de afirmar relação entre serviços que não esteja em `facts`.

## Conferência

Rode `verify-evidence` nas notas (`--root <base>`). Se reprovar, o subagente corrige; não "arredonde" a evidência.

## Limites do extrator

Regex por linha, não parser: chamadas multi-linha, nomes de fila vindos de constantes em outro arquivo ou de configuração externa, rotas montadas dinamicamente e DI de HttpClient por nome **não** são pegos. Isso aparece como `unresolved` no grafo ou simplesmente como ausência; ausência de fato não prova ausência de relação.
