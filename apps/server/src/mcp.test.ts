// M41: the MCP endpoint. Signed in with access tokens only, off until an admin switches it on,
// member-scoped like the API, read tokens offered and allowed only the read tools, and a covered
// moment (M25) never shown to a viewer through it.
import type { ApiToken, MemberDeck } from '@daymark/core';
import { addLibraryImage, createCollection, type Db, type User } from '@daymark/db';
import { openDatabase } from '@daymark/db/sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createApp } from './app';
import { createAuth, type Auth } from './auth';
import { MCP_CALLS_PER_MINUTE, TOOLS, changePhotos, qrPng, toolList } from './mcp';
import { addToDeck, joining } from './test-accounts';

const BASE = new URL('http://localhost:3000');
const SECRET = 'a test secret that is long enough to sign sessions';
const PASSWORD = 'correct horse battery';
/** 5 December 2026, noon in Copenhagen. */
const NOW = Date.parse('2026-12-05T11:00:00Z');
/** Anything of the covered moment's own. */
const HIDDEN = /SECRET|2027-02-14/;

type Who = User & { cookie: string };
type Rpc = {
  status: number;
  body: {
    result?: {
      tools?: { name: string; annotations: { readOnlyHint: boolean } }[];
      content?: { type: string; text?: string; data?: string; mimeType?: string }[];
      isError?: boolean;
      protocolVersion?: string;
    };
    error?: { code: number; message: string };
  } | null;
  raw: string;
};

let db: Db;
let close: () => void;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let clock = NOW;
let admin: Who;
let ana: Who;
let ben: Who;

