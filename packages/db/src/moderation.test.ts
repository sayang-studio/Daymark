// Tests for reports, holding a deck and the daily summary.
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type Db } from './client';
import {
  createDeck,
  deleteDeck,
  discoverableDecks,
  duplicateDeck,
  getDeck,
  updateDeck,
} from './decks';
import {
  addReport,
  decksMadeBy,
  hasReported,
  heldDecks,
  holdDeck,
  markSummarySent,
  newReports,
  openReasons,
  openReportCount,
  releaseDeck,
  reportQueue,
  reportSummaryOn,
  resolveReports,
  setReportSummary,
  summaryReaders,
} from './moderation';
import { users } from './schema';
import { createUser, type User } from './users';

let db: Db;
let close: () => void;
let ana: User;
let ben: User;
let cy: User;
let admin: User;

beforeEach(() => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  ana = createUser(db, { email: 'ana@example.com', name: 'Ana', role: 'user' });
  ben = createUser(db, { email: 'ben@example.com', name: 'Ben', role: 'user' });
  cy = createUser(db, { email: 'cy@example.com', name: 'Cy', role: 'user' });
  admin = createUser(db, { email: 'root@example.com', name: 'Root', role: 'admin' });
});
afterEach(() => close());

/** A deck of Ana's that anyone with its link opens, found by search engines. */
function sharedDeck(name = 'Win a cruise') {
  const deck = createDeck(db, ana.id, { name });
  updateDeck(db, ana.id, deck.id, { access: 'link', discoverable: true });
  return deck;
}

const report = (
  deckId: string,
  by: User,
  reason: 'spam' | 'abuse' = 'spam',
  at = 10,
  note?: string,
) =>
  addReport(db, {
    kind: 'deck',
    targetId: deckId,
    deckId,
    reporterId: by.id,
    reason,
    note,
    at: new Date(at),
  });

describe('reports', () => {
  it('takes one report per person per item, whatever became of the first', () => {
    const deck = sharedDeck();
    expect(report(deck.id, ben)).toBe('added');
    expect(report(deck.id, ben, 'abuse')).toBe('duplicate');
    expect(hasReported(db, 'deck', deck.id, ben.id)).toBe(true);
    expect(hasReported(db, 'deck', deck.id, cy.id)).toBe(false);
    resolveReports(db, 'deck', deck.id, 'dismissed', admin.id, new Date(20));
    expect(report(deck.id, ben)).toBe('duplicate');
  });

  it('groups open reports by item, counting reasons, with notes for admins', () => {
    const deck = sharedDeck();
    const other = sharedDeck('Cheap watches');
    report(deck.id, ben, 'spam', 10, 'Asks for card details');
    report(deck.id, cy, 'abuse', 30);
    report(other.id, cy, 'spam', 20);
    const queue = reportQueue(db, true);
    expect(queue.map((g) => [g.deck.name, g.count])).toEqual([
      ['Win a cruise', 2],
      ['Cheap watches', 1],
    ]);
    const first = queue[0];
    expect(first?.reasons).toEqual({ spam: 1, abuse: 1 });
    expect(first?.notes).toEqual([
      { reason: 'spam', note: 'Asks for card details', by: 'Ben', at: new Date(10).toISOString() },
    ]);
    expect(first?.deck.inSearch).toBe(true);
    expect(first?.deck.maker).toMatchObject({ id: ana.id, name: 'Ana', disabled: false });
    expect(first?.firstAt).toBe(new Date(10).toISOString());
    expect(first?.lastAt).toBe(new Date(30).toISOString());
    expect(reportQueue(db, false)[0]?.deck.inSearch).toBe(false);
    expect(openReasons(db, 'deck', deck.id).sort()).toEqual(['abuse', 'spam']);
    expect(openReportCount(db)).toBe(3);
  });

  it('closes every open report of an item at once', () => {
    const deck = sharedDeck();
    report(deck.id, ben);
    report(deck.id, cy);
    expect(resolveReports(db, 'deck', deck.id, 'actioned', admin.id, new Date(50))).toBe(2);
    expect(reportQueue(db, true)).toEqual([]);
    expect(resolveReports(db, 'deck', deck.id, 'actioned', admin.id, new Date(50))).toBe(0);
  });

  it('goes with its deck and with its reporter', () => {
    const deck = sharedDeck();
    report(deck.id, ben);
    report(deck.id, cy);
    db.delete(users).where(eq(users.id, ben.id)).run();
    expect(openReportCount(db)).toBe(1);
    expect(deleteDeck(db, ana.id, deck.id)).toBe(true);
    expect(openReportCount(db)).toBe(0);
  });
});

