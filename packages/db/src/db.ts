// The Db type every query takes, on any SQLite driver.
import { sql } from 'drizzle-orm';
import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';

import type * as schema from './schema';

/**
 * A synchronous SQLite database with Daymark's schema: better-sqlite3 on Node, or a Durable
 * Object's own SQLite on Cloudflare. The queries are written once against this.
 */
export type Db = BaseSQLiteDatabase<'sync', unknown, typeof schema>;

/** Throws if the database can't answer; for the health check. */
export function ping(db: Db): void {
  db.run(sql`select 1`);
}
