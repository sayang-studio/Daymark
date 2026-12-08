# @daymark/db

Daymark's database: the Drizzle schema, its migrations (`drizzle/`) and every query, on SQLite.
Queries for decks, events and images are scoped to the signed-in person's membership and role
(`src/members.ts`); someone who isn't a member gets nothing back.

## Public surface

- `@daymark/db`: the `Db` type and the queries (decks, members, users, library, tokens, views,
  guest books, moderation, reminders, webhooks and the rest), from `src/index.ts`. It runs
  anywhere: it imports no driver.
- `@daymark/db/sqlite`: opens a database file with `better-sqlite3` on Node and runs the
  migrations (`src/client.ts`).
- `@daymark/db/durable`: the same database inside a Cloudflare Durable Object (`src/durable.ts`),
  with the migrations bundled into `src/bundled-migrations.ts`.

## Changing the schema

Change `src/schema.ts`, then `pnpm --filter @daymark/db generate` writes the Drizzle migration and
rebundles the migrations for Workers. `pnpm db:check` at the root fails when a schema change has
no migration.

## Testing

```sh
pnpm --filter @daymark/db test    # Vitest on in-memory SQLite, including migrations on older data
pnpm --filter @daymark/db check   # tsc
```
