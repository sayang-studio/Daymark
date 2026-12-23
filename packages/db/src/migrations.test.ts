// Tests that every migration runs on data in the schema before it.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import Database from 'better-sqlite3';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MIGRATIONS as BUNDLED } from './bundled-migrations';
import { takeAttempt } from './attempts';
import { openDatabase } from './client';
import { discoverableDecks, getDeck, listDecks, updateDeck, updateEvent } from './decks';
import { addLibraryImage, deleteCollection, listCollections, listLibrary } from './library';
import {
  claimInvite,
  countInviteMail,
  createInvite,
  findOpenInvite,
  uncountInviteMail,
} from './invites';
import { authenticateToken, listTokens } from './tokens';
import { getUser, listUsers } from './users';
import { unlockedOf } from './unlock';
import { clearSecondStep, keepOpenSessions, recoveryCodesLeft, secondStepOf } from './second-step';
import { approveUser, emailConfirmed, joinStateOf, markJoining, signInAccounts } from './sign-up';
import { deckViewDays, recordView, viewTotals } from './views';
import { listWebhooks } from './webhooks';
import { addVisitorReminder, memberReminders, setDeckReminders } from './reminders';
import { addReport, reportQueue, reportSummaryOn } from './moderation';
import { addGuestPost, deckGuestBook, publicGuestBook } from './guestbook';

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
      disabled: false,
    });
    expect(listDecks(db, 'u1').map((d) => d.name)).toEqual(['Winter']);
    expect(getDeck(db, 'u1', 'd1')?.name).toBe('Winter');
    // 0018_social counts everyone who was already here as confirmed.
    const row = db.get(sql`select email_verified, updated_at from users where id = 'u1'`);
    expect(row).toEqual({ email_verified: 1, updated_at: 1_700_000_000_000 });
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

describe('0004_users', () => {
  it('keeps the people and decks made under 0003_repeat, and dates their last sign-in', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 4) }).close();
    const raw = new Database(path);
    const user = raw.prepare(
      `insert into users (id, email, name, role, banned, created_at, updated_at)
       values (?, ?, ?, ?, ?, ?, ?)`,
    );
    user.run('u1', 'ana@example.com', 'Ana', 'admin', 0, 1, 1);
    user.run('u2', 'ben@example.com', 'Ben', 'user', 1, 2, 2);
    raw
      .prepare(
        `insert into sessions (id, user_id, token, expires_at, created_at, updated_at)
         values (?, 'u1', ?, 9999999999999, ?, 0)`,
      )
      .run('s1', 't1', 1_800_000_000_000);
    raw
      .prepare(
        `insert into sessions (id, user_id, token, expires_at, created_at, updated_at)
         values (?, 'u1', ?, 9999999999999, ?, 0)`,
      )
      .run('s2', 't2', 1_800_000_500_000);
    raw
      .prepare(
        `insert into decks (id, owner_id, position, name, enabled, show_on_dashboard, access,
           order_mode, theme, created_at, updated_at)
         values ('d1', 'u1', 0, 'Winter', 1, 1, 'link', 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    expect(getDeck(db, 'u1', 'd1')?.name).toBe('Winter');
    expect(
      listUsers(db).map((u) => [u.email, u.decks, u.disabled, u.lastSignInAt?.getTime() ?? null]),
    ).toEqual([
      ['ana@example.com', 1, false, 1_800_000_500_000],
      ['ben@example.com', 0, true, null],
    ]);
    const now = new Date();
    const later = new Date(now.getTime() + 60_000);
    createInvite(db, {
      tokenHash: 'h',
      email: null,
      role: 'user',
      createdBy: 'u1',
      expiresAt: later,
    });
    expect(findOpenInvite(db, 'h', now)).not.toBeNull();
    expect(claimInvite(db, 'h', now)).not.toBeNull();
    expect(claimInvite(db, 'h', now)).toBeNull();
    close();
  });
});

describe('0005_views', () => {
  it('keeps the decks made under 0004_users and starts every one at no views', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 5) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'admin', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into decks (id, owner_id, position, name, enabled, show_on_dashboard, access,
           order_mode, theme, created_at, updated_at)
         values ('d1', 'u1', 0, 'Winter', 1, 1, 'link', 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    expect(getDeck(db, 'u1', 'd1')?.name).toBe('Winter');
    expect(viewTotals(db, 'u1', '2027-01-01', '2027-01-31')).toEqual({});
    recordView(db, 'd1', '2027-01-02');
    expect(deckViewDays(db, 'u1', 'd1', ['2027-01-02'])).toEqual([{ day: '2027-01-02', views: 1 }]);
    close();
  });
});

describe('0007_shared', () => {
  it('makes each deck’s maker its owner member, keeping their order, events and webhooks', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 7) }).close();
    const raw = new Database(path);
    for (const [id, email, role] of [
      ['u1', 'ana@example.com', 'admin'],
      ['u2', 'ben@example.com', 'user'],
    ]) {
      raw
        .prepare(
          `insert into users (id, email, name, role, banned, created_at, updated_at)
           values (?, ?, 'Someone', ?, 0, 1, 1)`,
        )
        .run(id, email, role);
    }
    const deck = raw.prepare(
      `insert into decks (id, owner_id, position, name, enabled, show_on_dashboard, access,
         order_mode, theme, created_at, updated_at)
       values (?, ?, ?, ?, 1, 1, 'link', 'chronological', '{}', 1, 1)`,
    );
    deck.run('d1', 'u1', 1, 'Winter');
    deck.run('d2', 'u1', 0, 'Spring');
    deck.run('d3', 'u2', 0, 'Summer');
    raw
      .prepare(
        `insert into events (id, deck_id, position, local_date_time, time_zone, headline, visible)
         values ('e1', 'd1', 0, '2027-01-01T00:00', 'Europe/Copenhagen', 'Snow', 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into webhooks (deck_id, url, secret, created_at, checked_at)
         values ('d1', 'https://hooks.example.com/a', 's', 1, 1)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    expect(listDecks(db, 'u1').map((d) => [d.name, d.membership.role])).toEqual([
      ['Spring', 'owner'],
      ['Winter', 'owner'],
    ]);
    expect(listDecks(db, 'u2').map((d) => d.name)).toEqual(['Summer']);
    expect(getDeck(db, 'u2', 'd1')).toBeNull();
    expect(getDeck(db, 'u1', 'd1')?.events[0]?.version).toBe(1);
    expect(updateEvent(db, 'u1', 'd1', 'e1', { headline: 'More snow', version: 1 })?.version).toBe(
      2,
    );
    expect(listWebhooks(db).map((w) => [w.deck.id, w.ownerRole])).toEqual([['d1', 'admin']]);
    close();
  });
});

