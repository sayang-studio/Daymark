// M38: reports from people signed in, the admins' queue and what they do about a report, the
// owners' notice, the daily summary and quotas. Owners never lose access, never learn who
// reported, and a covered moment (M25) never shows in a report or a summary.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Deck, ReportGroup } from '@daymark/core';
import type { Db, User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { folderStore, type ImagePreparer, type ObjectStore } from '@daymark/storage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth, type Auth } from './auth';
import type { Mail, Mailer } from './mail';
import { nextSummaryAt, sendReportSummaries } from './moderation';
import { joining } from './test-accounts';

const BASE = new URL('http://localhost:3000');
const SECRET_KEY = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';
const NOW = Date.parse('2026-12-05T11:00:00Z');
const DAY = 24 * 3600 * 1000;
/** Anything of the covered moment's own. */
const SECRET = /SECRET|2026-12-20/;

type Who = User & { cookie: string };

let db: Db;
let auth: Auth;
let close: () => void;
let app: ReturnType<typeof createApp>;
let clock = NOW;
let mails: Mail[];
let dir: string;
let store: ObjectStore;
let root: Who;
let ben: Who;
let cy: Who;
let dee: Who;
let deck: Deck;

const mailer: Mailer = {
  send(mail) {
    mails.push(mail);
    return Promise.resolve();
  },
};
/** Every photograph takes 600 kB, in one size. */
const prepareImage: ImagePreparer = () =>
  Promise.resolve({
    width: 800,
    height: 600,
    variants: [{ width: 640, body: new Uint8Array(600 * 1024) }],
  });

async function request(
  path: string,
  init: { method?: string; json?: unknown; cookie?: string; token?: string; body?: FormData } = {},
) {
  const headers: Record<string, string> = { origin: BASE.origin };
  if (init.cookie) headers.cookie = init.cookie;
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  return app.request(path, {
    method: init.method ?? 'GET',
    headers,
    ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
    ...(init.body ? { body: init.body } : {}),
  });
}
async function call(path: string, init: Parameters<typeof request>[1] = {}) {
  const res = await request(path, init);
  const text = await res.text();
  return { status: res.status, body: text ? (JSON.parse(text) as unknown) : null, text };
}
async function page(path: string, who: Who | null = null) {
  const res = await request(path, who ? { cookie: who.cookie } : {});
  return { status: res.status, body: await res.text() };
}
async function signUp(email: string, name: string): Promise<Who> {
  // The first account signs up; later ones are made as if invited (M35).
  const via = await joining(auth, db, email, name, PASSWORD);
  const res = await request(via.path, { method: 'POST', json: via.json });
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0] ?? '')
    .find((c) => c.startsWith('daymark.session_token='));
  if (!cookie) throw new Error(`Sign-up failed: ${String(res.status)}`);
  const me = (await (await request('/api/me', { cookie })).json()) as User;
  return { ...me, cookie };
}
const report = (who: Who, target: string, reason = 'spam', note?: string) =>
  call('/api/reports', {
    method: 'POST',
    cookie: who.cookie,
    json: { kind: 'deck', target, reason, ...(note ? { note } : {}) },
  });
const queue = async () =>
  (await call('/api/admin/reports', { cookie: root.cookie })).body as {
    open: ReportGroup[];
    held: { id: string; action: string }[];
    summary: boolean;
    mail: boolean;
  };
const act = (target: string, action: string, who: Who = root) =>
  call(`/api/admin/reports/deck/${target}`, {
    method: 'POST',
    cookie: who.cookie,
    json: { action },
  });
const settings = (json: unknown) =>
  call('/api/settings', { method: 'PATCH', cookie: root.cookie, json });
async function upload(who: Who) {
  const form = new FormData();
  form.set('file', new File([new Uint8Array(10)], 'a.jpg', { type: 'image/jpeg' }));
  return call('/api/images', { method: 'POST', cookie: who.cookie, body: form });
}

