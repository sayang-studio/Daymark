// M33: photos from guests. Two switches, both off by default; only people signed in add them,
// through a session; each is re-encoded without its metadata, stored in the deck maker's folder
// (their quota) and waits for an owner; deleting one deletes its files.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { GuestPhotoPage, GuestPost, MemberDeck } from '@daymark/core';
import type { Db, User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { folderStore, type ObjectStore } from '@daymark/storage';
import { prepareImage } from '@daymark/storage/sharp';
import sharp from 'sharp';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth, type Auth } from './auth';
import { MAX_PHOTOS_WAITING } from './guestphotos';
import { joining } from './test-accounts';

const BASE = new URL('http://localhost:3000');
const SECRET = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';
/** 5 December 2026, noon in Copenhagen. */
const NOW = Date.parse('2026-12-05T11:00:00Z');

type Who = User & { cookie: string };

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let dir: string;
let store: ObjectStore;
let clock = NOW;
let admin: Who;
let ana: Who;
let ben: Who;
let cy: Who;
let deckId = '';
let lakeId = '';
let picnicId = '';
let surpriseId = '';
let photo: Uint8Array;

async function call<T>(
  path: string,
  init: { method?: string; json?: unknown; cookie?: string; token?: string; body?: FormData } = {},
) {
  const headers: Record<string, string> = {};
  if (!init.token) headers.origin = BASE.origin;
  if (init.cookie) headers.cookie = init.cookie;
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  const res = await app.request(path, {
    method: init.method ?? 'GET',
    headers,
    ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
    ...(init.body ? { body: init.body } : {}),
  });
  const text = await res.text();
  const json = text.startsWith('{') || text.startsWith('[');
  return { status: res.status, body: (json ? JSON.parse(text) : null) as T, raw: text };
}

async function signUp(email: string, name: string): Promise<Who> {
  const via = await joining(auth, db, email, name, PASSWORD);
  const res = await app.request(via.path, {
    method: 'POST',
    headers: { origin: BASE.origin, 'content-type': 'application/json' },
    body: JSON.stringify(via.json),
  });
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .find((c) => c.startsWith('daymark.session_token='));
  if (!cookie) throw new Error(`Sign-up failed: ${String(res.status)}`);
  const me = (await call<User>('/api/me', { cookie })).body;
  return { ...me, cookie };
}

const settings = (patch: Record<string, unknown>) =>
  call('/api/settings', { method: 'PATCH', cookie: admin.cookie, json: patch });
const deckPatch = (who: Who, patch: Record<string, unknown>) =>
  call<MemberDeck>(`/api/decks/${deckId}`, { method: 'PATCH', cookie: who.cookie, json: patch });
const deck = async () =>
  (await call<MemberDeck>(`/api/decks/${deckId}`, { cookie: ana.cookie })).body;
const page = (who: Who, moment = lakeId, cookie = who.cookie) =>
  call<GuestPhotoPage>(`/api/guest-photos/${deckId}/${moment}`, { cookie });
function add(
  who: Pick<Who, 'cookie'> | null,
  { moment = lakeId, caption = '', bytes = photo, token = '' } = {},
) {
  const form = new FormData();
  form.set('file', new File([bytes as Uint8Array<ArrayBuffer>], 'photo.jpg'));
  if (caption) form.set('caption', caption);
  return call<GuestPost>(`/api/guest-photos/${deckId}/${moment}`, {
    method: 'POST',
    ...(who ? { cookie: who.cookie } : {}),
    ...(token ? { token } : {}),
    body: form,
  });
}
const decide = (who: Who, id: string, status: string) =>
  call<GuestPost>(`/api/decks/${deckId}/guestbook/${id}`, {
    method: 'PATCH',
    cookie: who.cookie,
    json: { status },
  });
const files = (key: string) => store.list(key);

async function openPhotos(moments: string[] | null = null) {
  expect((await settings({ guestPhotos: true })).status).toBe(200);
  expect((await deckPatch(ana, { guestPhotos: { on: true, moments } })).status).toBe(200);
}