describe('0008_reveals', () => {
  it('keeps the moments made under 0007_shared, each one shown at once', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 8) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'admin', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into decks (id, owner_id, name, enabled, show_on_dashboard, access, order_mode,
           theme, created_at, updated_at)
         values ('d1', 'u1', 'Advent', 1, 1, 'link', 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into deck_members (deck_id, user_id, role, position, created_at)
         values ('d1', 'u1', 'owner', 0, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into events (id, deck_id, position, local_date_time, time_zone, repeat, headline,
           visible, version)
         values ('e1', 'd1', 0, '2026-12-06T07:00', 'Europe/Copenhagen', null, 'Door 6', 1, 3)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    const before = getDeck(db, 'u1', 'd1')?.events[0];
    expect(before).toMatchObject({ id: 'e1', headline: 'Door 6', version: 3 });
    expect(before && 'reveal' in before).toBe(false);
    const reveal = { localDateTime: '2026-12-06T07:00', timeZone: 'Europe/Copenhagen' };
    updateEvent(db, 'u1', 'd1', 'e1', { reveal });
    expect(getDeck(db, 'u1', 'd1')?.events[0]?.reveal).toEqual(reveal);
    updateEvent(db, 'u1', 'd1', 'e1', { reveal: null });
    expect(getDeck(db, 'u1', 'd1')?.events[0]?.reveal).toBeUndefined();
    close();
  });
});

