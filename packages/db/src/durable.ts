// The database on Cloudflare: a Durable Object's own SQLite, which is synchronous like
// better-sqlite3, so the same queries and transactions run unchanged.
import { drizzle } from 'drizzle-orm/durable-sqlite';
import { migrate } from 'drizzle-orm/durable-sqlite/migrator';

import { MIGRATIONS } from './bundled-migrations';
import type { Db } from './db';
import * as schema from './schema';

export type { Db } from './db';

/** A Durable Object's `ctx.storage`, typed by Drizzle so this package needs no Workers types. */
export type DurableStorage = Parameters<typeof drizzle>[0];

/** Opens the Durable Object's database and brings it up to the latest schema. */
export async function openDurableDatabase(storage: DurableStorage): Promise<Db> {
  const db = drizzle(storage, { schema });
  await migrate(db, MIGRATIONS);
  return db;
}
