// The one-time unlock (M52): purchases unlock one account, refunds lock it again, and people who
// already invited editors keep inviting.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type Db } from './client';
import { createDeck } from './decks';
import { addMemberByEmail, createDeckInvite, listDeckInvites } from './members';
import { keepInviters, recordPurchase, refundPurchase, setUnlocked, unlockedOf } from './unlock';
import { eq } from 'drizzle-orm';

import { users } from './schema';
import { createUser } from './users';

let db: Db;
let close: () => void;
const NOW = new Date('2027-01-10T12:00:00Z');
const order = (userId: string, n = 1) => ({
  userId,
  orderId: `GPA.0000-${String(n)}`,
  tokenHash: `hash-${String(n)}`,
  productId: 'unlock',
});

beforeEach(() => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
});
afterEach(() => close());

const person = (name: string) =>
  createUser(db, { email: `${name.toLowerCase()}@example.com`, name, role: 'user' }).id;

describe('purchases', () => {
  it('unlock the buyer once, and never a second account with the same order', () => {
    const ada = person('Ada');
    const sam = person('Sam');
    expect(unlockedOf(db, ada)).toBeNull();
    expect(recordPurchase(db, order(ada))).toBe('unlocked');
    expect(recordPurchase(db, order(ada))).toBe('unlocked');
    expect(unlockedOf(db, ada)).toBe('paid');
    expect(recordPurchase(db, order(sam))).toBe('taken');
    expect(unlockedOf(db, sam)).toBeNull();
  });

  it('lock a bought unlock again on a refund, but not one an admin gave', () => {
    const ada = person('Ada');
    recordPurchase(db, order(ada));
    expect(refundPurchase(db, 'GPA.0000-1', NOW)).toBe(true);
    expect(unlockedOf(db, ada)).toBeNull();
    expect(refundPurchase(db, 'GPA.0000-1', NOW)).toBe(false);
    expect(recordPurchase(db, order(ada))).toBe('refunded');

    const sam = person('Sam');
    recordPurchase(db, order(sam, 2));
    setUnlocked(db, sam, 'granted');
    refundPurchase(db, 'GPA.0000-2', NOW);
    expect(unlockedOf(db, sam)).toBe('granted');
  });

  it('never turn what was kept from before into something a refund takes away', () => {
    const ada = person('Ada');
    setUnlocked(db, ada, 'kept');
    expect(recordPurchase(db, order(ada))).toBe('unlocked');
    expect(unlockedOf(db, ada)).toBe('kept');
    refundPurchase(db, 'GPA.0000-1', NOW);
    expect(unlockedOf(db, ada)).toBe('kept');
  });

  it('take away open links inviting editors when the unlock goes, never those to look', () => {
    const ada = person('Ada');
    recordPurchase(db, order(ada));
    const deck = createDeck(db, ada, { name: 'Harbour' });
    const link = (role: 'editor' | 'viewer', tokenHash: string) =>
      createDeckInvite(db, {
        deckId: deck.id,
        role,
        tokenHash,
        createdBy: ada,
        expiresAt: new Date(NOW.getTime() + 86_400_000),
      });
    link('editor', 'e');
    link('viewer', 'v');
    refundPurchase(db, 'GPA.0000-1', NOW);
    expect(listDeckInvites(db, deck.id, NOW).map((i) => i.role)).toEqual(['viewer']);
  });

  it('outlive the account, so its order can’t unlock anyone after it is gone', () => {
    const ada = person('Ada');
    recordPurchase(db, order(ada));
    db.delete(users).where(eq(users.id, ada)).run();
    expect(recordPurchase(db, order(person('Sam')))).toBe('taken');
  });
});

describe('keepInviters', () => {
  it('keeps the unlock for owners who share with an editor or hold an open link to edit', () => {
    const ada = person('Ada');
    const sam = person('Sam');
    const kim = person('Kim');
    const lou = person('Lou');
    db.update(users).set({ emailVerified: true }).run();
    const shared = createDeck(db, ada, { name: 'Harbour days' });
    addMemberByEmail(db, shared.id, 'sam@example.com', 'editor');
    const looked = createDeck(db, kim, { name: 'Looking only' });
    addMemberByEmail(db, looked.id, 'lou@example.com', 'viewer');
    const linked = createDeck(db, lou, { name: 'Link' });
    createDeckInvite(db, {
      deckId: linked.id,
      role: 'editor',
      tokenHash: 'x',
      createdBy: lou,
      expiresAt: new Date(NOW.getTime() + 86_400_000),
    });
    expect(keepInviters(db, NOW)).toBe(2);
    expect(unlockedOf(db, ada)).toBe('kept');
    expect(unlockedOf(db, lou)).toBe('kept');
    expect(unlockedOf(db, sam)).toBeNull();
    expect(unlockedOf(db, kim)).toBeNull();
  });
});