beforeEach(async () => {
  clock = NOW;
  ({ db, close } = openDatabase({ path: ':memory:' }));
  dir = mkdtempSync(join(tmpdir(), 'daymark-guestphotos-'));
  store = folderStore(dir);
  auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode: 'multi-user', rateLimit: false });
  app = createApp({
    db,
    auth,
    baseUrl: BASE,
    mode: 'multi-user',
    now: () => clock,
    store,
    prepareImage,
  });
  admin = await signUp('root@example.com', 'Root');
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
  cy = await signUp('cy@example.com', 'Cy');
  const made = await call<MemberDeck>('/api/decks', {
    method: 'POST',
    cookie: ana.cookie,
    json: {
      name: 'Summer',
      events: [
        {
          headline: 'Lake house weekend',
          localDateTime: '2026-12-24T18:00',
          timeZone: 'Europe/Copenhagen',
        },
        { headline: 'Picnic', localDateTime: '2026-12-28T12:00', timeZone: 'Europe/Copenhagen' },
        {
          headline: 'Trip to Lisbon',
          localDateTime: '2027-02-14T09:00',
          timeZone: 'Europe/Lisbon',
          reveal: { localDateTime: '2026-12-18T07:00', timeZone: 'Europe/Copenhagen' },
        },
      ],
    },
  });
  deckId = made.body.id;
  const id = (headline: string) => made.body.events.find((e) => e.headline === headline)?.id ?? '';
  lakeId = id('Lake house weekend');
  picnicId = id('Picnic');
  surpriseId = id('Trip to Lisbon');
  expect((await deckPatch(ana, { access: 'link' })).status).toBe(200);
  // A photograph with a camera's metadata and where it was taken (fictional).
  photo = new Uint8Array(
    await sharp({ create: { width: 40, height: 30, channels: 3, background: '#c08060' } })
      .jpeg()
      .withExif({
        IFD0: { Make: 'Fictional Camera', Artist: 'Someone' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '55/1 40/1 0/1' },
      })
      .toBuffer(),
  );
});
afterEach(() => {
  close();
  rmSync(dir, { recursive: true, force: true });
});

describe('a photo whose row can’t be saved (M46)', () => {
  it('leaves no files behind in its maker’s folder', async () => {
    await openPhotos();
    db.run(
      sql`create trigger refuse before insert on guest_posts begin select raise(abort, 'full'); end`,
    );
    expect((await add(ben)).status).toBe(500);
    expect(await files(`uploads/${ana.id}`)).toEqual([]);
  });
});

describe('switches', () => {
  it('takes nothing until the instance and the deck both allow it', async () => {
    expect((await add(ben)).status).toBe(404);
    expect((await page(ben)).status).toBe(404);
    // The deck's owners can't open it while the instance doesn't allow photos from guests.
    expect((await deckPatch(ana, { guestPhotos: { on: true, moments: null } })).status).toBe(400);
    expect((await settings({ guestPhotos: true })).status).toBe(200);
    expect((await add(ben)).status).toBe(404);
    // Only the deck's owners turn it on.
    expect((await deckPatch(cy, { guestPhotos: { on: true, moments: null } })).status).toBe(404);
    expect((await deckPatch(ana, { guestPhotos: { on: true, moments: null } })).status).toBe(200);
    expect((await page(ben)).body).toMatchObject({
      deck: { name: 'Summer', ref: deckId },
      moment: { id: lakeId, headline: 'Lake house weekend' },
      photos: [],
      left: 30,
    });
    // Turning the instance's switch off closes every deck's at once.
    await settings({ guestPhotos: false });
    expect((await add(ben)).status).toBe(404);
    expect((await call<{ guestPhotos: boolean }>('/api/instance')).body.guestPhotos).toBe(false);
  });

  it('takes photos only on the moments the deck chose, and never on a covered one', async () => {
    await openPhotos([picnicId, surpriseId]);
    expect((await add(ben)).status).toBe(404);
    expect((await add(ben, { moment: picnicId })).status).toBe(201);
    // A covered moment (M25) answers like a missing one until its reveal.
    expect((await add(ben, { moment: surpriseId })).status).toBe(404);
    expect((await page(ben, surpriseId)).status).toBe(404);
  });

  it('shows “Add photos” on the deck page for the moments that take them', async () => {
    const html = async () => (await call(`/d/${deckId}`)).raw;
    expect(await html()).not.toContain('data-guest-photos');
    await openPhotos([picnicId, surpriseId]);
    const shown = await html();
    expect(shown).toContain(`data-base="/app/guest-photos/${deckId}/"`);
    // In the deck's order: the lake takes none, the picnic does, the covered trip gives nothing away.
    const ids = /data-ids="([^"]*)"/.exec(shown)?.[1]?.split(' ');
    expect(ids).toHaveLength(3);
    expect(ids?.filter(Boolean)).toEqual([picnicId]);
    expect(shown).not.toContain(surpriseId);
    expect((await call(`/d/${deckId}?kiosk`)).raw).not.toContain('data-guest-photos');
  });

  it('needs someone signed in, with a session', async () => {
    await openPhotos();
    expect((await add(null)).status).toBe(401);
    const made = await call<{ secret: string }>('/api/tokens', {
      method: 'POST',
      cookie: ben.cookie,
      json: { name: 'Script', scope: 'write', expiresInDays: null },
    });
    expect((await add(null, { token: made.body.secret })).status).toBe(403);
  });

  it('lets nobody add to a deck they can’t open, until a password deck is unlocked', async () => {
    await openPhotos();
    await deckPatch(ana, { access: 'private' });
    expect((await add(ben)).status).toBe(404);
    await deckPatch(ana, { access: 'password', password: 'sesame123' });
    expect((await add(ben)).status).toBe(404);
    const form = new FormData();
    form.set('password', 'sesame123');
    const unlocked = await app.request(`/d/${deckId}`, {
      method: 'POST',
      headers: { origin: BASE.origin },
      body: form,
    });
    const cookies = unlocked.headers.getSetCookie();
    // The unlock reaches the deck's pages and the guest routes under /api, and nothing else.
    expect(cookies.map((c) => /Path=([^;]+)/.exec(c)?.[1]).sort()).toEqual([
      '/api/guest-photos/',
      '/api/guestbook/',
      '/api/reports',
      '/d/',
    ]);
    const unlock = cookies[0]?.split(';')[0] ?? '';
    expect((await add({ cookie: `${ben.cookie}; ${unlock}` })).status).toBe(201);
  });
});

