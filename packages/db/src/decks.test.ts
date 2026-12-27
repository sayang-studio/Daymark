// Tests for decks, events and settings.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  DeckSchema,
  DEFAULT_SETTINGS,
  type EventCreate,
  type InstanceSettings,
} from '@daymark/core';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type Db } from './client';
import {
  ConflictError,
  MAX_EVENTS,
  StaleDeckError,
  createDeck,
  createEvent,
  createEvents,
  deleteDeck,
  deleteEvent,
  discoverableDecks,
  duplicateDeck,
  duplicateEvent,
  findDeckByRef,
  getDeck,
  importDeck,
  listDecks,
  reorderDecks,
  reorderEvents,
  updateDeck,
  updateEvent,
  uploadsInUse,
} from './decks';
import { KEYS_PER_QUERY, uploadKeysInUse } from './guestbook';
import { addMemberByEmail, removeMember } from './members';
import { settings, users } from './schema';
import { createUser, getSettings, updateSettings, type User } from './users';

let db: Db;
let close: () => void;
let ana: User;
let ben: User;

const newYear: EventCreate = {
  localDateTime: '2027-01-01T00:00',
  timeZone: 'Europe/Copenhagen',
  headline: 'Counting down to midnight, together',
  eyebrow: 'Aalborg · New Year’s Eve',
  images: [{ source: { kind: 'upload', key: 'u/ana/snow.jpg' }, focus: { x: 0.3, y: 0.6 } }],
};

beforeEach(() => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  ana = createUser(db, { email: 'ana@example.com', name: 'Ana', role: 'user' });
  ben = createUser(db, { email: 'ben@example.com', name: 'Ben', role: 'user' });
  db.update(users).set({ emailVerified: true }).run();
});
afterEach(() => close());

