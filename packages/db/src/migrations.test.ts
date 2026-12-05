import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import Database from 'better-sqlite3';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MIGRATIONS as BUNDLED } from './bundled-migrations';
import { openDatabase } from './client';
import { getDeck, listDecks, updateEvent } from './decks';
import { listLibrary } from './library';
import { getUser } from './users';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');

type Journal = { entries: { idx: number; tag: string }[] };

/** A copy of the migrations folder holding only the first `n` migrations. */
function firstMigrations(dir: string, n: number): string {
  const folder = join(dir, `migrations-${n}`);
  cpSync(MIGRATIONS, folder, { recursive: true });
  const path = join(folder, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(path, 'utf8')) as Journal;
  journal.entries = journal.entries.slice(0, n);
  writeFileSync(path, JSON.stringify(journal));
  return folder;
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'daymark-migrations-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('migrations', () => {
  it('0001_auth keeps the users and decks made under 0000_initial', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 1) }).close();

    const raw = new Database(path);
    raw
      .prepare('insert into users (id, email, name, role, created_at) values (?, ?, ?, ?, ?)')
      .run('u1', 'ana@example.com', 'Ana', 'admin', 1_700_000_000_000);
    raw
      .prepare(
        `insert into decks (id, owner_id, position, name, enabled, show_on_dashboard, access,
           order_mode, theme, created_at, updated_at)
         values ('d1', 'u1', 0, 'Winter', 1, 1, 'private', 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    expect(getUser(db, 'u1')).toEqual({
      id: 'u1',
      email: 'ana@example.com',
      name: 'Ana',
      role: 'admin',
    });
    expect(listDecks(db, 'u1').map((d) => d.name)).toEqual(['Winter']);
    expect(getDeck(db, 'u1', 'd1')?.name).toBe('Winter');
    const row = db.get(sql`select email_verified, updated_at from users where id = 'u1'`);
    expect(row).toEqual({ email_verified: 0, updated_at: 1_700_000_000_000 });
    close();
  });

  it('0002_library adds the library and keeps the decks made under 0001_auth', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 2) }).close();
    const raw = new Database(path);
    raw
      .prepare('insert into users (id, email, name, role, created_at) values (?, ?, ?, ?, ?)')
      .run('u1', 'ana@example.com', 'Ana', 'owner', 1);
    raw
      .prepare(
        `insert into decks (id, owner_id, position, name, enabled, show_on_dashboard, access,
           order_mode, theme, created_at, updated_at)
         values ('d1', 'u1', 0, 'Winter', 1, 1, 'private', 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    expect(getDeck(db, 'u1', 'd1')?.name).toBe('Winter');
    expect(listLibrary(db)).toEqual([]);
    close();
  });
});

describe('0003_repeat', () => {
  it('keeps the moments made under 0002_library, each happening once', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 3) }).close();
    const raw = new Database(path);
    raw
      .prepare('insert into users (id, email, name, role, created_at) values (?, ?, ?, ?, ?)')
      .run('u1', 'ana@example.com', 'Ana', 'admin', 1);
    raw
      .prepare(
        `insert into decks (id, owner_id, position, name, enabled, show_on_dashboard, access,
           order_mode, theme, created_at, updated_at)
         values ('d1', 'u1', 0, 'Winter', 1, 1, 'link', 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into events (id, deck_id, position, local_date_time, time_zone, headline, visible)
         values ('e1', 'd1', 0, '2027-01-01T00:00', 'Europe/Copenhagen', 'New year', 1)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    const before = getDeck(db, 'u1', 'd1')?.events[0];
    expect(before).toMatchObject({ id: 'e1', localDateTime: '2027-01-01T00:00' });
    expect(before && 'repeat' in before).toBe(false);
    updateEvent(db, 'u1', 'd1', 'e1', { repeat: { every: 'year', startYear: 1990 } });
    expect(getDeck(db, 'u1', 'd1')?.events[0]?.repeat).toEqual({ every: 'year', startYear: 1990 });
    updateEvent(db, 'u1', 'd1', 'e1', { repeat: null });
    expect(getDeck(db, 'u1', 'd1')?.events[0]?.repeat).toBeUndefined();
    close();
  });
});

describe('bundled migrations', () => {
  it('match the files in drizzle/, so the Durable Object migrates like Node does', () => {
    const folder = join(import.meta.dirname, '..', 'drizzle');
    const journal = JSON.parse(readFileSync(join(folder, 'meta', '_journal.json'), 'utf8')) as {
      entries: { idx: number; tag: string }[];
    };
    expect(BUNDLED.journal.entries.map((e) => e.tag)).toEqual(journal.entries.map((e) => e.tag));
    for (const entry of journal.entries) {
      const key = `m${String(entry.idx).padStart(4, '0')}` as keyof typeof BUNDLED.migrations;
      expect(BUNDLED.migrations[key], entry.tag).toBe(
        readFileSync(join(folder, `${entry.tag}.sql`), 'utf8'),
      );
    }
  });
});
