# Migrations do banco (Prisma)

O deploy aplica o schema **somente** por migrations versionadas:

```
npm start  →  prisma migrate deploy && node dist/server.js
```

`prisma db push --accept-data-loss` **não é mais usado** no start: ele forçava o banco ao `schema.prisma`
a cada inicialização e podia apagar colunas/dados sem aviso.

## Regras

1. Toda mudança no `schema.prisma` vem acompanhada de uma pasta em `backend/prisma/migrations/<AAAAMMDDHHMMSS>_<nome>/migration.sql`.
2. Prefira SQL idempotente (`IF NOT EXISTS`, `IF EXISTS`, `DO $$ ... EXCEPTION WHEN duplicate_object`), como nas migrations recentes.
3. Antes do PR, confirme que as migrations montam um banco vazio igual ao schema:

```bash
cd backend
DATABASE_URL=postgresql://USUARIO@localhost:5432/banco_vazio npx prisma migrate deploy
DATABASE_URL=postgresql://USUARIO@localhost:5432/banco_vazio npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code
```

O segundo comando deve terminar sem diferenças (código 0).

## Histórico do alinhamento (30/11/2026)

Até esta data, parte do schema existia apenas via `db push`. Duas migrations idempotentes fecharam essa lacuna:

- `20261019000000_baseline_tabelas_sem_migration`: 13 tabelas sem migration (`portal_impostos*`, `portal_comentarios`, `portal_historico`, `portal_notificacoes`, `portal_auditoria`, `anexos_nf`, `JobRole`, `CollectiveAgreement`, `WorkSchedule`, `EmployeeDocument`, `TimeAttendance`, `SalaryConfig`).
- `20261130120000_alinhamento_schema_db_push`: colunas, índices e FKs de Guincho, RH, Financeiro e SaaS.

Em produção (já alinhada pelo `db push`) ambas não alteram dados; em banco novo permitem montar o schema completo.