describe('decks', () => {
  it('creates private, enabled, chronological decks in order, valid by the core schema', () => {
    const first = createDeck(db, ana.id, { name: 'Winter' });
    const second = createDeck(db, ana.id, { name: 'Birthdays', description: 'Every one of them' });
    expect(first).toMatchObject({ access: 'private', enabled: true, order: 'chronological' });
    expect(DeckSchema.safeParse(second).success).toBe(true);
    expect(listDecks(db, ana.id).map((d) => d.name)).toEqual(['Winter', 'Birthdays']);
  });

  it('creates a deck with its look and moments at once (templates, M18)', () => {
    const deck = createDeck(db, ana.id, {
      name: 'The holidays',
      theme: { preset: 'winter' },
      events: [newYear, { ...newYear, headline: 'Second', visible: false, images: [] }],
    });
    expect(DeckSchema.safeParse(deck).success).toBe(true);
    expect(deck.theme).toEqual({ preset: 'winter' });
    expect(deck.events.map((e) => [e.headline, e.visible])).toEqual([
      [newYear.headline, true],
      ['Second', false],
    ]);
    expect(deck.events[0]?.images[0]).toMatchObject({ focus: { x: 0.3, y: 0.6 } });
    expect(getDeck(db, ana.id, deck.id)).toEqual(deck);
    expect(listDecks(db, ben.id)).toEqual([]);
  });

  it('never shows or changes another owner’s deck', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    createEvent(db, ana.id, deck.id, newYear);
    expect(listDecks(db, ben.id)).toEqual([]);
    expect(getDeck(db, ben.id, deck.id)).toBeNull();
    expect(updateDeck(db, ben.id, deck.id, { name: 'Mine' })).toBeNull();
    expect(duplicateDeck(db, ben.id, deck.id)).toBeNull();
    expect(createEvent(db, ben.id, deck.id, newYear)).toBeNull();
    expect(reorderDecks(db, ben.id, [deck.id])).toBe(false);
    expect(deleteDeck(db, ben.id, deck.id)).toBe(false);
    const eventId = getDeck(db, ana.id, deck.id)?.events[0]?.id ?? '';
    expect(updateEvent(db, ben.id, deck.id, eventId, { headline: 'x' })).toBeNull();
    expect(deleteEvent(db, ben.id, deck.id, eventId)).toBe(false);
    expect(duplicateEvent(db, ben.id, deck.id, eventId)).toBeNull();
    expect(reorderEvents(db, ben.id, deck.id, [eventId])).toBe(false);
    expect(getDeck(db, ana.id, deck.id)).toMatchObject({
      name: 'Winter',
      events: [{ id: eventId }],
    });
  });

  it('updates settings and clears an optional field with null', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter', description: 'Cold' });
    const updated = updateDeck(db, ana.id, deck.id, {
      slug: 'winter',
      access: 'link',
      order: 'manual',
      description: null,
      theme: { accent: '#111111' },
    });
    expect(updated).toMatchObject({ slug: 'winter', access: 'link', order: 'manual' });
    expect(updated).not.toHaveProperty('description');
    expect(updated?.theme).toEqual({ accent: '#111111' });
  });

  it('refuses a change based on an older version of the deck, keeping the newer photographs', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    const url = (name: string) => ({
      source: { kind: 'url' as const, url: `https://example.com/${name}.jpg` },
    });
    const first = updateDeck(db, ana.id, deck.id, { images: [url('a')], version: deck.version });
    expect(first?.version).toBe((deck.version ?? 1) + 1);
    // A second save that began from the first version would drop photograph a.
    let stale: unknown;
    try {
      updateDeck(db, ana.id, deck.id, { images: [url('b')], version: deck.version });
    } catch (error) {
      stale = error;
    }
    expect(stale).toBeInstanceOf(StaleDeckError);
    expect((stale as StaleDeckError).deck.images).toHaveLength(1);
    expect(getDeck(db, ana.id, deck.id)?.images?.map((i) => i.source)).toEqual([url('a').source]);
    // A change that names no version still saves, as before M45.
    expect(updateDeck(db, ana.id, deck.id, { name: 'Snow' })?.version).toBe(3);
  });

  it('refuses a short link another deck uses, even another owner’s', () => {
    const mine = createDeck(db, ana.id, { name: 'Winter' });
    const theirs = createDeck(db, ben.id, { name: 'Also winter' });
    updateDeck(db, ana.id, mine.id, { slug: 'winter' });
    expect(() => updateDeck(db, ben.id, theirs.id, { slug: 'winter' })).toThrow(ConflictError);
    expect(getDeck(db, ben.id, theirs.id)?.slug).toBeNull();
  });

  it('finds a deck for its public address by id or short link, whoever owns it', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    updateDeck(db, ana.id, deck.id, { slug: 'winter' });
    expect(findDeckByRef(db, deck.id)).toMatchObject({ ownerId: ana.id, deck: { name: 'Winter' } });
    expect(findDeckByRef(db, 'winter')?.deck.id).toBe(deck.id);
    expect(findDeckByRef(db, 'summer')).toBeNull();
    expect(findDeckByRef(db, '00000000-0000-4000-8000-000000000000')).toBeNull();
  });

  it('keeps only its own moments among those that take guests’ photos (M33)', () => {
    const deck = createDeck(db, ana.id, { name: 'Trip', events: [newYear, newYear] });
    const [a, b] = deck.events.map((e) => e.id);
    const chosen = (moments: string[] | null) =>
      updateDeck(db, ana.id, deck.id, { guestPhotos: { on: true, moments } })?.guestPhotos;
    expect(chosen([b ?? '', 'gone', b ?? ''])).toEqual({ on: true, moments: [b] });
    expect(chosen(null)).toEqual({ on: true, moments: null });
    expect(chosen([a ?? ''])).toEqual({ on: true, moments: [a] });
  });

  it('starts a copy with its guest book and guests’ photos off, whoever copies it', () => {
    const deck = createDeck(db, ana.id, { name: 'Trip', events: [newYear, newYear] });
    const guestBook = { on: true, autoApprove: true };
    const guestPhotos = { on: true, moments: [deck.events[0]?.id ?? ''] };
    updateDeck(db, ana.id, deck.id, { guestBook, guestPhotos });
    addMemberByEmail(db, deck.id, 'ben@example.com', 'editor');
    for (const who of [ana, ben]) {
      const copy = duplicateDeck(db, who.id, deck.id);
      expect(copy).not.toBeNull();
      expect(copy?.guestBook).toBeUndefined();
      expect(copy?.guestPhotos).toBeUndefined();
      // The copy's owner may open both again, for the copy's own moments.
      const again = { on: true, moments: [copy?.events[1]?.id ?? ''] };
      expect(
        updateDeck(db, who.id, copy?.id ?? '', { guestBook, guestPhotos: again }),
      ).toMatchObject({ guestBook, guestPhotos: again });
    }
    // The original keeps both as they were.
    expect(getDeck(db, ana.id, deck.id)).toMatchObject({ guestBook, guestPhotos });
  });

  it('duplicates with new ids, last, without the short link', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    updateDeck(db, ana.id, deck.id, { slug: 'winter', access: 'link' });
    createEvent(db, ana.id, deck.id, newYear);
    const copy = duplicateDeck(db, ana.id, deck.id);
    const original = getDeck(db, ana.id, deck.id);
    expect(copy).toMatchObject({ name: 'Winter (copy)', slug: null, access: 'link' });
    expect(copy?.events[0]?.headline).toBe(newYear.headline);
    expect(copy?.events[0]?.id).not.toBe(original?.events[0]?.id);
    expect(copy?.events[0]?.images[0]?.id).not.toBe(original?.events[0]?.images[0]?.id);
    expect(copy?.events[0]?.images[0]?.focus).toEqual({ x: 0.3, y: 0.6 });
    expect(listDecks(db, ana.id).map((d) => d.id)).toEqual([deck.id, copy?.id]);
  });

  it('imports a deck last, keeping a free short link and never a password', () => {
    const winter = createDeck(db, ben.id, { name: 'Winter' });
    updateDeck(db, ben.id, winter.id, { slug: 'winter' });
    const values = {
      description: 'From another server',
      enabled: true,
      showOnDashboard: false,
      access: 'password' as const,
      order: 'manual' as const,
      theme: { accent: '#9e4f68' },
      events: [
        {
          localDateTime: '2027-01-01T00:00',
          timeZone: 'Europe/Copenhagen',
          headline: 'Midnight',
          visible: true,
          images: [{ source: { kind: 'upload' as const, key: 'uploads/ana/x' }, alt: 'Snow' }],
        },
      ],
    };
    const taken = importDeck(db, ana.id, { ...values, name: 'Winter', slug: 'winter' });
    const free = importDeck(db, ana.id, { ...values, name: 'Spring', slug: 'spring' });
    expect(taken).toMatchObject({ slug: null, access: 'private', order: 'manual' });
    expect(free).toMatchObject({ slug: 'spring', showOnDashboard: false, hasPassword: false });
    expect(free.events[0]?.images[0]).toMatchObject({ alt: 'Snow' });
    expect(DeckSchema.safeParse(free).success).toBe(true);
    expect(listDecks(db, ana.id).map((d) => d.name)).toEqual(['Winter', 'Spring']);
    expect(listDecks(db, ben.id)).toHaveLength(1);
  });

  it('reorders only with exactly the owner’s decks', () => {
    const a = createDeck(db, ana.id, { name: 'A' });
    const b = createDeck(db, ana.id, { name: 'B' });
    expect(reorderDecks(db, ana.id, [b.id])).toBe(false);
    expect(reorderDecks(db, ana.id, [b.id, b.id])).toBe(false);
    expect(reorderDecks(db, ana.id, [b.id, a.id])).toBe(true);
    expect(listDecks(db, ana.id).map((d) => d.name)).toEqual(['B', 'A']);
  });

  it('deletes a deck with its events and images', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    createEvent(db, ana.id, deck.id, newYear);
    expect(deleteDeck(db, ana.id, deck.id)).toBe(true);
    expect(getDeck(db, ana.id, deck.id)).toBeNull();
    expect(listDecks(db, ana.id)).toEqual([]);
  });
});