async function request(
  path: string,
  init: { method?: string; json?: unknown; cookie?: string; token?: string; origin?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (init.origin !== undefined) headers.origin = init.origin;
  else if (!init.token) headers.origin = BASE.origin;
  if (init.cookie) headers.cookie = init.cookie;
  if (init.token !== undefined) headers.authorization = `Bearer ${init.token}`;
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  return app.request(path, {
    method: init.method ?? 'GET',
    headers,
    ...(init.json === undefined ? {} : { body: JSON.stringify(init.json) }),
  });
}
async function api<T>(path: string, init: Parameters<typeof request>[1] = {}) {
  const res = await request(path, init);
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
}

let rpcId = 0;
async function rpc(
  token: string | undefined,
  method: string,
  params?: unknown,
  extra: { cookie?: string; origin?: string } = {},
): Promise<Rpc> {
  rpcId += 1;
  const res = await request('/mcp', {
    method: 'POST',
    ...(token === undefined ? {} : { token }),
    ...extra,
    json: { jsonrpc: '2.0', id: rpcId, method, ...(params === undefined ? {} : { params }) },
  });
  const raw = await res.text();
  return { status: res.status, body: raw ? (JSON.parse(raw) as Rpc['body']) : null, raw };
}
const tool = (token: string, name: string, args: unknown = {}) =>
  rpc(token, 'tools/call', { name, arguments: args });
const textOf = (r: Rpc) => r.body?.result?.content?.[0]?.text ?? '';
const parsed = <T>(r: Rpc) => JSON.parse(textOf(r)) as T;

async function signUp(email: string, name: string): Promise<Who> {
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
async function token(who: Who, scope: 'read' | 'write') {
  const res = await api<{ token: ApiToken; secret: string }>('/api/tokens', {
    method: 'POST',
    cookie: who.cookie,
    json: { name: 'Claude', scope, expiresInDays: null },
  });
  expect(res.status).toBe(201);
  return res.body.secret;
}
const switchMcp = async (on: boolean) =>
  expect(
    (await api('/api/settings', { method: 'PATCH', cookie: admin.cookie, json: { mcp: on } }))
      .status,
  ).toBe(200);

let deckId = '';
let surpriseId = '';

beforeEach(async () => {
  clock = NOW;
  ({ db, close } = openDatabase({ path: ':memory:' }));
  auth = createAuth({ db, baseUrl: BASE, secret: SECRET, mode: 'multi-user', rateLimit: false });
  app = createApp({ db, auth, baseUrl: BASE, mode: 'multi-user', now: () => clock });
  admin = await signUp('cy@example.com', 'Cy');
  ana = await signUp('ana@example.com', 'Ana');
  ben = await signUp('ben@example.com', 'Ben');
  const made = await api<MemberDeck>('/api/decks', {
    method: 'POST',
    cookie: ana.cookie,
    json: {
      name: 'Family',
      events: [
        {
          headline: 'Lake house weekend',
          localDateTime: '2026-12-24T18:00',
          timeZone: 'Europe/Copenhagen',
        },
        {
          headline: 'SECRET trip to Lisbon',
          localDateTime: '2027-02-14T09:00',
          timeZone: 'Europe/Lisbon',
          reveal: { localDateTime: '2026-12-18T07:00', timeZone: 'Europe/Copenhagen' },
        },
      ],
    },
  });
  expect(made.status).toBe(201);
  deckId = made.body.id;
  surpriseId = made.body.events.find((e) => e.reveal)?.id ?? '';
  await switchMcp(true);
});
afterEach(() => close());

describe('the endpoint', () => {
  it('is not there until an admin switches it on', async () => {
    const secret = await token(ana, 'write');
    await switchMcp(false);
    expect((await rpc(secret, 'ping')).status).toBe(404);
    const instance = await api<{ mcp: boolean }>('/api/instance');
    expect(instance.body.mcp).toBe(false);
    await switchMcp(true);
    expect((await rpc(secret, 'ping')).status).toBe(200);
    expect((await api<{ mcp: boolean }>('/api/instance')).body.mcp).toBe(true);
  });

  it('takes only an access token: no session, no wrong or revoked token', async () => {
    const none = await rpc(undefined, 'ping', undefined, { cookie: ana.cookie });
    expect(none.status).toBe(401);
    expect((await rpc('dmk_nothing', 'ping')).status).toBe(401);
    const secret = await token(ana, 'read');
    const list = await api<ApiToken[]>('/api/tokens', { cookie: ana.cookie });
    await request(`/api/tokens/${list.body[0]?.id ?? ''}`, {
      method: 'DELETE',
      cookie: ana.cookie,
    });
    expect((await rpc(secret, 'ping')).status).toBe(401);
  });

  it('refuses a page on another site', async () => {
    const secret = await token(ana, 'read');
    expect((await rpc(secret, 'ping', undefined, { origin: 'https://evil.example' })).status).toBe(
      403,
    );
  });

  it('initializes, answers notifications with 202 and refuses GET', async () => {
    const secret = await token(ana, 'read');
    const init = await rpc(secret, 'initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    expect(init.body?.result?.protocolVersion).toBe('2025-03-26');
    const note = await request('/mcp', {
      method: 'POST',
      token: secret,
      json: { jsonrpc: '2.0', method: 'notifications/initialized' },
    });
    expect(note.status).toBe(202);
    expect((await request('/mcp', { token: secret })).status).toBe(405);
    const unknown = await rpc(secret, 'resources/list');
    expect(unknown.body?.error?.code).toBe(-32601);
  });

  it('limits how often one person calls', async () => {
    const secret = await token(ana, 'read');
    for (let i = 0; i < MCP_CALLS_PER_MINUTE; i++) {
      expect((await rpc(secret, 'ping')).status).toBe(200);
    }
    expect((await rpc(secret, 'ping')).status).toBe(429);
    clock += 60_000;
    expect((await rpc(secret, 'ping')).status).toBe(200);
  });
});

describe('batches', () => {
  it('counts every message of a batch against the limit, and caps its size', async () => {
    const secret = await token(ana, 'read');
    const batch = (n: number) =>
      request('/mcp', {
        method: 'POST',
        token: secret,
        json: Array.from({ length: n }, (_, i) => ({ jsonrpc: '2.0', id: i + 1, method: 'ping' })),
      });
    const one = await batch(20);
    expect(one.status).toBe(200);
    expect(((await one.json()) as unknown[]).length).toBe(20);
    for (let i = 20; i + 20 <= MCP_CALLS_PER_MINUTE; i += 20) {
      expect((await batch(20)).status).toBe(200);
    }
    expect((await batch(2)).status).toBe(429);
    clock += 60_000;
    expect((await batch(21)).status).toBe(400);
  });
});

describe('scopes', () => {
  it('offers a read token only the read tools, and refuses it a write tool', async () => {
    const secret = await token(ana, 'read');
    const tools = (await rpc(secret, 'tools/list')).body?.result?.tools ?? [];
    const names = tools.map((t) => t.name);
    expect(names).toEqual(['list_decks', 'get_deck', 'whats_next', 'share_link', 'list_library']);
    expect(tools.every((t) => t.annotations.readOnlyHint)).toBe(true);
    const refused = await tool(secret, 'add_moment', {
      deck: deckId,
      headline: 'Sneaky',
      localDateTime: '2027-01-01T10:00',
      timeZone: 'Europe/Copenhagen',
    });
    expect(refused.body?.result?.isError).toBe(true);
    const deck = await api<MemberDeck>(`/api/decks/${deckId}`, { cookie: ana.cookie });
    expect(deck.body.events.some((e) => e.headline === 'Sneaky')).toBe(false);
  });

  it('refuses a read token every M45 write tool, changing nothing', async () => {
    const secret = await token(ana, 'read');
    const names = ((await rpc(secret, 'tools/list')).body?.result?.tools ?? []).map((t) => t.name);
    const writes = ['remove_photo', 'move_photo', 'edit_photo', 'edit_deck', 'move_moment'];
    for (const name of writes) expect(names).not.toContain(name);
    const before = await api<MemberDeck>(`/api/decks/${deckId}`, { cookie: ana.cookie });
    const calls: [string, unknown][] = [
      ['remove_photo', { deck: deckId, photo: 1 }],
      ['move_photo', { deck: deckId, photo: 1, to: 1 }],
      ['edit_photo', { deck: deckId, photo: 1, alt: 'x' }],
      ['edit_deck', { deck: deckId, name: 'Taken over' }],
      ['move_moment', { deck: deckId, moment: surpriseId, to: 1 }],
    ];
    for (const [name, args] of calls) {
      const r = await tool(secret, name, args);
      expect(r.body?.result?.isError).toBe(true);
      expect(textOf(r)).toMatch(/read only/);
    }
    const after = await api<MemberDeck>(`/api/decks/${deckId}`, { cookie: ana.cookie });
    expect(after.body.name).toBe(before.body.name);
    expect(after.body.events.map((e) => e.id)).toEqual(before.body.events.map((e) => e.id));
  });

  it('offers a write token the write tools too', async () => {
    const secret = await token(ana, 'write');
    const names = ((await rpc(secret, 'tools/list')).body?.result?.tools ?? []).map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'create_deck',
        'add_moment',
        'edit_moment',
        'add_photo',
        'remove_photo',
        'move_photo',
        'edit_photo',
        'edit_deck',
        'move_moment',
      ]),
    );
    // Photo search is offered only with a provider's key.
    expect(names).not.toContain('search_photos');
  });

  it('acts as an ordinary user, even for an admin', async () => {
    const secret = await token(admin, 'read');
    const decks = parsed<unknown[]>(await tool(secret, 'list_decks'));
    expect(decks).toEqual([]);
    const other = await tool(secret, 'get_deck', { deck: deckId });
    expect(other.body?.result?.isError).toBe(true);
    expect(textOf(other)).toMatch(/Not found/);
  });
});