beforeEach(async () => {
  clock = NOW;
  mails = [];
  ({ db, close } = openDatabase({ path: ':memory:' }));
  dir = mkdtempSync(join(tmpdir(), 'daymark-moderation-'));
  store = folderStore(dir);
  auth = createAuth({
    db,
    baseUrl: BASE,
    secret: SECRET_KEY,
    mode: 'multi-user',
    rateLimit: false,
  });
  app = createApp({
    db,
    auth,
    baseUrl: BASE,
    mode: 'multi-user',
    now: () => clock,
    mailer,
    store,
    prepareImage,
  });
  root = await signUp('root@example.com', 'Root');
  await settings({ discoverableDecks: true });
  ben = await signUp('ben@example.com', 'Ben');
  cy = await signUp('cy@example.com', 'Cy');
  dee = await signUp('dee@example.com', 'Dee');
  const made = await call('/api/decks', {
    method: 'POST',
    cookie: ben.cookie,
    json: {
      name: 'Win a cruise',
      events: [
        {
          localDateTime: '2026-12-20T09:40',
          timeZone: 'Europe/Copenhagen',
          reveal: { localDateTime: '2026-12-18T07:00', timeZone: 'Europe/Copenhagen' },
          eyebrow: 'SECRET-EYEBROW',
          headline: 'SECRET-HEADLINE',
        },
        { localDateTime: '2027-01-10T19:00', timeZone: 'Europe/Copenhagen', headline: 'Sail' },
      ],
    },
  });
  deck = (
    await call(`/api/decks/${(made.body as Deck).id}`, {
      method: 'PATCH',
      cookie: ben.cookie,
      json: { access: 'link', slug: 'cruise', discoverable: true },
    })
  ).body as Deck;
});
afterEach(() => {
  close();
  rmSync(dir, { recursive: true, force: true });
});

describe('the report link', () => {
  it('shows visitors of a deck shared by link, not its members or a TV', async () => {
    expect((await page('/d/cruise')).body).toContain('href="/app/report/cruise"');
    expect((await page(`/d/cruise/${deck.events[1]?.id ?? ''}`)).body).toContain(
      'aria-label="Report this deck"',
    );
    expect((await page('/d/cruise', cy)).body).toContain('/app/report/cruise');
    expect((await page('/d/cruise', ben)).body).not.toContain('/app/report/');
    expect((await page('/d/cruise?kiosk')).body).not.toContain('/app/report/');
  });
});

describe('reporting a deck', () => {
  it('needs a person signed in, never a token', async () => {
    const anonymous = await call('/api/reports', {
      method: 'POST',
      json: { kind: 'deck', target: 'cruise', reason: 'spam' },
    });
    expect(anonymous.status).toBe(401);
    const token = await call('/api/tokens', {
      method: 'POST',
      cookie: cy.cookie,
      json: { name: 'Script', scope: 'write', expiresInDays: null },
    });
    const secret = (token.body as { secret: string }).secret;
    expect(token.status).toBe(201);
    const scripted = await call('/api/reports', {
      method: 'POST',
      token: secret,
      json: { kind: 'deck', target: 'cruise', reason: 'spam' },
    });
    expect(scripted.status).toBe(403);
  });

  it('takes one report per person, and tells the form whether they did', async () => {
    expect((await call('/api/reports/deck/cruise', { cookie: cy.cookie })).body).toEqual({
      name: 'Win a cruise',
      ref: 'cruise',
      member: false,
      reported: false,
    });
    expect((await report(cy, 'cruise', 'spam', 'Asks for card details')).status).toBe(201);
    const again = await report(cy, deck.id, 'abuse');
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ code: 'reported' });
    expect((await call('/api/reports/deck/cruise', { cookie: cy.cookie })).body).toMatchObject({
      reported: true,
    });
    expect((await report(dee, 'cruise', 'abuse')).status).toBe(201);
  });

  it('answers 404 for a deck visitors can’t open, and 409 to its members', async () => {
    const own = await report(ben, 'cruise');
    expect(own.status).toBe(409);
    expect(own.body).toMatchObject({ code: 'member' });
    await call(`/api/decks/${deck.id}`, {
      method: 'PATCH',
      cookie: ben.cookie,
      json: { access: 'private' },
    });
    expect((await report(cy, 'cruise')).status).toBe(404);
    expect((await call('/api/reports/deck/cruise', { cookie: cy.cookie })).status).toBe(404);
    expect((await report(cy, 'no-such-deck')).status).toBe(404);
    // A deck's id is no greeting (M32, guestbook.test.ts); photographs come with M33.
    const notAGreeting = await call('/api/reports', {
      method: 'POST',
      cookie: cy.cookie,
      json: { kind: 'greeting', target: deck.id, reason: 'spam' },
    });
    expect(notAGreeting.status).toBe(404);
    const later = await call('/api/reports', {
      method: 'POST',
      cookie: cy.cookie,
      json: { kind: 'photo', target: deck.id, reason: 'spam' },
    });
    expect(later.status).toBe(400);
  });
});