describe('0009_after', () => {
  it('keeps the decks, moments and photographs made under 0008_reveals, none of them memories', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 9) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'user', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into decks (id, owner_id, name, enabled, show_on_dashboard, access, order_mode,
           theme, created_at, updated_at)
         values ('d1', 'u1', 'Lisbon', 1, 1, 'link', 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into deck_members (deck_id, user_id, role, position, created_at)
         values ('d1', 'u1', 'owner', 0, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into events (id, deck_id, position, local_date_time, time_zone, headline, visible)
         values ('e1', 'd1', 0, '2026-10-25T08:00', 'Europe/Lisbon', 'Lift off', 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into images (id, event_id, position, source)
         values ('i1', 'e1', 0, '{"kind":"url","url":"https://images.example.com/a.jpg"}')`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    const deck = getDeck(db, 'u1', 'd1');
    expect(deck).toMatchObject({ afterDay: 'keep', name: 'Lisbon' });
    expect(deck?.archived).toBeUndefined();
    expect(deck?.events[0]?.images).toHaveLength(1);
    expect(deck?.events[0]?.memory).toBeUndefined();
    const saved = updateEvent(db, 'u1', 'd1', 'e1', { memory: { note: 'Gold', images: [] } });
    expect(saved?.memory).toEqual({ note: 'Gold', images: [] });
    expect(saved?.images).toHaveLength(1);
    close();
  });
});

describe('0011_discoverable', () => {
  it('keeps the decks made under 0010_reminders, none of them open to search engines', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 11) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'admin', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into decks (id, owner_id, name, slug, enabled, show_on_dashboard, access,
           order_mode, theme, created_at, updated_at)
         values ('d1', 'u1', 'Harbour Lights', 'harbour', 1, 1, 'link', 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into deck_members (deck_id, user_id, role, position, created_at)
         values ('d1', 'u1', 'owner', 0, 1)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    expect(getDeck(db, 'u1', 'd1')).toMatchObject({
      name: 'Harbour Lights',
      slug: 'harbour',
      access: 'link',
      discoverable: false,
    });
    expect(discoverableDecks(db)).toEqual([]);
    updateDeck(db, 'u1', 'd1', { discoverable: true });
    expect(discoverableDecks(db).map((d) => d.id)).toEqual(['d1']);
    close();
  });
});

describe('0012_kiosk', () => {
  it('gives the decks made under 0011_discoverable a minute per moment on a TV', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 12) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'admin', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into decks (id, owner_id, name, slug, enabled, show_on_dashboard, access,
           discoverable, order_mode, theme, created_at, updated_at)
         values ('d1', 'u1', 'Harbour Lights', 'harbour', 1, 1, 'link', 1, 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into deck_members (deck_id, user_id, role, position, created_at)
         values ('d1', 'u1', 'owner', 0, 1)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    expect(getDeck(db, 'u1', 'd1')).toMatchObject({
      name: 'Harbour Lights',
      discoverable: true,
      kioskSeconds: 60,
    });
    expect(updateDeck(db, 'u1', 'd1', { kioskSeconds: 15 })?.kioskSeconds).toBe(15);
    close();
  });
});

describe('0013_video', () => {
  it('keeps the photographs saved under 0012_kiosk as stills, and can save a video', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 13) }).close();
    const raw = new Database(path);
    for (const statement of [
      `insert into users (id, email, name, role, banned, created_at, updated_at)
       values ('u1', 'ana@example.com', 'Ana', 'admin', 0, 1, 1)`,
      `insert into decks (id, owner_id, name, slug, enabled, show_on_dashboard, access,
         order_mode, theme, created_at, updated_at)
       values ('d1', 'u1', 'Summer', null, 1, 1, 'link', 'chronological', '{}', 1, 1)`,
      `insert into deck_members (deck_id, user_id, role, position, created_at)
       values ('d1', 'u1', 'owner', 0, 1)`,
      `insert into events (id, deck_id, position, local_date_time, time_zone, headline, visible)
       values ('e1', 'd1', 0, '2027-07-01T09:00', 'Europe/Copenhagen', 'Ferry', 1)`,
      `insert into images (id, event_id, position, source)
       values ('i1', 'e1', 0, '{"kind":"upload","key":"uploads/u1/a"}')`,
    ]) {
      raw.prepare(statement).run();
    }
    raw.close();

    const { db, close } = openDatabase({ path });
    const [still] = getDeck(db, 'u1', 'd1')?.events[0]?.images ?? [];
    expect(still?.source).toEqual({ kind: 'upload', key: 'uploads/u1/a' });
    expect(still?.video).toBeUndefined();
    const video = { kind: 'loop', seconds: 8, sizes: [960], formats: ['mp4'] } as const;
    const saved = updateEvent(db, 'u1', 'd1', 'e1', {
      images: [
        {
          source: { kind: 'upload', key: 'uploads/u1/a' },
          video: { ...video, sizes: [960], formats: ['mp4'] },
        },
        // Only an upload has a clip beside it.
        {
          source: { kind: 'url', url: 'https://images.example.com/b.jpg' },
          video: { ...video, sizes: [960], formats: ['mp4'] },
        },
      ],
    });
    expect(saved?.images[0]?.video).toEqual(video);
    expect(saved?.images[1]?.video).toBeUndefined();
    close();
  });
});

describe('0014_passkeys', () => {
  it('keeps the people and sessions made under 0013_video, none with a second step', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 14) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'admin', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into sessions (id, user_id, token, expires_at, created_at, updated_at)
         values ('s1', 'u1', 'tok', ?, 1, 1)`,
      )
      .run(Date.now() + 3_600_000);
    raw.close();

    const { db, close } = openDatabase({ path });
    expect(getUser(db, 'u1')).toMatchObject({ email: 'ana@example.com' });
    expect(secondStepOf(db, 'u1')).toEqual({ app: false, passkeys: 0 });
    expect(recoveryCodesLeft(db, 'u1')).toBeNull();
    expect(db.get<{ second_step: number }>(sql`select second_step from sessions`)).toEqual({
      second_step: 0,
    });
    keepOpenSessions(db, new Date());
    expect(db.get<{ second_step: number }>(sql`select second_step from sessions`)).toEqual({
      second_step: 1,
    });
    db.run(sql`insert into passkeys (id, public_key, user_id, credential_id, counter, device_type,
      backed_up) values ('p1', 'pk', 'u1', 'cred', 0, 'singleDevice', 0)`);
    db.run(sql`insert into two_factors (id, user_id, secret, backup_codes)
      values ('t1', 'u1', 'enc', '["h1:a","h1:b"]')`);
    db.run(sql`update users set two_factor_enabled = 1`);
    expect(secondStepOf(db, 'u1')).toEqual({ app: true, passkeys: 1 });
    expect(recoveryCodesLeft(db, 'u1')).toBe(2);
    expect(listUsers(db)[0]?.secondStep).toEqual({ app: true, passkeys: 1 });
    expect(clearSecondStep(db, 'u1')).toEqual({ app: true, passkeys: 1 });
    expect(secondStepOf(db, 'u1')).toEqual({ app: false, passkeys: 0 });
    // Deleting the account takes its passkeys and app with it.
    db.run(sql`insert into passkeys (id, public_key, user_id, credential_id, counter, device_type,
      backed_up) values ('p2', 'pk', 'u1', 'cred2', 0, 'singleDevice', 0)`);
    db.run(sql`delete from users`);
    expect(db.get<{ n: number }>(sql`select count(*) as n from passkeys`)).toEqual({ n: 0 });
    close();
  });
});