describe('events', () => {
  it('adds events last, visible by default, keeping images in order', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    const first = createEvent(db, ana.id, deck.id, newYear);
    const second = createEvent(db, ana.id, deck.id, {
      ...newYear,
      headline: 'Lisbon',
      route: { from: 'AAL', via: 'AMS', to: 'LIS' },
      images: [
        { source: { kind: 'url', url: 'https://images.example.com/a.jpg' } },
        { source: { kind: 'library', key: 'library/b.jpg' }, alt: 'B' },
      ],
    });
    expect(first?.visible).toBe(true);
    expect(second?.images.map((i) => i.source.kind)).toEqual(['url', 'library']);
    expect(getDeck(db, ana.id, deck.id)?.events.map((e) => e.headline)).toEqual([
      newYear.headline,
      'Lisbon',
    ]);
  });

  it('patches fields, clears with null and replaces the image list', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    const event = createEvent(db, ana.id, deck.id, { ...newYear, arrivalText: 'Happy new year' });
    const updated = updateEvent(db, ana.id, deck.id, event?.id ?? '', {
      arrivalText: null,
      timeZone: 'Asia/Singapore',
      images: [],
    });
    expect(updated).toMatchObject({ timeZone: 'Asia/Singapore', images: [] });
    expect(updated).not.toHaveProperty('arrivalText');
    expect(updated?.eyebrow).toBe(newYear.eyebrow);
  });

  it('keeps a repeat rule through creating, duplicating and clearing it', () => {
    const deck = createDeck(db, ana.id, { name: 'Birthdays' });
    const repeat = { every: 'year' as const, startYear: 1996 };
    const event = createEvent(db, ana.id, deck.id, { ...newYear, repeat });
    expect(event?.repeat).toEqual(repeat);
    const copy = event && duplicateEvent(db, ana.id, deck.id, event.id);
    expect(copy?.repeat).toEqual(repeat);
    const cleared = event && updateEvent(db, ana.id, deck.id, event.id, { repeat: null });
    expect(cleared && 'repeat' in cleared).toBe(false);
    expect(createEvent(db, ana.id, deck.id, newYear)?.repeat).toBeUndefined();
  });

  it('only touches events of the deck named', () => {
    const winter = createDeck(db, ana.id, { name: 'Winter' });
    const summer = createDeck(db, ana.id, { name: 'Summer' });
    const event = createEvent(db, ana.id, winter.id, newYear);
    expect(updateEvent(db, ana.id, summer.id, event?.id ?? '', { headline: 'x' })).toBeNull();
    expect(deleteEvent(db, ana.id, summer.id, event?.id ?? '')).toBe(false);
  });

  it('duplicates right after the original and reorders exactly', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    const a = createEvent(db, ana.id, deck.id, { ...newYear, headline: 'A' });
    const b = createEvent(db, ana.id, deck.id, { ...newYear, headline: 'B' });
    const copy = duplicateEvent(db, ana.id, deck.id, a?.id ?? '');
    const headlines = () => getDeck(db, ana.id, deck.id)?.events.map((e) => e.headline);
    expect(headlines()).toEqual(['A', 'A', 'B']);
    expect(reorderEvents(db, ana.id, deck.id, [b?.id ?? '', a?.id ?? ''])).toBe(false);
    expect(reorderEvents(db, ana.id, deck.id, [b?.id ?? '', copy?.id ?? '', a?.id ?? ''])).toBe(
      true,
    );
    expect(getDeck(db, ana.id, deck.id)?.events.map((e) => e.id)).toEqual([b?.id, copy?.id, a?.id]);
  });

  it(`stops at ${MAX_EVENTS} events`, () => {
    const deck = createDeck(db, ana.id, { name: 'Many' });
    for (let i = 0; i < MAX_EVENTS; i++)
      createEvent(db, ana.id, deck.id, { ...newYear, images: [] });
    expect(() => createEvent(db, ana.id, deck.id, newYear)).toThrow(ConflictError);
  });

  it('adds several events at once after the last, all or none, and only for editors', () => {
    const deck = createDeck(db, ana.id, { name: 'Imported', events: [newYear] });
    const added = createEvents(db, ana.id, deck.id, [
      { ...newYear, headline: 'One' },
      { ...newYear, headline: 'Two', repeat: { every: 'year', startYear: 1990 } },
    ]);
    expect(added?.map((e) => e.headline)).toEqual(['One', 'Two']);
    expect(getDeck(db, ana.id, deck.id)?.events.map((e) => e.headline)).toEqual([
      newYear.headline,
      'One',
      'Two',
    ]);
    expect(createEvents(db, ben.id, deck.id, [newYear])).toBeNull();
    const many = Array.from({ length: MAX_EVENTS - 2 }, () => newYear);
    expect(() => createEvents(db, ana.id, deck.id, many)).toThrow(/room for 97 more/);
    expect(getDeck(db, ana.id, deck.id)?.events).toHaveLength(3);
  });
});

