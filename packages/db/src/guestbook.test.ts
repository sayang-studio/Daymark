// M32: the guest book's queries. Greetings and reactions stay with their deck, their moment and
// their writer's account; nobody but the writer sees a greeting before it is approved.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type Db } from './client';
import {
  addGuestImage,
  createDeck,
  deleteDeck,
  deleteEvent,
  duplicateDeck,
  getDeck,
  removeGuestImage,
  updateDeck,
  uploadsInUse,
} from './decks';
import {
  addGuestPost,
  clearReaction,
  decideGuestPost,
  deckGuestBook,
  deleteGuestPost,
  guestPhotoCounts,
  guestPhotoKeys,
  guestPostCounts,
  myGuestPhotos,
  publicGuestBook,
  reportableGreeting,
  setReaction,
} from './guestbook';
import { users } from './schema';
import { createUser, type User } from './users';

let db: Db;
let close: () => void;
let ana: User;
let ben: User;
let cy: User;
let deckId = '';
let lake = '';
let trip = '';

beforeEach(() => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  ana = createUser(db, { email: 'ana@example.com', name: 'Ana', role: 'user' });
  ben = createUser(db, { email: 'ben@example.com', name: 'Ben', role: 'user' });
  cy = createUser(db, { email: 'cy@example.com', name: 'Cy', role: 'user' });
  const deck = createDeck(db, ana.id, {
    name: 'Summer',
    events: [
      { headline: 'Lake house', localDateTime: '2027-07-01T12:00', timeZone: 'Europe/Copenhagen' },
      { headline: 'Road trip', localDateTime: '2027-08-01T12:00', timeZone: 'Europe/Copenhagen' },
    ],
  });
  deckId = deck.id;
  lake = deck.events[0]?.id ?? '';
  trip = deck.events[1]?.id ?? '';
});
afterEach(() => close());

let tick = 0;
const greet = (userId: string, text: string, status: 'pending' | 'approved' = 'pending') =>
  addGuestPost(db, {
    kind: 'greeting',
    deckId,
    eventId: lake,
    userId,
    text,
    status,
    at: new Date((tick += 1)),
  });

it('leaves greetings, reactions and photos in the queue out of a copy of the deck', () => {
  greet(ben.id, 'Waiting');
  greet(cy.id, 'Bring the canoe', 'approved');
  setReaction(db, { deckId, eventId: lake, userId: cy.id, reaction: 'love', at: new Date(1) });
  addGuestPost(db, {
    kind: 'photo',
    deckId,
    eventId: lake,
    userId: ben.id,
    text: '',
    photo: { key: 'uploads/ana/waiting.webp', width: 1200, height: 800 },
    status: 'pending',
    at: new Date(2),
  });
  const copy = duplicateDeck(db, ana.id, deckId);
  const copied = copy?.events.map((e) => e.id) ?? [];
  expect(copied).toHaveLength(2);
  expect(deckGuestBook(db, copy?.id ?? '').posts).toEqual([]);
  expect(guestPhotoKeys(db, { deckId: copy?.id ?? '' })).toEqual([]);
  for (const book of Object.values(publicGuestBook(db, copy?.id ?? '', copied, cy.id))) {
    expect(book.greetings).toEqual([]);
    expect(book.mine).toBeNull();
    expect(Object.values(book.reactions).every((n) => n === 0)).toBe(true);
  }
  expect(copy?.events.flatMap((e) => e.images)).toEqual([]);
  // The original's stay.
  expect(deckGuestBook(db, deckId).posts).toHaveLength(3);
});