describe('uploads', () => {
  it('re-encodes a photo without its metadata, in the deck maker’s folder, waiting', async () => {
    await openPhotos();
    const made = await add(ben, { caption: '  Sunset from the jetty  ' });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({
      kind: 'photo',
      status: 'pending',
      text: 'Sunset from the jetty',
      photo: { width: 40, height: 30 },
    });
    const key = made.body.photo?.key ?? '';
    expect(key).toMatch(new RegExp(`^uploads/${ana.id}/[0-9a-f-]{36}$`));
    const stored = await files(key);
    expect(stored.length).toBeGreaterThan(0);
    for (const file of stored) {
      expect(file.endsWith('.webp')).toBe(true);
      const stored = await store.get(file);
      const meta = await sharp(stored?.body ?? new Uint8Array()).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.exif).toBeUndefined();
    }
    // Its uploader sees it waiting; it isn't on the moment yet.
    expect((await page(ben)).body).toMatchObject({
      photos: [expect.objectContaining({ id: made.body.id, status: 'pending' })],
      left: 29,
    });
    expect((await page(cy)).body.photos).toEqual([]);
    expect((await deck()).events.find((e) => e.id === lakeId)?.images).toEqual([]);
  });

  it('takes a phone-sized photo, and refuses one over 20 MB', async () => {
    await openPhotos();
    // Noise barely compresses, so this is a JPEG of several megabytes, as a phone's camera makes.
    const width = 2000;
    const height = 1500;
    const noise = new Uint8Array(width * height * 3);
    for (let i = 0; i < noise.length; i += 65_536) {
      crypto.getRandomValues(noise.subarray(i, Math.min(i + 65_536, noise.length)));
    }
    const large = new Uint8Array(
      await sharp(noise, { raw: { width, height, channels: 3 } })
        .jpeg({ quality: 100 })
        .toBuffer(),
    );
    expect(large.byteLength).toBeGreaterThan(3 * 1024 * 1024);
    expect((await add(ben, { bytes: large })).status).toBe(201);
    const tooLarge = new Uint8Array(21 * 1024 * 1024);
    expect((await add(ben, { bytes: tooLarge })).status).toBe(413);
  });

  it('refuses what isn’t a photo, and a caption that is too long', async () => {
    await openPhotos();
    expect((await add(ben, { bytes: new TextEncoder().encode('hello') })).status).toBe(415);
    expect((await add(ben, { caption: 'x'.repeat(201) })).status).toBe(400);
    expect(await store.list(`uploads/${ana.id}`)).toEqual([]);
  });

  it('keeps no more than ten waiting per person', async () => {
    await openPhotos();
    for (let i = 0; i < MAX_PHOTOS_WAITING; i++) expect((await add(ben)).status).toBe(201);
    const refused = await add(ben);
    expect(refused.status).toBe(429);
    expect(refused.body).toMatchObject({ code: 'waiting' });
    expect((await add(cy)).status).toBe(201);
  });

  it('counts against the deck maker’s quota', async () => {
    await openPhotos();
    await settings({ quotas: { storageMb: null, decks: null, photos: 1, videos: null } });
    expect((await add(ben)).status).toBe(201);
    const refused = await add(cy);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: 'quota' });
    expect((await call('/api/account/usage', { cookie: ana.cookie })).body).toMatchObject({
      usage: { photos: 1 },
    });
    expect((await call('/api/account/usage', { cookie: ben.cookie })).body).toMatchObject({
      usage: { photos: 0 },
    });
  });

  it('lets its uploader take a waiting photo back, files and all', async () => {
    await openPhotos();
    const made = (await add(ben)).body;
    const key = made.photo?.key ?? '';
    const remove = (who: Who) =>
      call(`/api/guest-photos/${deckId}/photos/${made.id}`, {
        method: 'DELETE',
        cookie: who.cookie,
      });
    expect((await remove(cy)).status).toBe(404);
    expect((await remove(ana)).status).toBe(404);
    expect((await remove(ben)).status).toBe(204);
    expect(await files(key)).toEqual([]);
  });
});