describe('settings', () => {
  it('starts from the defaults and keeps changes', () => {
    expect(getSettings(db)).toEqual(DEFAULT_SETTINGS);
    updateSettings(db, { registration: 'open' });
    expect(getSettings(db)).toEqual({ ...DEFAULT_SETTINGS, registration: 'open' });
  });

  it('keeps search engines out, the update check off and embeds credited when an older row lacks them', () => {
    const older: Partial<InstanceSettings> = { ...DEFAULT_SETTINGS, registration: 'open' };
    delete older.searchIndexing;
    delete older.updateCheck;
    delete older.embedCredit;
    db.insert(settings)
      .values({ key: 'instance', value: older as InstanceSettings })
      .run();
    expect(getSettings(db)).toEqual({
      ...DEFAULT_SETTINGS,
      registration: 'open',
      searchIndexing: false,
      updateCheck: false,
      embedCredit: true,
    });
    expect(updateSettings(db, { searchIndexing: true }).searchIndexing).toBe(true);
  });
});

describe('openDatabase', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'daymark-db-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('creates the file and its folder, and reopening keeps the data', () => {
    const path = join(dir, 'nested', 'daymark.db');
    const first = openDatabase({ path });
    const user = createUser(first.db, { email: 'cy@example.com', name: 'Cy', role: 'admin' });
    createDeck(first.db, user.id, { name: 'Kept' });
    first.close();
    const again = openDatabase({ path });
    expect(listDecks(again.db, user.id).map((d) => d.name)).toEqual(['Kept']);
    again.close();
  });
});