describe('0018_social', () => {
  it('counts everyone made under 0017 as confirmed and lets them in, as before', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 18) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, email_verified, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'admin', 0, 1, 1),
                ('u2', 'ben@example.com', 'Ben', 'user', 0, 2, 2)`,
      )
      .run();
    raw
      .prepare(
        `insert into accounts (id, user_id, account_id, provider_id, password, created_at, updated_at)
         values ('a1', 'u1', 'u1', 'credential', 'hash', 1, 1)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    for (const id of ['u1', 'u2']) {
      expect(joinStateOf(db, id)).toEqual({
        emailConfirmed: true,
        mustConfirmEmail: false,
        awaitingApproval: false,
      });
    }
    expect(signInAccounts(db, 'u1')).toEqual({ password: true, providers: [] });
    expect(listUsers(db).map((u) => [u.email, u.password, u.awaitingApproval])).toEqual([
      ['ana@example.com', true, false],
      ['ben@example.com', false, false],
    ]);
    // A later self sign-up waits for its link and an admin, each cleared once.
    markJoining(db, 'u2', { mustConfirmEmail: true, awaitingApproval: true });
    emailConfirmed(db, 'u2');
    expect(joinStateOf(db, 'u2')).toMatchObject({
      mustConfirmEmail: false,
      awaitingApproval: true,
    });
    expect(approveUser(db, 'u2')).toBe(true);
    expect(approveUser(db, 'u2')).toBe(false);
    close();
  });
});

