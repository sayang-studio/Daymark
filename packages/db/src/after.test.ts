// Tests for memories, the archive and a year in review.
import { DeckSchema, zonedToInstant, type EventCreate } from '@daymark/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type Db } from './client';
import {
  createDeck,
  duplicateDeck,
  getDeck,
  listDecks,
  makeYearInReview,
  updateDeck,
  updateEvent,
  uploadsInUse,
} from './decks';
import { insertMember } from './members';
import { createUser, type User } from './users';

let db: Db;
let close: () => void;
let ana: User;
let ben: User;
let cat: User;

const now = zonedToInstant('2026-12-05T12:00', 'Europe/Copenhagen');
const moment = (headline: string, localDateTime: string): EventCreate => ({
  localDateTime,
  timeZone: 'Europe/Copenhagen',
  headline,
  images: [{ source: { kind: 'upload', key: 'uploads/ana/own.jpg' } }],
});
const album = {
  note: 'That rooftop',
  images: [
    { source: { kind: 'upload' as const, key: 'uploads/ana/day-1.jpg' }, alt: 'Tram' },
    { source: { kind: 'url' as const, url: 'https://images.example.com/day-2.jpg' } },
  ],
};

beforeEach(() => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  ana = createUser(db, { email: 'ana@example.com', name: 'Ana', role: 'user' });
  ben = createUser(db, { email: 'ben@example.com', name: 'Ben', role: 'user' });
  cat = createUser(db, { email: 'cat@example.com', name: 'Cat', role: 'user' });
});
afterEach(() => close());

describe('memories', () => {
  it('keep a note and an album apart from the moment’s own photographs', () => {
    const deck = createDeck(db, ana.id, {
      name: 'Lisbon',
      events: [moment('Lift off', '2026-10-25T08:00')],
    });
    const event = deck.events[0];
    if (!event) throw new Error('fixture');
    const saved = updateEvent(db, ana.id, deck.id, event.id, { memory: album });
    expect(saved?.images.map((i) => i.source)).toEqual([
      { kind: 'upload', key: 'uploads/ana/own.jpg' },
    ]);
    expect(saved?.memory?.note).toBe('That rooftop');
    expect(saved?.memory?.images.map((i) => i.alt ?? null)).toEqual(['Tram', null]);
    expect(DeckSchema.safeParse(getDeck(db, ana.id, deck.id)).success).toBe(true);

    // Changing the moment's photographs leaves the album alone, and the other way round.
    const swapped = updateEvent(db, ana.id, deck.id, event.id, {
      images: [{ source: { kind: 'url', url: 'https://images.example.com/new.jpg' } }],
    });
    expect(swapped?.memory?.images).toHaveLength(2);
    const trimmed = updateEvent(db, ana.id, deck.id, event.id, {
      memory: { images: album.images.slice(1) },
    });
    expect(trimmed?.images).toHaveLength(1);
    expect(trimmed?.memory).toMatchObject({ images: [{ source: { kind: 'url' } }] });
    expect(trimmed?.memory?.note).toBeUndefined();

    // An album keeps its uploads in use, so deleting an account doesn't take them.
    updateEvent(db, ana.id, deck.id, event.id, { memory: album });
    expect(uploadsInUse(db, 'uploads/ana').has('uploads/ana/day-1.jpg')).toBe(true);

    const undone = updateEvent(db, ana.id, deck.id, event.id, { memory: null });
    expect(undone?.memory).toBeUndefined();
    expect(uploadsInUse(db, 'uploads/ana').has('uploads/ana/day-1.jpg')).toBe(false);
  });

  it('can’t be made by someone who isn’t an editor', () => {
    const deck = createDeck(db, ana.id, {
      name: 'Lisbon',
      events: [moment('Lift off', '2026-10-25T08:00')],
    });
    insertMember(db, deck.id, ben.id, 'viewer');
    const id = deck.events[0]?.id ?? '';
    expect(updateEvent(db, ben.id, deck.id, id, { memory: album })).toBeNull();
    expect(updateEvent(db, cat.id, deck.id, id, { memory: album })).toBeNull();
    expect(getDeck(db, ana.id, deck.id)?.events[0]?.memory).toBeUndefined();
  });
});