describe('tools', () => {
  it('lists and reads the decks one is on, and nobody else’s', async () => {
    const secret = await token(ana, 'read');
    const decks = parsed<{ id: string; yourRole: string; moments: number }[]>(
      await tool(secret, 'list_decks'),
    );
    expect(decks).toMatchObject([{ id: deckId, yourRole: 'owner', moments: 2 }]);
    const deck = parsed<{ moments: { headline: string; covered: boolean; timeZone: string }[] }>(
      await tool(secret, 'get_deck', { deck: deckId }),
    );
    // Its owner gets a covered moment whole, as the API gives it.
    expect(deck.moments).toContainEqual(
      expect.objectContaining({ headline: 'SECRET trip to Lisbon', covered: true }),
    );
    const bens = await token(ben, 'read');
    expect((await tool(bens, 'get_deck', { deck: deckId })).body?.result?.isError).toBe(true);
    expect(textOf(await tool(bens, 'share_link', { deck: deckId }))).toMatch(/Not found/);
  });

  it('never shows a viewer a covered moment, by any tool', async () => {
    addToDeck(db, deckId, 'ben@example.com', 'viewer');
    const secret = await token(ben, 'write');
    for (const [name, args] of [
      ['list_decks', {}],
      ['get_deck', { deck: deckId }],
      ['whats_next', {}],
      ['whats_next', { deck: deckId }],
      ['share_link', { deck: deckId }],
      ['share_link', { deck: deckId, moment: surpriseId }],
    ] as const) {
      const r = await tool(secret, name, args);
      expect(r.raw, name).not.toMatch(HIDDEN);
    }
    const deck = parsed<{ moments: { id: string; covered: boolean; headline: string }[] }>(
      await tool(secret, 'get_deck', { deck: deckId }),
    );
    expect(deck.moments.find((m) => m.id === surpriseId)?.covered).toBe(true);
    // A viewer can't change it, nor reach it through a photo.
    const edit = await tool(secret, 'edit_moment', {
      deck: deckId,
      moment: surpriseId,
      headline: 'Peek',
    });
    expect(edit.body?.result?.isError).toBe(true);
    const photo = await tool(secret, 'add_photo', {
      deck: deckId,
      moment: surpriseId,
      url: 'https://images.example.com/a.jpg',
    });
    expect(photo.body?.result?.isError).toBe(true);
    expect(photo.raw).not.toMatch(HIDDEN);
  });

  it('adds a photograph to the deck itself when no moment is named (M44)', async () => {
    const secret = await token(ana, 'write');
    const first = await tool(secret, 'add_photo', {
      deck: deckId,
      url: 'https://images.example.com/fjord.jpg',
      alt: 'The fjord',
    });
    expect(first.body?.result?.isError).toBeUndefined();
    expect(parsed<{ photos: unknown[] }>(first).photos).toHaveLength(1);
    const second = await tool(secret, 'add_photo', {
      deck: deckId,
      url: 'https://images.example.com/dusk.jpg',
    });
    expect(parsed<{ photos: unknown[] }>(second).photos).toHaveLength(2);
    const deck = await api(`/api/decks/${deckId}`, { cookie: ana.cookie });
    expect((deck.body as { images: { alt?: string }[] }).images.map((i) => i.alt)).toEqual([
      'The fjord',
      undefined,
    ]);
    expect(parsed<{ photos: number }[]>(await tool(secret, 'list_decks'))[0]?.photos).toBe(2);
    // Read-only tokens aren't offered it, and a stranger's token reaches nothing.
    const bens = await token(ben, 'write');
    const refused = await tool(bens, 'add_photo', {
      deck: deckId,
      url: 'https://images.example.com/x.jpg',
    });
    expect(refused.body?.result?.isError).toBe(true);
  });

  it('makes a deck, adds, edits and deletes a moment in local time', async () => {
    const secret = await token(ana, 'write');
    const deck = parsed<{ id: string; yourRole: string }>(
      await tool(secret, 'create_deck', { name: 'Birthdays' }),
    );
    expect(deck.yourRole).toBe('owner');
    const added = await tool(secret, 'add_moment', {
      deck: deck.id,
      headline: 'Mum’s birthday',
      localDateTime: '2027-03-03T10:00',
      timeZone: 'Europe/Copenhagen',
      repeat: { every: 'year' },
      route: { from: 'AAL', via: 'AMS', to: 'LIS' },
    });
    expect(added.body?.result?.isError).toBeUndefined();
    const { id } = parsed<{ id: string }>(added);
    const edited = await tool(secret, 'edit_moment', {
      deck: deck.id,
      moment: id,
      eyebrow: 'Copenhagen',
      route: { from: 'AAL', to: 'LIS' },
    });
    expect(edited.body?.result?.isError).toBeUndefined();
    const read = await api<MemberDeck>(`/api/decks/${deck.id}`, { cookie: ana.cookie });
    expect(read.body.events[0]).toMatchObject({
      headline: 'Mum’s birthday',
      eyebrow: 'Copenhagen',
      localDateTime: '2027-03-03T10:00',
      timeZone: 'Europe/Copenhagen',
      repeat: { every: 'year' },
      route: { from: 'AAL', to: 'LIS' },
    });
    const cleared = await tool(secret, 'edit_moment', { deck: deck.id, moment: id, route: null });
    expect(cleared.body?.result?.isError).toBeUndefined();
    const plain = await api<MemberDeck>(`/api/decks/${deck.id}`, { cookie: ana.cookie });
    expect(plain.body.events[0]?.route ?? null).toBeNull();
    const bad = await tool(secret, 'add_moment', {
      deck: deck.id,
      headline: 'Nowhere',
      localDateTime: '2027-03-03T10:00',
      timeZone: 'Mars/Olympus',
    });
    expect(bad.body?.result?.isError).toBe(true);
    expect(textOf(bad)).toMatch(/timeZone/);
    expect(
      (await tool(secret, 'delete_moment', { deck: deck.id, moment: id })).body?.result?.isError,
    ).toBeUndefined();
    const after = await api<MemberDeck>(`/api/decks/${deck.id}`, { cookie: ana.cookie });
    expect(after.body.events).toEqual([]);
  });

  it('adds a photograph by its address after the ones there', async () => {
    const secret = await token(ana, 'write');
    const lake = (await api<MemberDeck>(`/api/decks/${deckId}`, { cookie: ana.cookie })).body
      .events[0];
    for (const url of ['https://images.example.com/1.jpg', 'https://images.example.com/2.jpg']) {
      const r = await tool(secret, 'add_photo', {
        deck: deckId,
        moment: lake?.id,
        url,
        alt: 'The lake',
      });
      expect(r.body?.result?.isError).toBeUndefined();
    }
    const read = await api<MemberDeck>(`/api/decks/${deckId}`, { cookie: ana.cookie });
    expect(read.body.events[0]?.images.map((i) => i.source)).toEqual([
      { kind: 'url', url: 'https://images.example.com/1.jpg' },
      { kind: 'url', url: 'https://images.example.com/2.jpg' },
    ]);
  });

  it('answers what is next and gives the share link with a QR code', async () => {
    const secret = await token(ana, 'read');
    const next = parsed<{ next: { headline: string } }>(await tool(secret, 'whats_next'));
    // The covered trip's reveal (18 December) comes before the lake house (24 December).
    expect(next.next.headline).not.toMatch(HIDDEN);
    const share = await tool(secret, 'share_link', { deck: deckId });
    const words = JSON.parse(share.body?.result?.content?.[0]?.text ?? '{}') as {
      url: string;
      who: string;
    };
    expect(words.url).toBe(`${BASE.origin}/d/${deckId}`);
    expect(words.who).toMatch(/Private/);
    const image = share.body?.result?.content?.[1];
    expect(image?.mimeType).toBe('image/png');
    expect(
      Buffer.from(image?.data ?? '', 'base64')
        .subarray(1, 4)
        .toString(),
    ).toBe('PNG');
  });
});

