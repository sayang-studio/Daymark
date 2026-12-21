// M54: the Worker's backups: a database dump the Node server can open, and photographs copied,
// kept for 30 days after they leave, and put back when a restored database shows them again.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { createDeck, createUser, listDecks, type Db } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { folderStore, type ObjectStore } from '@daymark/storage';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { dumpDatabase, runCloudBackup, type SqlRun } from './cf-backup';

const NOW = Date.parse('2027-01-10T03:00:00Z');
const DAY = 86_400_000;

let dir: string;
let db: Db;
let close: () => void;
let run: SqlRun;
let media: ObjectStore;
let target: ObjectStore;
let owner: string;

function runner(sqlite: Database.Database): SqlRun {
  return (query) => {
    const statement = sqlite.prepare(query);
    return {
      columns: statement.columns().map((c) => c.name),
      rows: statement.raw().iterate() as Iterable<unknown[]>,
    };
  };
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'daymark-cf-backup-'));
  const opened = openDatabase({ path: join(dir, 'live.db') });
  db = opened.db;
  close = opened.close;
  run = runner((db as unknown as { $client: Database.Database }).$client);
  media = folderStore(join(dir, 'media'));
  target = folderStore(join(dir, 'backup'));
  owner = createUser(db, { email: 'ada@example.com', name: 'Ada', role: 'user' }).id;
  createDeck(db, owner, { name: 'Harbour days' });
  await media.put(`uploads/${owner}/p1/640.webp`, new Uint8Array([1, 2]), 'image/webp');
  await media.put(`uploads/${owner}/p1/1280.webp`, new Uint8Array([3]), 'image/webp');
});

afterEach(() => {
  close();
  rmSync(dir, { recursive: true, force: true });
});

const none = () => new Set<string>();

describe('dumpDatabase', () => {
  it('makes SQL that a fresh database file loads and the Node server opens', () => {
    const sql = dumpDatabase(run);
    expect(sql).toContain('INSERT INTO "decks"');
    expect(sql).not.toContain('_cf_');
    const path = join(dir, 'restored.db');
    const fresh = new Database(path);
    fresh.exec(sql);
    fresh.close();
    const restored = openDatabase({ path });
    expect(listDecks(restored.db, owner).map((d) => d.name)).toEqual(['Harbour days']);
    restored.close();
  });

  it('writes quotes, nulls and bytes back as they were', () => {
    const sqlite = new Database(':memory:');
    sqlite.exec('CREATE TABLE t (a TEXT, b BLOB, c INTEGER, d REAL)');
    sqlite
      .prepare('INSERT INTO t VALUES (?, ?, ?, ?)')
      .run("it's", Buffer.from([0, 255]), null, 1.5);
    const copy = new Database(':memory:');
    copy.exec(dumpDatabase(runner(sqlite)));
    expect(copy.prepare('SELECT a, hex(b) AS b, c, d FROM t').get()).toEqual({
      a: "it's",
      b: '00FF',
      c: null,
      d: 1.5,
    });
  });
});

describe('runCloudBackup', () => {
  it('writes a gzipped dump and copies each photograph once', async () => {
    const first = await runCloudBackup({ run, media, target, now: NOW, inUse: none });
    expect(first.database.key).toBe('db/20270110T030000Z.sql.gz');
    const dump = await target.get(first.database.key);
    expect(gunzipSync(dump?.body ?? new Uint8Array()).toString()).toContain('Harbour days');
    expect(first.copied).toBe(2);
    expect((await target.get(`media/uploads/${owner}/p1/640.webp`))?.body).toEqual(
      new Uint8Array([1, 2]),
    );
    const second = await runCloudBackup({ run, media, target, now: NOW + DAY, inUse: none });
    expect(second.copied).toBe(0);
    expect(second.photographs).toBe(2);
  });

  it('copies at most maxCopies a run and says how many wait', async () => {
    const first = await runCloudBackup({ run, media, target, now: NOW, inUse: none, maxCopies: 1 });
    expect([first.copied, first.pending]).toEqual([1, 1]);
    const next = await runCloudBackup({
      run,
      media,
      target,
      now: NOW + 1,
      inUse: none,
      maxCopies: 1,
    });
    expect([next.copied, next.pending, next.photographs]).toEqual([1, 0, 2]);
  });

  it('keeps a deleted photograph for 30 days, then deletes it', async () => {
    await runCloudBackup({ run, media, target, now: NOW, inUse: none });
    await media.delete([`uploads/${owner}/p1/640.webp`, `uploads/${owner}/p1/1280.webp`]);
    await runCloudBackup({ run, media, target, now: NOW + DAY, inUse: none });
    await runCloudBackup({ run, media, target, now: NOW + 30 * DAY, inUse: none });
    expect(await target.get(`media/uploads/${owner}/p1/640.webp`)).not.toBeNull();
    const late = await runCloudBackup({ run, media, target, now: NOW + 31 * DAY, inUse: none });
    expect(late.removed).toBeGreaterThanOrEqual(2);
    expect(await target.get(`media/uploads/${owner}/p1/640.webp`)).toBeNull();
  });

  it('deletes dumps older than 30 days and nothing else under db/', async () => {
    await runCloudBackup({ run, media, target, now: NOW, inUse: none });
    await target.put('db/notes.txt', new Uint8Array([1]), 'text/plain');
    await runCloudBackup({ run, media, target, now: NOW + 31 * DAY, inUse: none });
    const left = (await target.list('db')).sort();
    expect(left).toEqual(['db/20270210T030000Z.sql.gz', 'db/notes.txt']);
  });

  it('puts back photographs the database shows that the media bucket lost', async () => {
    await runCloudBackup({ run, media, target, now: NOW, inUse: none });
    await media.delete([`uploads/${owner}/p1/640.webp`, `uploads/${owner}/p1/1280.webp`]);
    const shown = (folders: string[]) =>
      new Set(folders.filter((f) => f === `uploads/${owner}/p1`));
    const result = await runCloudBackup({ run, media, target, now: NOW + DAY, inUse: shown });
    expect(result.restored).toBe(2);
    expect((await media.get(`uploads/${owner}/p1/640.webp`))?.body).toEqual(new Uint8Array([1, 2]));
  });
});