describe('archive', () => {
  it('archives and brings back a deck, and a copy is never archived', () => {
    const deck = createDeck(db, ana.id, {
      name: 'Lisbon',
      events: [moment('Lift off', '2026-10-25T08:00')],
    });
    const archived = updateDeck(db, ana.id, deck.id, {
      archive: { link: false },
      afterDay: 'memories',
    });
    expect(archived?.archived?.link).toBe(false);
    expect(archived?.afterDay).toBe('memories');
    // Opening its link again keeps the day it was archived.
    const relinked = updateDeck(db, ana.id, deck.id, { archive: { link: true } });
    expect(relinked?.archived).toEqual({ at: archived?.archived?.at, link: true });
    expect(duplicateDeck(db, ana.id, deck.id)?.archived).toBeUndefined();
    expect(updateDeck(db, ana.id, deck.id, { archive: null })?.archived).toBeUndefined();
  });
});

describe('a year in review', () => {
  it('gathers the year’s memories from decks someone owns or edits, oldest first', () => {
    const lisbon = createDeck(db, ana.id, {
      name: 'Lisbon',
      events: [moment('Lift off', '2026-10-25T08:00'), moment('Next year', '2027-03-01T08:00')],
    });
    const lift = lisbon.events[0]?.id ?? '';
    updateEvent(db, ana.id, lisbon.id, lift, { memory: album });
    // Every past moment in a deck that shows memories counts, with or without an album.
    const party = createDeck(db, ben.id, {
      name: 'Ida’s 30th',
      events: [moment('The party', '2026-03-14T19:00'), moment('Last year', '2025-06-01T12:00')],
    });
    updateDeck(db, ben.id, party.id, { afterDay: 'memories' });
    insertMember(db, party.id, ana.id, 'editor');
    // A deck Ana only views, or isn't on, gives nothing.
    const quiet = createDeck(db, cat.id, {
      name: 'Quiet',
      events: [moment('Hush', '2026-05-01T08:00')],
    });
    updateDeck(db, cat.id, quiet.id, { afterDay: 'memories' });
    insertMember(db, quiet.id, ana.id, 'viewer');

    const review = makeYearInReview(db, ana.id, 2026, now);
    expect(review).toMatchObject({
      name: '2026 in memories',
      access: 'private',
      afterDay: 'memories',
      membership: { role: 'owner', members: 1 },
    });
    expect(review?.events.map((e) => e.headline)).toEqual(['The party', 'Lift off']);
    expect(review?.events[1]?.memory?.images).toHaveLength(2);
    expect(review?.events[0]?.memory).toEqual({ images: [] });
    expect(listDecks(db, ben.id).map((d) => d.name)).toEqual(['Ida’s 30th']);

    // Made again, it doesn't hold the first review's copies beside the memories themselves.
    const again = makeYearInReview(db, ana.id, 2026, now);
    expect(again?.events.map((e) => e.headline)).toEqual(['The party', 'Lift off']);

    expect(makeYearInReview(db, ana.id, 2024, now)).toBeNull();
    expect(makeYearInReview(db, cat.id, 2025, now)).toBeNull();
  });

  it('leaves out a moment still covered by its reveal (M25), note and album with it', () => {
    const deck = createDeck(db, ana.id, {
      name: 'Secrets',
      events: [
        {
          ...moment('Proposal on the pier', '2025-11-20T15:00'),
          reveal: { localDateTime: '2026-12-24T18:00', timeZone: 'Europe/Copenhagen' },
        },
      ],
    });
    updateDeck(db, ana.id, deck.id, { afterDay: 'memories' });
    updateEvent(db, ana.id, deck.id, deck.events[0]?.id ?? '', {
      memory: { note: 'She said yes', images: [] },
    });
    expect(makeYearInReview(db, ana.id, 2025, now)).toBeNull();
    // Once revealed it counts like any other.
    const later = zonedToInstant('2026-12-25T12:00', 'Europe/Copenhagen');
    expect(makeYearInReview(db, ana.id, 2025, later)?.events[0]?.memory?.note).toBe('She said yes');
  });
});
