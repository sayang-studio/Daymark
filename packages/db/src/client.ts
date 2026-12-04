import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import Database from 'better-sqlite3';
import { sql } from 'drizzle-orm';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';

import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema>;

/** Where the migrations are: beside the sources, or given by a bundled server. */
const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');

export type OpenOptions = {
  /** A file path, or `:memory:` for tests. */
  path: string;
  migrationsFolder?: string;
};

/**
 * Opens the database, creating its folder, and brings it up to the latest schema. One connection
 * per process: SQLite serialises writes, and better-sqlite3 is synchronous.
 */
export function openDatabase({ path, migrationsFolder = MIGRATIONS }: OpenOptions): {
  db: Db;
  close: () => void;
} {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder });
  return { db, close: () => sqlite.close() };
}

/** Throws if the database can't answer; for the health check. */
export function ping(db: Db): void {
  db.run(sql`select 1`);
}