describe('library_collections', () => {
  it('makes a collection of each name the images shared, keeping their order and decks', () => {
    // Found by name: the number changes when other milestones' migrations land first.
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'),
    ) as Journal;
    const at = journal.entries.findIndex((e) => e.tag.endsWith('_library_collections'));
    expect(at).toBeGreaterThan(0);
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, at) }).close();
    const raw = new Database(path);
    const insert = raw.prepare(
      `insert into library_images (id, key, collection, position, alt, focus_x, focus_y, width,
         height, created_at) values (?, ?, ?, ?, ?, ?, ?, 800, 600, ?)`,
    );
    insert.run('w2', 'library/w2', 'Winter', 1, 'Lights', null, null, 5);
    insert.run('w1', 'library/w1', 'Winter', 0, 'Snow', 0.25, 0.75, 4);
    insert.run('t1', 'library/t1', 'Travel', 0, null, null, null, 3);
    insert.run('a1', 'library/a1', 'Autumn leaves', 0, 'Leaves', null, null, 9);
    // Told apart by letter case only: one collection now, the capitalised name's images first.
    insert.run('a2', 'library/a2', 'autumn leaves', 0, 'Acorns', null, null, 10);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'admin', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into decks (id, owner_id, name, enabled, show_on_dashboard, access, order_mode,
           theme, created_at, updated_at)
         values ('d1', 'u1', 'Winter break', 1, 1, 'link', 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into deck_members (deck_id, user_id, role, position, created_at)
         values ('d1', 'u1', 'owner', 0, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into events (id, deck_id, position, local_date_time, time_zone, headline, visible)
         values ('e1', 'd1', 0, '2026-12-24T18:00', 'Europe/Oslo', 'Christmas Eve', 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into images (id, event_id, position, source)
         values ('i1', 'e1', 0, '{"kind":"library","key":"library/w1"}')`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    // The old library listed collections by name; that order is kept.
    const collections = listCollections(db);
    expect(collections.map((c) => [c.name, c.position, c.count, c.coverId])).toEqual([
      ['Autumn leaves', 0, 2, null],
      ['Travel', 1, 1, null],
      ['Winter', 2, 2, null],
    ]);
    expect(collections[2]?.cover?.key).toBe('library/w1');
    expect(collections.every((c) => /^[0-9a-f]{32}$/.test(c.id))).toBe(true);
    expect(listLibrary(db)).toEqual([
      {
        id: 'a1',
        key: 'library/a1',
        collectionId: collections[0]?.id,
        collection: 'Autumn leaves',
        alt: 'Leaves',
        width: 800,
        height: 600,
      },
      {
        id: 'a2',
        key: 'library/a2',
        collectionId: collections[0]?.id,
        collection: 'Autumn leaves',
        alt: 'Acorns',
        width: 800,
        height: 600,
      },
      {
        id: 't1',
        key: 'library/t1',
        collectionId: collections[1]?.id,
        collection: 'Travel',
        width: 800,
        height: 600,
      },
      {
        id: 'w1',
        key: 'library/w1',
        collectionId: collections[2]?.id,
        collection: 'Winter',
        alt: 'Snow',
        focus: { x: 0.25, y: 0.75 },
        width: 800,
        height: 600,
      },
      {
        id: 'w2',
        key: 'library/w2',
        collectionId: collections[2]?.id,
        collection: 'Winter',
        alt: 'Lights',
        width: 800,
        height: 600,
      },
    ]);
    // Decks point at the image, not its collection.
    expect(getDeck(db, 'u1', 'd1')?.events[0]?.images[0]?.source).toEqual({
      kind: 'library',
      key: 'library/w1',
    });
    // The foreign key holds: a collection with images can't simply go.
    expect(deleteCollection(db, collections[2]?.id ?? '')).toBe('not-empty');
    expect(() => db.run(sql`delete from library_collections`)).toThrow();
    expect(
      addLibraryImage(db, {
        key: 'library/w3',
        collectionId: collections[2]?.id ?? '',
        width: 1,
        height: 1,
      }),
    ).toMatchObject({ collection: 'Winter' });
    close();
  });
});

describe('0016_programme', () => {
  it('keeps the moments made under 0015_library_collections without a programme, and stores one', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 16) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'admin', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into decks (id, owner_id, name, slug, enabled, show_on_dashboard, access,
           discoverable, order_mode, theme, kiosk_seconds, created_at, updated_at)
         values ('d1', 'u1', 'Linden summer', null, 1, 1, 'link', 0, 'chronological', '{}', 60, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into deck_members (deck_id, user_id, role, position, created_at)
         values ('d1', 'u1', 'owner', 0, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into events (id, deck_id, position, local_date_time, time_zone, headline, visible)
         values ('e1', 'd1', 0, '2027-06-12T14:00', 'Europe/Copenhagen', 'The wedding', 1)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    const before = getDeck(db, 'u1', 'd1')?.events[0];
    expect(before?.headline).toBe('The wedding');
    expect(before).not.toHaveProperty('programme');
    const programme = {
      from: '10:00',
      items: [{ id: 'p1', time: '14:00', title: 'Ceremony', place: 'Linden Chapel' }],
    };
    expect(updateEvent(db, 'u1', 'd1', 'e1', { programme })?.programme).toEqual(programme);
    expect(getDeck(db, 'u1', 'd1')?.events[0]?.programme).toEqual(programme);
    expect(updateEvent(db, 'u1', 'd1', 'e1', { programme: null })).not.toHaveProperty('programme');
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

describe('0010_reminders', () => {
  it('adds reminders to decks, members and moments made under 0009_after', () => {
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, 10) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'user', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into decks (id, owner_id, name, enabled, show_on_dashboard, access, order_mode,
           theme, created_at, updated_at)
         values ('d1', 'u1', 'Winter', 1, 1, 'link', 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into deck_members (deck_id, user_id, role, position, created_at)
         values ('d1', 'u1', 'owner', 0, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into events (id, deck_id, position, local_date_time, time_zone, headline, visible, version)
         values ('e1', 'd1', 0, '2027-02-14T15:00', 'Europe/Copenhagen', 'Mira turns 7', 1, 3)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    expect(getDeck(db, 'u1', 'd1')?.events.map((e) => [e.headline, e.version])).toEqual([
      ['Mira turns 7', 3],
    ]);
    const now = new Date(1);
    expect(
      setDeckReminders(
        db,
        'u1',
        'd1',
        { offsets: ['week'], time: '09:00', mail: true, push: false },
        now,
      ),
    ).toBe(true);
    expect(memberReminders(db, 'u1', 'd1')?.deck?.offsets).toEqual(['week']);
    expect(
      addVisitorReminder(db, {
        deckId: 'd1',
        eventId: 'e1',
        offsets: ['day'],
        atTime: '09:00',
        target: { email: 'visitor@example.com' },
        confirmed: false,
        now,
      })?.eventId,
    ).toBe('e1');
    close();
  });
});

describe('moderation', () => {
  it('keeps decks and admins as they were, unheld and without a summary', () => {
    // Found by name: the number changes when other milestones' migrations land first.
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'),
    ) as Journal;
    const at = journal.entries.findIndex((e) => e.tag.endsWith('_moderation'));
    expect(at).toBeGreaterThan(0);
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, at) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'admin', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into decks (id, owner_id, name, enabled, show_on_dashboard, access, discoverable,
           order_mode, theme, created_at, updated_at)
         values ('d1', 'u1', 'Winter break', 1, 1, 'link', 1, 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into deck_members (deck_id, user_id, role, position, created_at)
         values ('d1', 'u1', 'owner', 0, 1)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    const deck = getDeck(db, 'u1', 'd1');
    expect(deck?.moderation).toBeUndefined();
    expect(deck?.discoverable).toBe(true);
    expect(discoverableDecks(db).map((d) => d.id)).toEqual(['d1']);
    expect(reportSummaryOn(db, 'u1')).toBe(false);
    expect(reportQueue(db, true)).toEqual([]);
    expect(
      addReport(db, {
        kind: 'deck',
        targetId: 'd1',
        deckId: 'd1',
        reporterId: 'u1',
        reason: 'spam',
        at: new Date(5),
      }),
    ).toBe('added');
    close();
  });
});

describe('guest book', () => {
  it('keeps decks and moments as they were, every guest book off and empty', () => {
    // Found by name: the number changes when other milestones' migrations land first.
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'),
    ) as Journal;
    const at = journal.entries.findIndex((e) => e.tag.endsWith('_guest_book'));
    expect(at).toBeGreaterThan(0);
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, at) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'user', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into decks (id, owner_id, name, enabled, show_on_dashboard, access,
           order_mode, theme, created_at, updated_at)
         values ('d1', 'u1', 'Summer', 1, 1, 'link', 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into deck_members (deck_id, user_id, role, position, created_at)
         values ('d1', 'u1', 'owner', 0, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into events (id, deck_id, position, local_date_time, time_zone, headline, visible)
         values ('e1', 'd1', 0, '2027-07-01T12:00', 'Europe/Copenhagen', 'Lake house', 1)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    const deck = getDeck(db, 'u1', 'd1');
    expect(deck?.guestBook).toBeUndefined();
    expect(deck?.events.map((e) => e.headline)).toEqual(['Lake house']);
    expect(publicGuestBook(db, 'd1', ['e1'], null).e1?.greetings).toEqual([]);
    addGuestPost(db, {
      kind: 'greeting',
      deckId: 'd1',
      eventId: 'e1',
      userId: 'u1',
      text: 'Hello',
      status: 'approved',
      at: new Date(5),
    });
    expect(publicGuestBook(db, 'd1', ['e1'], null).e1?.greetings).toHaveLength(1);
    close();
  });
});

describe('photos from guests', () => {
  it('keeps decks and greetings as they were, every deck taking no photos', () => {
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'),
    ) as Journal;
    const at = journal.entries.findIndex((e) => e.tag.endsWith('_guest_photos'));
    expect(at).toBeGreaterThan(0);
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, at) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'user', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into decks (id, owner_id, name, enabled, show_on_dashboard, access,
           order_mode, theme, guest_book, created_at, updated_at)
         values ('d1', 'u1', 'Summer', 1, 1, 'link', 'chronological', '{}',
           '{"on":true,"autoApprove":false}', 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into deck_members (deck_id, user_id, role, position, created_at)
         values ('d1', 'u1', 'owner', 0, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into events (id, deck_id, position, local_date_time, time_zone, headline, visible)
         values ('e1', 'd1', 0, '2027-07-01T12:00', 'Europe/Copenhagen', 'Lake house', 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into guest_posts (id, kind, deck_id, event_id, user_id, text, status, created_at)
         values ('g1', 'greeting', 'd1', 'e1', 'u1', 'Hello', 'approved', 5)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    const deck = getDeck(db, 'u1', 'd1');
    expect(deck?.guestPhotos).toBeUndefined();
    expect(deck?.guestBook).toEqual({ on: true, autoApprove: false });
    expect(deckGuestBook(db, 'd1').posts).toMatchObject([{ id: 'g1', text: 'Hello', photo: null }]);
    close();
  });
});

describe('deck photographs (M44)', () => {
  it('keeps decks and their moments’ photographs as they were, every deck without its own', () => {
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'),
    ) as Journal;
    const at = journal.entries.findIndex((e) => e.tag.endsWith('_deck_images'));
    expect(at).toBeGreaterThan(0);
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, at) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'user', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into decks (id, owner_id, name, enabled, show_on_dashboard, access,
           order_mode, theme, created_at, updated_at)
         values ('d1', 'u1', 'Summer', 1, 1, 'link', 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into deck_members (deck_id, user_id, role, position, created_at)
         values ('d1', 'u1', 'owner', 0, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into events (id, deck_id, position, local_date_time, time_zone, headline, visible)
         values ('e1', 'd1', 0, '2027-07-01T12:00', 'Europe/Copenhagen', 'Lake house', 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into images (id, event_id, position, source, album)
         values ('i1', 'e1', 0, '{"kind":"url","url":"https://example.com/lake.jpg"}', 0)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    const deck = getDeck(db, 'u1', 'd1');
    expect(deck?.images).toEqual([]);
    expect(deck?.events[0]?.images.map((i) => i.id)).toEqual(['i1']);
    const saved = updateDeck(db, 'u1', 'd1', {
      images: [{ source: { kind: 'url', url: 'https://example.com/sea.jpg' } }],
    });
    expect(saved?.images).toHaveLength(1);
    close();
  });
});

describe('deck versions (M45)', () => {
  it('starts every existing deck at version 1 and raises it on each change', () => {
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'),
    ) as Journal;
    const at = journal.entries.findIndex((e) => e.tag.endsWith('_deck_version'));
    expect(at).toBeGreaterThan(0);
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, at) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'user', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into decks (id, owner_id, name, enabled, show_on_dashboard, access,
           order_mode, theme, created_at, updated_at)
         values ('d1', 'u1', 'Summer', 1, 1, 'link', 'chronological', '{}', 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into deck_members (deck_id, user_id, role, position, created_at)
         values ('d1', 'u1', 'owner', 0, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into deck_images (id, deck_id, position, source)
         values ('i1', 'd1', 0, '{"kind":"url","url":"https://example.com/lake.jpg"}')`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    const deck = getDeck(db, 'u1', 'd1');
    expect(deck?.version).toBe(1);
    expect(deck?.images?.map((i) => i.id)).toEqual(['i1']);
    expect(updateDeck(db, 'u1', 'd1', { name: 'Summer 27', version: 1 })?.version).toBe(2);
    close();
  });
});