describe('the admins’ queue', () => {
  it('is for admins only, grouped by deck, and never shows a covered moment', async () => {
    await report(cy, 'cruise', 'spam', 'Asks for card details');
    await report(dee, 'cruise', 'abuse');
    expect((await call('/api/admin/reports', { cookie: ben.cookie })).status).toBe(404);
    const res = await call('/api/admin/reports', { cookie: root.cookie });
    expect(res.text).not.toMatch(SECRET);
    const { open, mail } = await queue();
    expect(mail).toBe(true);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      kind: 'deck',
      targetId: deck.id,
      count: 2,
      reasons: { spam: 1, abuse: 1 },
      deck: { name: 'Win a cruise', ref: 'cruise', inSearch: true, maker: { name: 'Ben' } },
    });
    expect(open[0]?.notes.map((n) => [n.note, n.by])).toEqual([['Asks for card details', 'Cy']]);
    expect((await act(deck.id, 'dismiss', ben)).status).toBe(404);
  });

  it('dismisses reports without touching the deck or telling anyone', async () => {
    await report(cy, 'cruise');
    expect((await act(deck.id, 'dismiss')).status).toBe(204);
    expect((await queue()).open).toEqual([]);
    expect((await page('/d/cruise')).status).toBe(200);
    expect(mails).toEqual([]);
  });

  it('takes a deck out of search results; its owners can’t list it again, and are told', async () => {
    expect((await page('/sitemap.xml')).body).toContain('/d/cruise');
    await report(cy, 'cruise', 'spam', 'Cy wrote this');
    expect((await act(deck.id, 'unlist')).status).toBe(204);
    expect((await page('/sitemap.xml')).body).not.toContain('/d/cruise');
    expect((await page('/d/cruise')).status).toBe(200);
    const relist = await call(`/api/decks/${deck.id}`, {
      method: 'PATCH',
      cookie: ben.cookie,
      json: { discoverable: true },
    });
    expect(relist.status).toBe(409);
    expect(relist.body).toMatchObject({ code: 'held' });
    // The owner still has everything, and sees why.
    const own = await call(`/api/decks/${deck.id}`, { cookie: ben.cookie });
    expect(own.status).toBe(200);
    expect((own.body as Deck).moderation).toMatchObject({ action: 'unlisted', reasons: ['spam'] });
    expect(mails.map((m) => m.to)).toEqual(['ben@example.com']);
    const told = mails[0];
    expect(told?.text).toContain('out of search results');
    expect(told?.text).toContain('Spam or a scam');
    // Never who reported, nor what they wrote.
    expect(JSON.stringify(told)).not.toMatch(/Cy|cy@example.com/);
    expect((await queue()).held.map((h) => [h.id, h.action])).toEqual([[deck.id, 'unlisted']]);
  });

  it('disables a deck for visitors while its owners keep it, and lets it go again', async () => {
    await report(cy, 'cruise', 'abuse');
    expect((await act(deck.id, 'disable')).status).toBe(204);
    expect((await page('/d/cruise')).status).toBe(404);
    expect((await page('/d/cruise', cy)).status).toBe(404);
    const own = await page('/d/cruise', ben);
    expect(own.status).toBe(200);
    expect(own.body).toContain('an admin disabled it after reports');
    expect((await call(`/api/decks/${deck.id}`, { cookie: ben.cookie })).status).toBe(200);
    const enable = await call(`/api/decks/${deck.id}`, {
      method: 'PATCH',
      cookie: ben.cookie,
      json: { enabled: true },
    });
    expect(enable.status).toBe(409);
    // Editing the words is still theirs.
    const rename = await call(`/api/decks/${deck.id}`, {
      method: 'PATCH',
      cookie: ben.cookie,
      json: { name: 'A cruise' },
    });
    expect(rename.status).toBe(200);
    expect(mails[0]?.text).toContain('disabled');

    expect(
      (await call(`/api/admin/held/${deck.id}/release`, { method: 'POST', cookie: ben.cookie }))
        .status,
    ).toBe(404);
    const release = await call(`/api/admin/held/${deck.id}/release`, {
      method: 'POST',
      cookie: root.cookie,
    });
    expect(release.status).toBe(204);
    // A second tab's stale queue doesn't hold it again, or mail its owners twice.
    const told = mails.length;
    expect((await act(deck.id, 'disable')).status).toBe(409);
    expect(mails).toHaveLength(told);
    expect((await page('/d/cruise')).status).toBe(200);
    expect((await queue()).held).toEqual([]);
    expect(mails.at(-1)?.subject).toContain('shared again');
  });

  it('disables the account of whoever made the deck, but never the admin’s own', async () => {
    await report(cy, 'cruise');
    expect((await act(deck.id, 'ban')).status).toBe(204);
    expect((await page('/d/cruise')).status).toBe(404);
    expect((await call('/api/decks', { cookie: ben.cookie })).status).toBe(401);
    expect((await queue()).open).toEqual([]);

    const mine = await call('/api/decks', {
      method: 'POST',
      cookie: root.cookie,
      json: { name: 'Root’s deck' },
    });
    const id = (mine.body as Deck).id;
    await call(`/api/decks/${id}`, {
      method: 'PATCH',
      cookie: root.cookie,
      json: { access: 'link' },
    });
    await report(cy, id);
    expect((await act(id, 'ban')).status).toBe(400);
  });
});