describe('approval', () => {
  it('adds an approved photo to the moment, and its uploader can’t take it back', async () => {
    await openPhotos();
    const made = (await add(ben, { caption: 'The jetty' })).body;
    expect((await decide(ben, made.id, 'approved')).status).toBe(404);
    expect((await decide(ana, made.id, 'hidden')).status).toBe(400);
    expect((await decide(ana, made.id, 'approved')).body).toMatchObject({ status: 'approved' });
    const lake = (await deck()).events.find((e) => e.id === lakeId);
    expect(lake?.images).toEqual([
      expect.objectContaining({
        source: { kind: 'upload', key: made.photo?.key },
        alt: 'The jetty',
      }),
    ]);
    // The deck shows it to visitors now.
    expect((await call(`/d/${deckId}`)).raw).toContain(made.photo?.key ?? '-');
    const taken = await call(`/api/guest-photos/${deckId}/photos/${made.id}`, {
      method: 'DELETE',
      cookie: ben.cookie,
    });
    expect(taken.status).toBe(409);
  });

  it('adds a photo to the memory’s album once the day is over', async () => {
    await openPhotos();
    const made = (await add(ben)).body;
    clock = Date.parse('2026-12-26T12:00:00Z');
    expect((await decide(ana, made.id, 'approved')).status).toBe(200);
    const lake = (await deck()).events.find((e) => e.id === lakeId);
    expect(lake?.images).toEqual([]);
    expect(lake?.memory?.images).toEqual([
      expect.objectContaining({ source: { kind: 'upload', key: made.photo?.key } }),
    ]);
  });

  it('deletes a rejected photo’s files, and takes an approved one off the moment', async () => {
    await openPhotos();
    const waiting = (await add(ben)).body;
    const approved = (await add(cy)).body;
    await decide(ana, approved.id, 'approved');
    for (const post of [waiting, approved]) {
      const removed = await call(`/api/decks/${deckId}/guestbook/${post.id}`, {
        method: 'DELETE',
        cookie: ana.cookie,
      });
      expect(removed.status).toBe(204);
      expect(await files(post.photo?.key ?? '')).toEqual([]);
    }
    expect((await deck()).events.find((e) => e.id === lakeId)?.images).toEqual([]);
  });

  it('keeps the files a copy of the deck still shows', async () => {
    await openPhotos();
    const made = (await add(ben)).body;
    await decide(ana, made.id, 'approved');
    const copy = await call<MemberDeck>(`/api/decks/${deckId}/duplicate`, {
      method: 'POST',
      cookie: ana.cookie,
    });
    expect(copy.status).toBe(201);
    // The copy takes no photos from guests until its owner asks for them again.
    expect(copy.body.guestPhotos).toBeUndefined();
    expect(
      (
        await call(`/api/guest-photos/${copy.body.id}/${copy.body.events[0]?.id ?? ''}`, {
          cookie: ben.cookie,
        })
      ).status,
    ).toBe(404);
    await call(`/api/decks/${deckId}/guestbook/${made.id}`, {
      method: 'DELETE',
      cookie: ana.cookie,
    });
    expect(
      (await call(`/api/decks/${deckId}`, { method: 'DELETE', cookie: ana.cookie })).status,
    ).toBe(204);
    expect((await files(made.photo?.key ?? '')).length).toBeGreaterThan(0);
  });

  it('deletes guests’ photos with the deck', async () => {
    await openPhotos();
    const made = (await add(ben)).body;
    await decide(ana, made.id, 'approved');
    const waiting = (await add(cy)).body;
    expect(
      (await call(`/api/decks/${deckId}`, { method: 'DELETE', cookie: ana.cookie })).status,
    ).toBe(204);
    expect(await files(made.photo?.key ?? '')).toEqual([]);
    expect(await files(waiting.photo?.key ?? '')).toEqual([]);
  });
});