describe('the Android app’s sign-ins (M49)', () => {
  it('keeps every existing token as a personal one', () => {
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'),
    ) as Journal;
    const at = journal.entries.findIndex((e) => e.tag.endsWith('_app_sign_in'));
    expect(at).toBeGreaterThan(0);
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, at) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'user', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into api_tokens (id, user_id, name, scope, token_hash, prefix, created_at)
         values ('t1', 'u1', 'Kitchen frame', 'read', 'h1:abc', 'dmk_abcd', 1)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    expect(listTokens(db, 'u1')).toMatchObject([{ id: 't1', name: 'Kitchen frame' }]);
    expect(listTokens(db, 'u1')[0]?.app).toBeUndefined();
    const now = new Date();
    expect(authenticateToken(db, 'h1:abc', now)?.user.id).toBe('u1');
    // Using it never gives a personal token an end it didn't have.
    expect(listTokens(db, 'u1')[0]?.expiresAt).toBeNull();
    close();
  });
});

describe('the one-time unlock (M52)', () => {
  it('keeps every account, none of them unlocked', () => {
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'),
    ) as Journal;
    const at = journal.entries.findIndex((e) => e.tag.endsWith('_unlock'));
    expect(at).toBeGreaterThan(0);
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, at) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'user', 0, 1, 1)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    expect(getUser(db, 'u1')?.name).toBe('Ana');
    expect(unlockedOf(db, 'u1')).toBeNull();
    close();
  });
});

