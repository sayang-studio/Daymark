// Opens a database file on Node with better-sqlite3 and runs the migrations.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';

import type { Db } from './db';
import * as schema from './schema';

export type { Db } from './db';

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
  /** A consistent copy of the whole database file, taken in one read; for backups. */
  serialize: () => Uint8Array;
} {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  const node = drizzle(sqlite, { schema });
  migrate(node, { migrationsFolder });
  const db: Db = node;
  return { db, close: () => sqlite.close(), serialize: () => new Uint8Array(sqlite.serialize()) };
}