describe('tools, round two (M45)', () => {
  type Photo = { position: number; alt: string | null; from: string; libraryKey?: string };
  const urls = ['one', 'two', 'three'].map((n) => `https://images.example.com/${n}.jpg`);

  it('adds, moves, removes and describes photographs on a deck and a moment', async () => {
    const secret = await token(ana, 'write');
    const lake = (await api<MemberDeck>(`/api/decks/${deckId}`, { cookie: ana.cookie })).body
      .events[0]?.id;
    for (const moment of [undefined, lake]) {
      const where = { deck: deckId, ...(moment ? { moment } : {}) };
      for (const url of urls) {
        expect((await tool(secret, 'add_photo', { ...where, url })).body?.result?.isError).toBe(
          undefined,
        );
      }
      const moved = await tool(secret, 'move_photo', { ...where, photo: 3, to: 1 });
      expect(parsed<{ photos: Photo[] }>(moved).photos.map((p) => p.position)).toEqual([1, 2, 3]);
      expect(
        (await tool(secret, 'remove_photo', { ...where, photo: 2 })).body?.result?.isError,
      ).toBeUndefined();
      const alt = await tool(secret, 'edit_photo', {
        ...where,
        photo: 2,
        alt: 'The second one',
        focus: { x: 0.2, y: 0.8 },
      });
      expect(alt.body?.result?.isError).toBeUndefined();
      const tooFar = await tool(secret, 'remove_photo', { ...where, photo: 9 });
      expect(textOf(tooFar)).toMatch(/are 2 photographs/);
    }
    const read = parsed<{ photos: Photo[]; moments: { id: string; photos: Photo[] }[] }>(
      await tool(secret, 'get_deck', { deck: deckId }),
    );
    const expected = [
      { position: 1, alt: null, from: 'url' },
      { position: 2, alt: 'The second one', from: 'url', focus: { x: 0.2, y: 0.8 } },
    ];
    expect(read.photos).toEqual(expected);
    expect(read.moments.find((m) => m.id === lake)?.photos).toEqual(expected);
    // The editor reads the same: three, the last moved to the front, the middle one gone.
    const deck = (await api<MemberDeck>(`/api/decks/${deckId}`, { cookie: ana.cookie })).body;
    for (const list of [deck.images ?? [], deck.events[0]?.images ?? []]) {
      expect(list.map((i) => (i.source.kind === 'url' ? i.source.url : ''))).toEqual([
        urls[2],
        urls[1],
      ]);
      expect(list[1]?.alt).toBe('The second one');
    }
    // Clearing the alt text and the focus.
    await tool(secret, 'edit_photo', { deck: deckId, photo: 2, alt: null, focus: null });
    const cleared = (await api<MemberDeck>(`/api/decks/${deckId}`, { cookie: ana.cookie })).body;
    expect(cleared.images?.[1]).not.toHaveProperty('alt');
    expect(cleared.images?.[1]).not.toHaveProperty('focus');
  });

  it('lists the image library and adds one of its photographs by key', async () => {
    const secret = await token(ana, 'write');
    expect(textOf(await tool(secret, 'list_library'))).toMatch(/empty or switched off/);
    const winter = createCollection(db, { name: 'Winter', description: 'Snow and ice' });
    if (winter === 'taken') throw new Error('taken');
    addLibraryImage(db, {
      key: 'library/snow.jpg',
      collectionId: winter.id,
      alt: 'Snow on a pine',
      width: 1600,
      height: 1000,
    });
    const listed = parsed<{ collection: string; images: { libraryKey: string; alt: string }[] }[]>(
      await tool(secret, 'list_library', { collection: 'winter' }),
    );
    expect(listed).toEqual([
      {
        collection: 'Winter',
        description: 'Snow and ice',
        images: [{ libraryKey: 'library/snow.jpg', alt: 'Snow on a pine' }],
      },
    ]);
    const added = await tool(secret, 'add_photo', { deck: deckId, libraryKey: 'library/snow.jpg' });
    expect(parsed<{ photos: Photo[] }>(added).photos).toEqual([
      { position: 1, alt: 'Snow on a pine', from: 'library', libraryKey: 'library/snow.jpg' },
    ]);
    const missing = await tool(secret, 'add_photo', { deck: deckId, libraryKey: 'library/no.jpg' });
    expect(textOf(missing)).toMatch(/No such image/);
    const both = await tool(secret, 'add_photo', {
      deck: deckId,
      libraryKey: 'library/snow.jpg',
      url: urls[0],
    });
    expect(textOf(both)).toMatch(/either a url or a libraryKey/);
  });

  it('edits a deck, but never sets a password and leaves sharing to owners', async () => {
    const secret = await token(ana, 'write');
    const edited = await tool(secret, 'edit_deck', {
      deck: deckId,
      name: 'Our family',
      description: 'Everything we wait for',
      theme: 'winter',
      slideSeconds: 8,
      afterDay: 'memories',
      access: 'link',
    });
    expect(edited.body?.result?.isError).toBeUndefined();
    const deck = (await api<MemberDeck>(`/api/decks/${deckId}`, { cookie: ana.cookie })).body;
    expect(deck).toMatchObject({
      name: 'Our family',
      description: 'Everything we wait for',
      afterDay: 'memories',
      access: 'link',
      theme: { preset: 'winter', slideSeconds: 8 },
    });
    // No password typed by the assistant: access password needs one the person set.
    const noPassword = await tool(secret, 'edit_deck', { deck: deckId, access: 'password' });
    expect(textOf(noPassword)).toMatch(/no password yet/);
    expect(
      (
        await api(`/api/decks/${deckId}`, {
          method: 'PATCH',
          cookie: ana.cookie,
          json: { access: 'password', password: 'a fictional pass' },
        })
      ).status,
    ).toBe(200);
    const keep = await tool(secret, 'edit_deck', { deck: deckId, removePassword: true });
    expect(textOf(keep)).toMatch(/needs one/);
    const off = await tool(secret, 'edit_deck', {
      deck: deckId,
      access: 'link',
      removePassword: true,
    });
    expect(parsed<{ hasPassword: boolean; access: string }>(off)).toMatchObject({
      hasPassword: false,
      access: 'link',
    });
    // The input has no password field at all.
    const typed = await tool(secret, 'edit_deck', { deck: deckId, password: 'sneaky one' });
    expect(typed.body?.result?.isError).toBe(true);
    // An editor may rename, not change who opens it.
    addToDeck(db, deckId, ben.email, 'editor');
    const bens = await token(ben, 'write');
    const renamed = await tool(bens, 'edit_deck', { deck: deckId, name: 'Our family, 2027' });
    expect(renamed.body?.result?.isError).toBeUndefined();
    const shared = await tool(bens, 'edit_deck', { deck: deckId, access: 'private' });
    expect(shared.body?.result?.isError).toBe(true);
    const back = (await api<MemberDeck>(`/api/decks/${deckId}`, { cookie: ana.cookie })).body;
    expect(back.access).toBe('link');
  });

  it('moves a moment to a position or next to another', async () => {
    const secret = await token(ana, 'write');
    const third = parsed<{ id: string }>(
      await tool(secret, 'add_moment', {
        deck: deckId,
        headline: 'Spring fair',
        localDateTime: '2027-04-10T10:00',
        timeZone: 'Europe/Copenhagen',
      }),
    ).id;
    const before = (await api<MemberDeck>(`/api/decks/${deckId}`, { cookie: ana.cookie })).body;
    const [lake, surprise] = before.events.map((e) => e.id);
    const first = await tool(secret, 'move_moment', { deck: deckId, moment: third, to: 1 });
    expect(textOf(first)).toMatch(/order: manual/);
    const order = async () =>
      (await api<MemberDeck>(`/api/decks/${deckId}`, { cookie: ana.cookie })).body.events.map(
        (e) => e.id,
      );
    expect(await order()).toEqual([third, lake, surprise]);
    await tool(secret, 'move_moment', { deck: deckId, moment: third, after: surprise });
    expect(await order()).toEqual([lake, surprise, third]);
    await tool(secret, 'move_moment', { deck: deckId, moment: surprise, before: lake });
    expect(await order()).toEqual([surprise, lake, third]);
    const two = await tool(secret, 'move_moment', {
      deck: deckId,
      moment: lake,
      to: 1,
      before: third,
    });
    expect(textOf(two)).toMatch(/one of/);
  });

  it('refuses a deck save based on an older version, so a photograph isn’t lost', async () => {
    const deck = (await api<MemberDeck>(`/api/decks/${deckId}`, { cookie: ana.cookie })).body;
    const save = (url: string) =>
      api<{ code?: string }>(`/api/decks/${deckId}`, {
        method: 'PATCH',
        cookie: ana.cookie,
        json: { images: [{ source: { kind: 'url', url } }], version: deck.version },
      });
    expect((await save(urls[0] ?? '')).status).toBe(200);
    const stale = await save(urls[1] ?? '');
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('stale');
  });

  it('reads the photographs again and retries once when someone saved meanwhile', async () => {
    const deck = { id: 'd1', version: 1, images: [], events: [], membership: { role: 'owner' } };
    const patches: unknown[] = [];
    let gets = 0;
    const call = (method: string, _path: string, body?: unknown) => {
      if (method === 'GET') {
        gets += 1;
        return Promise.resolve(
          Response.json({
            ...deck,
            version: gets,
            images: gets > 1 ? [{ id: 'x', source: { kind: 'url', url: urls[0] } }] : [],
          }),
        );
      }
      patches.push(body);
      return Promise.resolve(
        patches.length === 1
          ? Response.json(
              { error: 'Someone else changed this deck', code: 'stale' },
              { status: 409 },
            )
          : Response.json({ ...deck, images: (body as { images: unknown[] }).images }),
      );
    };
    const saved = await changePhotos(
      { call, baseUrl: BASE, now: NOW, photos: [] },
      { deck: 'd1' },
      (list) => [...list, { source: { kind: 'url', url: urls[1] ?? '' } }],
    );
    expect(saved.ok).toBe(true);
    expect(patches).toEqual([
      { images: [{ source: { kind: 'url', url: urls[1] } }], version: 1 },
      {
        images: [
          { source: { kind: 'url', url: urls[0] } },
          { source: { kind: 'url', url: urls[1] } },
        ],
        version: 2,
      },
    ]);
  });
});