describe('the count of mailed invitations (M51)', () => {
  it('starts empty beside the accounts and invitations there were, and spans 24 hours', () => {
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'),
    ) as Journal;
    const at = journal.entries.findIndex((e) => e.tag.endsWith('_invite_mails'));
    expect(at).toBeGreaterThan(0);
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, at) }).close();
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'user', 0, 1, 1),
                ('u2', 'ben@example.com', 'Ben', 'user', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(
        `insert into invites (id, token_hash, role, created_by, created_at, expires_at)
         values ('i1', 'h1', 'user', 'u1', 1, 9000000000000)`,
      )
      .run();
    raw.close();

    const { db, close } = openDatabase({ path });
    expect(getUser(db, 'u1')?.name).toBe('Ana');
    expect(findOpenInvite(db, 'h1', new Date())?.id).toBe('i1');
    const hour = (h: number) => new Date(Date.UTC(2031, 5, 1, h));
    expect(countInviteMail(db, 'u1', 2, hour(0))).not.toBeNull();
    const second = countInviteMail(db, 'u1', 2, hour(20)) ?? '';
    expect(countInviteMail(db, 'u1', 2, hour(23))).toBeNull();
    expect(countInviteMail(db, 'u2', 2, hour(23))).not.toBeNull();
    // One taken back is free again; one leaves the count 24 hours after it went.
    uncountInviteMail(db, second);
    expect(countInviteMail(db, 'u1', 2, hour(23))).not.toBeNull();
    expect(countInviteMail(db, 'u1', 2, hour(23))).toBeNull();
    expect(countInviteMail(db, 'u1', 2, hour(24))).not.toBeNull();
    close();
  });
});

