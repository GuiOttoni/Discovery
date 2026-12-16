# Metadados de banco: só estrutura

Princípio: o modelo precisa saber **o formato** dos dados, não os dados. Estas consultas retornam catálogo.

## Postgres (via dbhub, postgres-mcp ou equivalente, em modo somente leitura)

```sql
-- tabelas e colunas
select table_schema, table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema not in ('pg_catalog','information_schema') order by 1,2,ordinal_position;

-- PKs, UKs e FKs
select tc.table_schema, tc.table_name, tc.constraint_type, kcu.column_name,
       ccu.table_schema as ref_schema, ccu.table_name as ref_table, ccu.column_name as ref_column
from information_schema.table_constraints tc
join information_schema.key_column_usage kcu using (constraint_schema, constraint_name)
left join information_schema.constraint_column_usage ccu using (constraint_schema, constraint_name)
where tc.constraint_type in ('PRIMARY KEY','UNIQUE','FOREIGN KEY');

-- índices
select schemaname, tablename, indexname, indexdef from pg_indexes where schemaname not in ('pg_catalog','information_schema');

-- contagem aproximada (estatística, sem varrer a tabela)
select schemaname, relname, n_live_tup from pg_stat_user_tables order by n_live_tup desc;
```

Nota: `information_schema` só mostra objetos sobre os quais o login tem algum privilégio; um login sem `SELECT` pode ver tabelas "faltando". Prefira `pg_catalog` (`pg_class`, `pg_attribute`) se precisar enxergar tudo sem conceder leitura de dados.

## Role dedicada (exemplo; ajuste e revise com o DBA)

```sql
create role discovery_ro login password '<defina-fora-do-chat>' connection limit 2;
alter role discovery_ro set statement_timeout = '10s';
grant connect on database <banco> to discovery_ro;
grant usage on schema <schema> to discovery_ro;
grant select on all tables in schema <schema> to discovery_ro;   -- necessário só se quiser amostras; metadados não exigem
```

Aponte o MCP para a **réplica**. dbhub: `readonly = true` na configuração da fonte (conforme a documentação do projeto, **NÃO VERIFICADO aqui**); a própria doc o descreve como guardrail, não como fronteira de permissão.

## Outros bancos

- MongoDB (mongodb-mcp-server): ligar `--readOnly` / `MDB_MCP_READ_ONLY=true`; listar coleções e índices; inferir "schema" por amostragem **exige ler documentos**: só com consentimento e mascaramento.
- SQL Server / MySQL: equivalentes em `INFORMATION_SCHEMA` / `sys.*`; use o MCP que o usuário nomeou e confirme que o login é somente leitura.