describe('qrPng', () => {
  it('draws a square PNG', async () => {
    const png = await qrPng('https://example.com/d/family');
    const view = new DataView(png.buffer, png.byteOffset);
    expect(view.getUint32(16)).toBe(view.getUint32(20));
  });
});

describe('with a deck changing meanwhile', () => {
  const run = (calls: string[], changes: number) => {
    let reads = 0;
    const events = [
      { id: '1', headline: 'One' },
      { id: '2', headline: 'Two' },
    ];
    const move = TOOLS.find((t) => t.name === 'move_moment');
    return move?.run(
      { deck: 'd', moment: '2', to: 1 },
      {
        baseUrl: new URL('http://localhost:3000'),
        now: 0,
        photos: [],
        call: (method, _path, body) => {
          if (method === 'GET') {
            reads++;
            // Another moment came in between the first reading and the save.
            return Promise.resolve(
              Response.json({
                order: 'manual',
                events: reads === 1 ? events : [...events, { id: '3', headline: 'Three' }],
              }),
            );
          }
          calls.push((body as { ids: string[] }).ids.join());
          return Promise.resolve(
            calls.length > changes
              ? new Response(null, { status: 204 })
              : Response.json({ error: 'List every event' }, { status: 400 }),
          );
        },
      },
    );
  };

  it('move_moment reads the order again and tries once more', async () => {
    const calls: string[] = [];
    const moved = await run(calls, 1);
    expect(calls).toEqual(['2,1', '2,1,3']);
    expect(moved?.isError).toBeFalsy();
    const twice: string[] = [];
    expect((await run(twice, 5))?.isError).toBe(true);
    expect(twice).toHaveLength(2);
  });
});

describe('search_photos', () => {
  it('names only the providers with a key', () => {
    const env = {
      baseUrl: new URL('http://localhost:3000'),
      now: 0,
      call: () => Promise.resolve(new Response()),
    };
    const providers = (photos: ('unsplash' | 'pexels')[]) =>
      toolList('read', { ...env, photos }).find((t) => t.name === 'search_photos')?.inputSchema
        .properties;
    expect(providers(['pexels'])).toMatchObject({ provider: { enum: ['pexels'] } });
    expect(providers(['unsplash', 'pexels'])).toMatchObject({
      provider: { enum: ['unsplash', 'pexels'] },
    });
    expect(providers([])).toBeUndefined();
  });
});