describe('the counts of tries and mails (M51)', () => {
  it('start empty beside the accounts and the count of invitations there were', () => {
    const journal = JSON.parse(
      readFileSync(join(MIGRATIONS, 'meta', '_journal.json'), 'utf8'),
    ) as Journal;
    const at = journal.entries.findIndex((e) => e.tag.endsWith('_attempts'));
    expect(at).toBeGreaterThan(0);
    const path = join(dir, 'daymark.db');
    openDatabase({ path, migrationsFolder: firstMigrations(dir, at) }).close();
    const now = new Date(Date.UTC(2031, 5, 1));
    const raw = new Database(path);
    raw
      .prepare(
        `insert into users (id, email, name, role, banned, created_at, updated_at)
         values ('u1', 'ana@example.com', 'Ana', 'user', 0, 1, 1)`,
      )
      .run();
    raw
      .prepare(`insert into invite_mails (id, user_id, sent_at) values ('m1', 'u1', ?)`)
      .run(now.getTime());
    raw.close();

    const { db, close } = openDatabase({ path });
    expect(getUser(db, 'u1')?.name).toBe('Ana');
    expect(countInviteMail(db, 'u1', 1, now)).toBeNull();
    const once = { limit: 1, windowMs: 1000, now };
    expect([takeAttempt(db, 'k', once), takeAttempt(db, 'k', once)]).toEqual([true, false]);
    close();
  });
});