describe('greetings', () => {
  it('shows approved greetings to everyone and pending ones to their writer only', () => {
    const waiting = greet(ben.id, 'See you there');
    greet(cy.id, 'Bring the canoe', 'approved');
    const anyone = publicGuestBook(db, deckId, [lake, trip], null);
    expect(anyone[lake]?.greetings.map((g) => g.text)).toEqual(['Bring the canoe']);
    const bens = publicGuestBook(db, deckId, [lake], ben.id);
    expect(bens[lake]?.greetings).toEqual([
      expect.objectContaining({
        text: 'See you there',
        mine: true,
        status: 'pending',
        name: 'Ben',
      }),
      expect.objectContaining({ text: 'Bring the canoe', mine: false }),
    ]);
    expect(decideGuestPost(db, deckId, waiting.id, 'approved', ana.id, new Date(2))?.status).toBe(
      'approved',
    );
    expect(publicGuestBook(db, deckId, [lake], null)[lake]?.greetings).toHaveLength(2);
  });

  it('leaves out moments not asked for, such as covered ones', () => {
    greet(cy.id, 'Secret', 'approved');
    setReaction(db, { deckId, eventId: lake, userId: cy.id, reaction: 'love', at: new Date(1) });
    expect(publicGuestBook(db, deckId, [trip], cy.id)).toEqual({
      [trip]: expect.objectContaining({ greetings: [], mine: null }),
    });
  });

  it('lets only the writer or the deck delete a greeting, and decides only on its own deck', () => {
    const post = greet(ben.id, 'Hello');
    expect(deleteGuestPost(db, post.id, { userId: cy.id })).toBe(false);
    const other = createDeck(db, cy.id, { name: 'Other' });
    expect(deleteGuestPost(db, post.id, { deckId: other.id })).toBe(false);
    expect(decideGuestPost(db, other.id, post.id, 'hidden', cy.id, new Date(2))).toBeNull();
    expect(deleteGuestPost(db, post.id, { userId: ben.id })).toBe(true);
    expect(deckGuestBook(db, deckId).posts).toEqual([]);
  });

  it('counts a writer’s waiting greetings and a moment’s greetings', () => {
    greet(ben.id, 'One');
    greet(ben.id, 'Two', 'approved');
    expect(guestPostCounts(db, deckId, lake, ben.id)).toEqual({ pendingMine: 1, onMoment: 2 });
  });

  it('reports only approved greetings', () => {
    const waiting = greet(ben.id, 'Wait');
    const shown = greet(ben.id, 'Shown', 'approved');
    expect(reportableGreeting(db, waiting.id)).toBeNull();
    expect(reportableGreeting(db, shown.id)).toMatchObject({ deckId, eventId: lake });
  });
});

describe('reactions', () => {
  it('keeps one reaction per person per moment and counts them', () => {
    setReaction(db, { deckId, eventId: lake, userId: ben.id, reaction: 'love', at: new Date(1) });
    setReaction(db, { deckId, eventId: lake, userId: ben.id, reaction: 'cheers', at: new Date(2) });
    setReaction(db, { deckId, eventId: lake, userId: cy.id, reaction: 'cheers', at: new Date(2) });
    const book = publicGuestBook(db, deckId, [lake], ben.id)[lake];
    expect(book?.reactions).toMatchObject({ love: 0, cheers: 2 });
    expect(book?.mine).toBe('cheers');
    expect(deckGuestBook(db, deckId).reactions[lake]?.cheers).toBe(2);
    clearReaction(db, lake, ben.id);
    expect(publicGuestBook(db, deckId, [lake], ben.id)[lake]?.mine).toBeNull();
  });
});

describe('what goes with what', () => {
  it('goes with its moment, its deck and its writer’s account', () => {
    greet(ben.id, 'Moment');
    setReaction(db, { deckId, eventId: lake, userId: ben.id, reaction: 'love', at: new Date(1) });
    expect(deleteEvent(db, ana.id, deckId, lake)).toBe(true);
    expect(deckGuestBook(db, deckId)).toEqual({ posts: [], reactions: {} });

    addGuestPost(db, {
      kind: 'greeting',
      deckId,
      eventId: trip,
      userId: cy.id,
      text: 'Cy',
      status: 'approved',
      at: new Date(1),
    });
    db.delete(users).where(eq(users.id, cy.id)).run();
    expect(deckGuestBook(db, deckId).posts).toEqual([]);

    addGuestPost(db, {
      kind: 'greeting',
      deckId,
      eventId: trip,
      userId: ben.id,
      text: 'Ben',
      status: 'approved',
      at: new Date(1),
    });
    expect(deleteDeck(db, ana.id, deckId)).toBe(true);
    expect(deckGuestBook(db, deckId).posts).toEqual([]);
  });

  it('keeps the deck’s guest book setting', () => {
    const deck = updateDeck(db, ana.id, deckId, { guestBook: { on: true, autoApprove: false } });
    expect(deck?.guestBook).toEqual({ on: true, autoApprove: false });
  });
});