describe('decks search engines may find (M30)', () => {
  const linked = (name: string, owner: User = ana) => {
    const deck = createDeck(db, owner.id, { name });
    return updateDeck(db, owner.id, deck.id, { access: 'link', discoverable: true });
  };

  it('lists only enabled decks shared by link whose owner chose so', () => {
    const open = linked('Harbour Lights');
    const off = linked('Bake sale');
    const quiet = createDeck(db, ana.id, { name: 'Family' });
    updateDeck(db, ana.id, quiet.id, { access: 'link' });
    if (!open || !off) throw new Error('no deck');
    updateDeck(db, ana.id, off.id, { enabled: false });
    expect(discoverableDecks(db).map((d) => d.name)).toEqual(['Harbour Lights']);
  });

  it('leaves out password and private decks, and sharing another way switches it off', () => {
    const deck = linked('Harbour Lights');
    if (!deck) throw new Error('no deck');
    updateDeck(db, ana.id, deck.id, { access: 'password', passwordHash: 'scrypt$a$b' });
    expect(discoverableDecks(db)).toEqual([]);
    expect(getDeck(db, ana.id, deck.id)?.discoverable).toBe(false);
    updateDeck(db, ana.id, deck.id, { access: 'link' });
    expect(discoverableDecks(db)).toEqual([]);
  });

  it('leaves out a disabled owner’s decks', () => {
    linked('Harbour Lights');
    linked('Club season', ben);
    db.update(users).set({ banned: true }).where(eq(users.id, ben.id)).run();
    expect(discoverableDecks(db).map((d) => d.name)).toEqual(['Harbour Lights']);
  });

  it('starts a copy off', () => {
    const deck = linked('Harbour Lights');
    if (!deck) throw new Error('no deck');
    const copy = duplicateDeck(db, ana.id, deck.id);
    expect(copy).toMatchObject({ access: 'link', discoverable: false });
  });
});