describe('holding a deck', () => {
  it('takes it out of search results, and its owners can’t list it again', () => {
    const deck = sharedDeck();
    expect(holdDeck(db, deck.id, 'unlisted', ['spam'], new Date(100))).toBe(true);
    const held = getDeck(db, ana.id, deck.id);
    expect(held?.moderation).toEqual({
      action: 'unlisted',
      at: new Date(100).toISOString(),
      reasons: ['spam'],
    });
    expect(held?.discoverable).toBe(false);
    expect(held?.enabled).toBe(true);
    expect(discoverableDecks(db)).toEqual([]);
    // The API refuses the switch; even a stored one doesn't list a held deck.
    updateDeck(db, ana.id, deck.id, { discoverable: true });
    expect(discoverableDecks(db)).toEqual([]);
  });

  it('disables it, keeps it disabled when later only unlisted, and lets it go', () => {
    const deck = sharedDeck();
    holdDeck(db, deck.id, 'disabled', ['abuse'], new Date(100));
    holdDeck(db, deck.id, 'unlisted', ['spam'], new Date(200));
    expect(getDeck(db, ana.id, deck.id)).toMatchObject({
      enabled: false,
      moderation: { action: 'disabled', reasons: ['abuse', 'spam'] },
    });
    expect(heldDecks(db).map((d) => [d.name, d.action])).toEqual([['Win a cruise', 'disabled']]);
    // The owner still reaches it, and a copy keeps the hold.
    const copy = duplicateDeck(db, ana.id, deck.id);
    expect(copy?.moderation?.action).toBe('disabled');
    expect(copy?.enabled).toBe(false);

    expect(releaseDeck(db, deck.id, new Date(300))?.action).toBe('disabled');
    expect(getDeck(db, ana.id, deck.id)).toMatchObject({ enabled: true, discoverable: false });
    expect(getDeck(db, ana.id, deck.id)?.moderation).toBeUndefined();
    expect(releaseDeck(db, deck.id, new Date(300))).toBeNull();
    expect(holdDeck(db, 'nope', 'disabled', [], new Date(1))).toBe(false);
  });

  it('leaves a deck its owner had switched off switched off when the hold is lifted', () => {
    const deck = sharedDeck();
    updateDeck(db, ana.id, deck.id, { enabled: false });
    holdDeck(db, deck.id, 'unlisted', ['spam'], new Date(100));
    holdDeck(db, deck.id, 'disabled', ['spam'], new Date(200));
    releaseDeck(db, deck.id, new Date(300));
    expect(getDeck(db, ana.id, deck.id)?.enabled).toBe(false);
  });
});

describe('the daily summary', () => {
  it('is mailed to admins who chose it, from the moment they did', () => {
    const deck = sharedDeck();
    report(deck.id, ben, 'spam', 10);
    setReportSummary(db, admin.id, true, new Date(20));
    // Switching on again keeps the mark.
    setReportSummary(db, admin.id, true, new Date(25));
    expect(reportSummaryOn(db, admin.id)).toBe(true);
    // Only admins read it.
    setReportSummary(db, ben.id, true, new Date(20));
    report(deck.id, cy, 'abuse', 30);
    const readers = summaryReaders(db);
    expect(readers.map((r) => [r.email, r.since.getTime()])).toEqual([['root@example.com', 20]]);
    expect(newReports(db, new Date(20), new Date(40))).toEqual([
      { deckId: deck.id, name: 'Win a cruise', reasons: { abuse: 1 } },
    ]);
    markSummarySent(db, admin.id, new Date(40));
    expect(summaryReaders(db)[0]?.since.getTime()).toBe(40);
    setReportSummary(db, admin.id, false, new Date(50));
    expect(summaryReaders(db)).toEqual([]);
  });
});

describe('deck quota', () => {
  it('counts the decks someone made, not those shared with them', () => {
    createDeck(db, ana.id, { name: 'One' });
    createDeck(db, ana.id, { name: 'Two' });
    expect(decksMadeBy(db, ana.id)).toBe(2);
    expect(decksMadeBy(db, ben.id)).toBe(0);
  });
});