describe('the daily summary', () => {
  it('mails admins who asked for it once a day, without moments, notes or reporters', async () => {
    expect(
      (
        await call('/api/admin/reports/summary', {
          method: 'PUT',
          cookie: root.cookie,
          json: { on: true },
        })
      ).body,
    ).toEqual({ summary: true });
    clock += 1000;
    await report(cy, 'cruise', 'spam', 'Cy’s own words');
    await report(dee, 'cruise', 'abuse');
    // Not before a day has passed.
    expect(await sendReportSummaries({ db, mailer, baseUrl: BASE, now: clock })).toBe(0);
    expect(nextSummaryAt(db)).toBe(NOW + DAY);
    clock = NOW + DAY;
    expect(await sendReportSummaries({ db, mailer, baseUrl: BASE, now: clock })).toBe(1);
    const summary = mails.at(-1);
    expect(summary?.to).toBe('root@example.com');
    expect(summary?.subject).toBe('2 new reports on Daymark');
    expect(summary?.text).toContain('“Win a cruise”: Spam or a scam (1), Hateful');
    expect(summary?.text).toContain('http://localhost:3000/app/settings/reports');
    expect(JSON.stringify(summary)).not.toMatch(SECRET);
    expect(JSON.stringify(summary)).not.toMatch(/Cy|Dee|own words/);
    // Nothing new: nothing sent, and the day starts again.
    clock += DAY;
    expect(await sendReportSummaries({ db, mailer, baseUrl: BASE, now: clock })).toBe(0);
    expect(nextSummaryAt(db)).toBe(clock + DAY);
    // Without mail, nothing is sent and nothing breaks.
    expect(await sendReportSummaries({ db, mailer: null, baseUrl: BASE, now: clock + DAY })).toBe(
      0,
    );
  });
});