describe('deck photographs (M44)', () => {
  const photos = [
    {
      source: { kind: 'upload' as const, key: 'uploads/ana/fjord.webp' },
      focus: { x: 0.2, y: 0.4 },
    },
    { source: { kind: 'url' as const, url: 'https://example.com/dusk.jpg' }, alt: 'The harbour' },
  ];

  it('keeps the deck’s photographs in order, replaced whole, valid by the core schema', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    expect(deck.images).toEqual([]);
    const saved = updateDeck(db, ana.id, deck.id, { images: photos });
    expect(saved?.images?.map((i) => i.source)).toEqual(photos.map((p) => p.source));
    expect(saved?.images?.[0]?.focus).toEqual({ x: 0.2, y: 0.4 });
    expect(saved?.images?.[1]?.alt).toBe('The harbour');
    expect(DeckSchema.safeParse(saved).success).toBe(true);
    // A change that doesn't name them leaves them be.
    expect(updateDeck(db, ana.id, deck.id, { name: 'Winter 2027' })?.images).toHaveLength(2);
    const reordered = updateDeck(db, ana.id, deck.id, { images: [...photos].reverse() });
    expect(reordered?.images?.map((i) => i.source.kind)).toEqual(['url', 'upload']);
    expect(updateDeck(db, ana.id, deck.id, { images: [] })?.images).toEqual([]);
  });

  it('shows and changes them only for the deck’s members: a stranger and a removed member get nothing', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    updateDeck(db, ana.id, deck.id, { images: photos });
    expect(getDeck(db, ben.id, deck.id)).toBeNull();
    expect(updateDeck(db, ben.id, deck.id, { images: [] })).toBeNull();
    expect(listDecks(db, ben.id)).toEqual([]);
    addMemberByEmail(db, deck.id, 'ben@example.com', 'viewer');
    expect(getDeck(db, ben.id, deck.id)?.images).toHaveLength(2);
    // A viewer sees them but can't change them.
    expect(updateDeck(db, ben.id, deck.id, { images: [] })).toBeNull();
    removeMember(db, deck.id, ben.id);
    expect(getDeck(db, ben.id, deck.id)).toBeNull();
    expect(getDeck(db, ana.id, deck.id)?.images).toHaveLength(2);
  });

  it('copies them with a duplicated deck and brings them in with an import', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    updateDeck(db, ana.id, deck.id, { images: photos });
    const copy = duplicateDeck(db, ana.id, deck.id);
    expect(copy?.images?.map((i) => i.source)).toEqual(photos.map((p) => p.source));
    expect(copy?.images?.[0]?.id).not.toBe(getDeck(db, ana.id, deck.id)?.images?.[0]?.id);
    const imported = importDeck(db, ana.id, {
      name: 'Brought in',
      slug: null,
      enabled: true,
      showOnDashboard: true,
      access: 'private',
      order: 'chronological',
      theme: {},
      images: photos,
      events: [],
    });
    expect(imported.images).toHaveLength(2);
  });

  it('counts its uploads as in use, and lets them go with the deck', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    updateDeck(db, ana.id, deck.id, { images: photos });
    expect(uploadsInUse(db, 'uploads/ana').has('uploads/ana/fjord.webp')).toBe(true);
    expect(uploadKeysInUse(db, ['uploads/ana/fjord.webp']).size).toBe(1);
    deleteDeck(db, ana.id, deck.id);
    expect(uploadKeysInUse(db, ['uploads/ana/fjord.webp']).size).toBe(0);
  });

  it('looks many keys up a few dozen at a time, finding a used one in any batch (M46)', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    updateDeck(db, ana.id, deck.id, { images: photos });
    const fjord = 'uploads/ana/fjord.webp';
    const filler = (n: number) =>
      Array.from({ length: n }, (_, i) => `uploads/ana/none-${String(i)}`);
    // The used key lands in the third batch, past what one query may bind on a Durable Object.
    const keys = [...filler(KEYS_PER_QUERY * 2 + 3), fjord, ...filler(4)];
    expect([...uploadKeysInUse(db, keys)]).toEqual([fjord]);
  });
});