describe('photos from guests (M33)', () => {
  const photo = (userId: string, key: string, eventId = lake) =>
    addGuestPost(db, {
      kind: 'photo',
      deckId,
      eventId,
      userId,
      text: '',
      photo: { key, width: 800, height: 600 },
      status: 'pending',
      at: new Date((tick += 1)),
    });

  it('keeps them apart from greetings, counted per person', () => {
    const first = photo(ben.id, `uploads/${ana.id}/p1`);
    photo(ben.id, `uploads/${ana.id}/p2`, trip);
    greet(ben.id, 'Hello');
    expect(guestPhotoCounts(db, deckId, ben.id)).toEqual({ total: 2, pending: 2 });
    expect(guestPostCounts(db, deckId, lake, ben.id)).toEqual({ pendingMine: 1, onMoment: 1 });
    expect(myGuestPhotos(db, lake, ben.id)).toEqual([
      expect.objectContaining({
        id: first.id,
        photo: { key: `uploads/${ana.id}/p1`, width: 800, height: 600 },
      }),
    ]);
    expect(publicGuestBook(db, deckId, [lake], ben.id)[lake]?.greetings.map((g) => g.text)).toEqual(
      ['Hello'],
    );
    expect(guestPhotoKeys(db, { eventId: trip })).toEqual([`uploads/${ana.id}/p2`]);
    expect(guestPhotoKeys(db, { deckId }).sort()).toEqual([
      `uploads/${ana.id}/p1`,
      `uploads/${ana.id}/p2`,
    ]);
    expect(guestPhotoKeys(db, { userId: cy.id })).toEqual([]);
    expect(guestPhotoKeys(db, { userId: ben.id }).sort()).toEqual([
      `uploads/${ana.id}/p1`,
      `uploads/${ana.id}/p2`,
    ]);
    // Waiting photos sit in the maker's folder, so deleting another account keeps them.
    expect(uploadsInUse(db, `uploads/${ana.id}`).has(`uploads/${ana.id}/p1`)).toBe(true);
  });

  it('joins a moment’s photographs, or its album, and leaves them again', () => {
    const key = `uploads/${ana.id}/p1`;
    expect(addGuestImage(db, deckId, lake, key, 'At the lake', false)).toBe('added');
    expect(addGuestImage(db, deckId, trip, `uploads/${ana.id}/p2`, null, true)).toBe('added');
    const deck = getDeck(db, ana.id, deckId);
    const lakeEvent = deck?.events.find((e) => e.id === lake);
    expect(lakeEvent?.images.map((i) => [i.source, i.alt])).toEqual([
      [{ kind: 'upload', key }, 'At the lake'],
    ]);
    expect(deck?.events.find((e) => e.id === trip)?.memory?.images).toHaveLength(1);
    removeGuestImage(db, deckId, key);
    expect(getDeck(db, ana.id, deckId)?.events.find((e) => e.id === lake)?.images).toEqual([]);
    expect(addGuestImage(db, 'no-deck', lake, key, null, false)).toBeNull();
  });

  it('refuses a photograph once the moment is full', () => {
    for (let i = 0; i < 20; i++) {
      expect(addGuestImage(db, deckId, lake, `uploads/${ana.id}/f${String(i)}`, null, false)).toBe(
        'added',
      );
    }
    expect(addGuestImage(db, deckId, lake, `uploads/${ana.id}/f20`, null, false)).toBe('full');
  });
});
