// Tests for personal access tokens, webhooks and photo credits.
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type Db } from './client';
import { createDeck, createEvent, deleteDeck, duplicateDeck, getDeck } from './decks';
import { authenticateToken, createToken, listTokens, revokeToken } from './tokens';
import { createUser, type User } from './users';
import {
  deleteWebhook,
  getWebhook,
  listWebhooks,
  markWebhookChecked,
  recordWebhookCall,
  rotateWebhookSecret,
  setWebhook,
} from './webhooks';

let db: Db;
let close: () => void;
let ana: User;
let ben: User;

beforeEach(() => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  ana = createUser(db, { email: 'ana@example.com', name: 'Ana', role: 'user' });
  ben = createUser(db, { email: 'ben@example.com', name: 'Ben', role: 'admin' });
});
afterEach(() => close());

const T = new Date('2027-01-01T12:00:00Z');
const later = (ms: number) => new Date(T.getTime() + ms);

describe('personal access tokens', () => {
  const make = (user: User, hash: string, expiresAt: Date | null = null) =>
    createToken(db, user.id, {
      name: 'Kitchen frame',
      scope: 'read',
      tokenHash: hash,
      prefix: 'dmk_abcd',
      expiresAt,
    });

  it('finds the owner behind a hash until it runs out', () => {
    make(ana, 'h1', later(60_000));
    expect(authenticateToken(db, 'h1', T)).toEqual({ user: ana, scope: 'read' });
    expect(authenticateToken(db, 'h1', later(60_000))).toBeNull();
    expect(authenticateToken(db, 'nope', T)).toBeNull();
  });

  it('notes when a token was last used', () => {
    const token = make(ana, 'h1');
    expect(listTokens(db, ana.id)[0]?.lastUsedAt).toBeNull();
    authenticateToken(db, 'h1', T);
    expect(listTokens(db, ana.id)).toEqual([{ ...token, lastUsedAt: T.toISOString() }]);
  });

  it('lists and revokes only a person’s own tokens', () => {
    const token = make(ana, 'h1');
    expect(listTokens(db, ben.id)).toEqual([]);
    expect(revokeToken(db, ben.id, token.id)).toBe(false);
    expect(authenticateToken(db, 'h1', T)).not.toBeNull();
    expect(revokeToken(db, ana.id, token.id)).toBe(true);
    expect(authenticateToken(db, 'h1', T)).toBeNull();
  });

  it('stops working while its owner is disabled', () => {
    make(ana, 'h1');
    db.run(sql`update users set banned = 1 where id = ${ana.id}`);
    expect(authenticateToken(db, 'h1', T)).toBeNull();
  });
});

describe('webhooks', () => {
  it('belong to the deck’s owner alone', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    expect(setWebhook(db, ben.id, deck.id, 'https://hooks.example.com/a', 's1', T)).toBeNull();
    expect(setWebhook(db, ana.id, deck.id, 'https://hooks.example.com/a', 's1', T)).toMatchObject({
      url: 'https://hooks.example.com/a',
      secret: 's1',
    });
    expect(getWebhook(db, ben.id, deck.id)).toBeNull();
    expect(rotateWebhookSecret(db, ben.id, deck.id, 's2')).toBeNull();
    expect(deleteWebhook(db, ben.id, deck.id)).toBe(false);
    expect(getWebhook(db, ana.id, deck.id)?.secret).toBe('s1');
  });

  it('keeps the secret and the mark when the address changes', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    setWebhook(db, ana.id, deck.id, 'https://hooks.example.com/a', 's1', T);
    markWebhookChecked(db, deck.id, later(5000));
    setWebhook(db, ana.id, deck.id, 'https://hooks.example.com/b', 'unused', later(9000));
    const [hook] = listWebhooks(db);
    expect(hook).toMatchObject({ url: 'https://hooks.example.com/b', secret: 's1' });
    expect(hook?.checkedAt).toEqual(later(5000));
    expect(rotateWebhookSecret(db, ana.id, deck.id, 's2')?.secret).toBe('s2');
  });

  it('lists each with its deck, and records how a call went', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    createEvent(db, ana.id, deck.id, {
      localDateTime: '2027-01-02T09:00',
      timeZone: 'Europe/Copenhagen',
      headline: 'Ski trip',
    });
    setWebhook(db, ana.id, deck.id, 'https://hooks.example.com/a', 's1', T);
    expect(listWebhooks(db).map((h) => h.deck.events.map((e) => e.headline))).toEqual([
      ['Ski trip'],
    ]);
    recordWebhookCall(db, deck.id, { at: T, status: 500, error: 'Server error' });
    expect(getWebhook(db, ana.id, deck.id)).toMatchObject({
      lastSentAt: T.toISOString(),
      lastStatus: 500,
      lastError: 'Server error',
    });
  });

  it('skips decks of disabled owners, isn’t copied, and goes with its deck', () => {
    const deck = createDeck(db, ana.id, { name: 'Winter' });
    setWebhook(db, ana.id, deck.id, 'https://hooks.example.com/a', 's1', T);
    const copy = duplicateDeck(db, ana.id, deck.id);
    expect(copy && getWebhook(db, ana.id, copy.id)).toBeNull();
    db.run(sql`update users set banned = 1 where id = ${ana.id}`);
    expect(listWebhooks(db)).toEqual([]);
    deleteDeck(db, ana.id, deck.id);
    expect(db.all(sql`select * from webhooks`)).toEqual([]);
  });
});

describe('photo credits', () => {
  it('are kept with an image and copied with its deck', () => {
    const credit = {
      provider: 'unsplash' as const,
      name: 'Rui Prado',
      url: 'https://unsplash.com/@ruiprado',
    };
    const deck = createDeck(db, ana.id, {
      name: 'Lisbon',
      events: [
        {
          localDateTime: '2027-03-14T18:00',
          timeZone: 'Europe/Lisbon',
          headline: 'Fado night',
          images: [{ source: { kind: 'url', url: 'https://images.example.com/a.jpg' }, credit }],
        },
      ],
    });
    expect(getDeck(db, ana.id, deck.id)?.events[0]?.images[0]?.credit).toEqual(credit);
    const copy = duplicateDeck(db, ana.id, deck.id);
    expect(copy?.events[0]?.images[0]?.credit).toEqual(credit);
  });
});