describe('quotas', () => {
  it('are off by default', async () => {
    expect((await upload(cy)).status).toBe(201);
    expect((await upload(cy)).status).toBe(201);
    const usage = await call('/api/account/usage', { cookie: cy.cookie });
    expect(usage.body).toMatchObject({
      usage: { photos: 2, videos: 0, decks: 0, bytes: 2 * 600 * 1024 },
      quotas: { storageMb: null, decks: null },
    });
  });

  it('let a person make thirty decks an hour, however they are made, and admins any number', async () => {
    const make = (cookie: string) =>
      call('/api/decks', { method: 'POST', cookie, json: { name: 'One of many' } });
    const made: string[] = [];
    for (let i = 0; i < 30; i++) {
      const res = await make(cy.cookie);
      expect(res.status).toBe(201);
      made.push((res.body as Deck).id);
    }
    // Deleting them gives no tries back.
    for (const id of made.slice(1)) {
      await call(`/api/decks/${id}`, { method: 'DELETE', cookie: cy.cookie });
    }
    const refused = await request('/api/decks', {
      method: 'POST',
      cookie: cy.cookie,
      json: { name: 'One more' },
    });
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('3600');
    expect(await refused.json()).toMatchObject({
      code: 'new-decks',
      error: expect.stringContaining('30'),
    });
    const others: [string, unknown][] = [
      [`/api/decks/${String(made[0])}/duplicate`, undefined],
      ['/api/decks/year-review', { year: 2025 }],
      ['/api/decks/import', undefined],
      [
        '/api/import',
        {
          name: 'From a calendar',
          events: [
            {
              localDateTime: '2027-06-05T18:00',
              timeZone: 'Europe/Copenhagen',
              headline: 'Dinner',
            },
          ],
        },
      ],
    ];
    for (const [path, json] of others) {
      expect((await call(path, { method: 'POST', cookie: cy.cookie, json })).status).toBe(429);
    }
    // Someone else isn't held back, nor is an admin.
    expect((await make(dee.cookie)).status).toBe(201);
    for (let i = 0; i < 31; i++) expect((await make(root.cookie)).status).toBe(201);
    clock += 3600 * 1000 + 1;
    expect((await make(cy.cookie)).status).toBe(201);
  });

  it('hold when many decks are asked for at once', async () => {
    await settings({ quotas: { storageMb: null, decks: 3, photos: null, videos: null } });
    const all = await Promise.all(
      Array.from({ length: 12 }, () =>
        call('/api/decks', { method: 'POST', cookie: cy.cookie, json: { name: 'At once' } }),
      ),
    );
    expect(all.filter((res) => res.status === 201)).toHaveLength(3);
  });

  it('count no try for a deck there is no room for', async () => {
    await settings({ quotas: { storageMb: null, decks: 1, photos: null, videos: null } });
    const make = () =>
      call('/api/decks', { method: 'POST', cookie: ben.cookie, json: { name: 'Another' } });
    for (let i = 0; i < 31; i++) expect((await make()).status).toBe(403);
    await settings({ quotas: { storageMb: null, decks: 2, photos: null, videos: null } });
    expect((await make()).status).toBe(201);
  });

  it('refuse a deck over the limit, with how many there are', async () => {
    await settings({ quotas: { storageMb: null, decks: 1, photos: null, videos: null } });
    const refused = await call('/api/decks', {
      method: 'POST',
      cookie: ben.cookie,
      json: { name: 'Another' },
    });
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ code: 'quota', error: expect.stringContaining('1 of 1') });
    const copy = await call(`/api/decks/${deck.id}/duplicate`, {
      method: 'POST',
      cookie: ben.cookie,
    });
    expect(copy.status).toBe(403);
    // Decks shared with someone aren't theirs to count; admins have no limit.
    expect(
      (await call('/api/decks', { method: 'POST', cookie: cy.cookie, json: { name: 'Mine' } }))
        .status,
    ).toBe(201);
    expect(
      (await call('/api/decks', { method: 'POST', cookie: root.cookie, json: { name: 'A' } }))
        .status,
    ).toBe(201);
    expect(
      (await call('/api/decks', { method: 'POST', cookie: root.cookie, json: { name: 'B' } }))
        .status,
    ).toBe(201);
  });

  it('refuse an upload over the storage limit, saying how much is left, and store nothing', async () => {
    await settings({ quotas: { storageMb: 1, decks: null, photos: null, videos: null } });
    expect((await upload(cy)).status).toBe(201);
    const over = await upload(cy);
    expect(over.status).toBe(413);
    expect(over.body).toMatchObject({
      code: 'quota',
      error:
        'This photograph would go over your storage: 424 KB left of 1 MB. Delete photographs or decks you no longer need: their room comes back in about a week.',
    });
    expect(await store.list(`uploads/${cy.id}`)).toHaveLength(1);
    expect((await upload(root)).status).toBe(201);
    expect((await upload(root)).status).toBe(201);
  });

  it('refuse a photograph over the count', async () => {
    await settings({ quotas: { storageMb: null, decks: null, photos: 1, videos: null } });
    expect((await upload(cy)).status).toBe(201);
    const over = await upload(cy);
    expect(over.status).toBe(403);
    expect(over.body).toMatchObject({ code: 'quota' });
  });

  it('count an import’s photographs as uploads would', async () => {
    const photo = (await upload(cy)).body as { source: { key: string } };
    const mine = (
      await call('/api/decks', { method: 'POST', cookie: cy.cookie, json: { name: 'Mine' } })
    ).body as Deck;
    await call(`/api/decks/${mine.id}/events`, {
      method: 'POST',
      cookie: cy.cookie,
      json: {
        localDateTime: '2027-02-01T10:00',
        timeZone: 'Europe/Copenhagen',
        headline: 'Snow',
        images: [{ source: photo.source }],
      },
    });
    const archive = await (
      await request(`/api/decks/${mine.id}/export`, { cookie: cy.cookie })
    ).arrayBuffer();
    await settings({ quotas: { storageMb: null, decks: null, photos: 1, videos: null } });
    const imported = await app.request('/api/decks/import', {
      method: 'POST',
      headers: { origin: BASE.origin, cookie: cy.cookie, 'content-type': 'application/zip' },
      body: archive,
    });
    expect(imported.status).toBe(403);
    expect(await imported.json()).toMatchObject({ code: 'quota' });
    expect(await store.list(`uploads/${cy.id}`)).toHaveLength(1);
  });

  it('show admins what everyone keeps', async () => {
    await upload(cy);
    expect((await call('/api/admin/usage', { cookie: cy.cookie })).status).toBe(404);
    const all = await call('/api/admin/usage', { cookie: root.cookie });
    expect(all.body).toMatchObject({
      usage: { [cy.id]: { photos: 1 }, [ben.id]: { decks: 1, photos: 0 } },
    });
  });
});
