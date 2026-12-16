# Formato de schema aceito por `discovery.mjs er`

Dois formatos, detectados automaticamente.

## Simples (recomendado quando você mesmo monta o JSON a partir do MCP)

```json
{
  "tables": [
    { "name": "users",  "columns": [ { "name": "id", "type": "uuid", "pk": true } ] },
    { "name": "orders", "columns": [
        { "name": "id", "type": "uuid", "pk": true },
        { "name": "user_id", "type": "uuid", "fk": "users.id", "nullable": false },
        { "name": "code", "type": "text", "unique": true }
    ] }
  ]
}
```

`fk` é `tabela.coluna` (tabela pode ter schema: `public.users.id`). `nullable` padrão é `true`; FK anulável vira `|o--o{` no Mermaid, obrigatória vira `||--o{`.

## tbls (JSON de `tbls out -t json`)

Lê `tables[].columns[]{name,type,nullable}`, `tables[].constraints[]{type,columns,referenced_table,referenced_columns}` e `relations[]{table,columns,parent_table,parent_columns}`. **NÃO VERIFICADO contra a documentação atual do tbls**: o conversor foi testado apenas com um JSON escrito a mão neste formato; se seu dump divergir, converta para o formato simples.

Saída: `erDiagram` com atributos `tipo nome PK|FK|UK` e uma relação por FK cuja tabela-pai exista no dump (FK para tabela ausente é ignorada em silêncio).
