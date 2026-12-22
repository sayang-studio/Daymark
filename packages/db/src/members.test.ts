// Tests for members, stale saves and deck invitations.
import type { EventCreate } from '@daymark/core';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type Db } from './client';
import {
  StaleError,
  createDeck,
  createEvent,
  deleteDeck,
  deleteEvent,
  duplicateDeck,
  getDeck,
  listDecks,
  reorderDecks,
  reorderEvents,
  updateDeck,
  updateEvent,
} from './decks';
import { claimInvite, createInvite, listOpenInvites, withdrawInvite } from './invites';
import {
  MemberError,
  addMemberByEmail,
  createDeckInvite,
  deckRole,
  findDeckInvite,
  handOverDecks,
  joinDeck,
  listDeckInvites,
  listMembers,
  removeMember,
  setMemberRole,
  withdrawDeckInvite,
} from './members';
import { users } from './schema';
import { createUser, type User } from './users';
import { deckViewDays, recordView, viewTotals } from './views';
import { getWebhook, listWebhooks, setWebhook } from './webhooks';

let db: Db;
let close: () => void;
let ana: User;
let ben: User;
let cy: User;
let dot: User;

const party: EventCreate = {
  localDateTime: '2027-06-12T19:00',
  timeZone: 'Europe/Copenhagen',
  headline: 'The party',
};

beforeEach(() => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  ana = createUser(db, { email: 'ana@example.com', name: 'Ana', role: 'admin' });
  ben = createUser(db, { email: 'ben@example.com', name: 'Ben', role: 'user' });
  cy = createUser(db, { email: 'cy@example.com', name: 'Cy', role: 'user' });
  dot = createUser(db, { email: 'dot@example.com', name: 'Dot', role: 'user' });
  db.update(users).set({ emailVerified: true }).run();
});
afterEach(() => close());

/** Ana's deck with one moment, shared with Ben as editor and Cy as viewer. */
function sharedDeck() {
  const deck = createDeck(db, ana.id, { name: 'Ida’s 30th', events: [party] });
  addMemberByEmail(db, deck.id, 'BEN@example.com ', 'editor');
  addMemberByEmail(db, deck.id, 'cy@example.com', 'viewer');
  const event = deck.events[0];
  if (!event) throw new Error('no event');
  return { deck, event };
}

describe('members', () => {
  it('make a deck reachable for members only, with what their role allows', () => {
    const { deck, event } = sharedDeck();
    expect(listDecks(db, ben.id).map((d) => d.membership)).toEqual([
      { role: 'editor', sharedBy: { id: ana.id, name: 'Ana' }, members: 3 },
    ]);
    expect(listDecks(db, ana.id)[0]?.membership).toEqual({
      role: 'owner',
      sharedBy: null,
      members: 3,
    });
    expect(getDeck(db, cy.id, deck.id)?.membership.role).toBe('viewer');
    expect(getDeck(db, dot.id, deck.id)).toBeNull();
    expect(listDecks(db, dot.id)).toEqual([]);

    // Editors change moments and words; viewers change nothing; strangers reach nothing.
    expect(updateEvent(db, ben.id, deck.id, event.id, { headline: 'Party!' })?.headline).toBe(
      'Party!',
    );
    expect(createEvent(db, ben.id, deck.id, party)).not.toBeNull();
    expect(updateDeck(db, ben.id, deck.id, { name: 'Ida turns 30' })?.name).toBe('Ida turns 30');
    for (const who of [cy, dot]) {
      expect(updateEvent(db, who.id, deck.id, event.id, { headline: 'x' })).toBeNull();
      expect(createEvent(db, who.id, deck.id, party)).toBeNull();
      expect(deleteEvent(db, who.id, deck.id, event.id)).toBe(false);
      expect(reorderEvents(db, who.id, deck.id, [event.id])).toBe(false);
      expect(updateDeck(db, who.id, deck.id, { name: 'x' })).toBeNull();
      expect(duplicateDeck(db, who.id, deck.id)).toBeNull();
    }
    // Only owners delete.
    expect(deleteDeck(db, ben.id, deck.id)).toBe(false);
    expect(deleteDeck(db, cy.id, deck.id)).toBe(false);
    expect(getDeck(db, ana.id, deck.id)).not.toBeNull();
  });

  it('list a deck’s members, the maker first, and refuse unknown or repeated emails', () => {
    const { deck } = sharedDeck();
    expect(listMembers(db, deck.id).map((m) => [m.name, m.role, m.maker])).toEqual([
      ['Ana', 'owner', true],
      ['Ben', 'editor', false],
      ['Cy', 'viewer', false],
    ]);
    expect(() => addMemberByEmail(db, deck.id, 'nobody@example.com', 'editor')).toThrow(
      MemberError,
    );
    expect(() => addMemberByEmail(db, deck.id, 'ben@example.com', 'owner')).toThrow(
      /already a member/,
    );
  });

  it('take nobody by an address they never confirmed, unless there is no mail to confirm it with', () => {
    const { deck } = sharedDeck();
    db.update(users).set({ emailVerified: false }).where(eq(users.id, dot.id)).run();
    // The same answer as for an address nobody has.
    expect(() => addMemberByEmail(db, deck.id, 'dot@example.com', 'viewer')).toThrow(
      /Nobody here has an account/,
    );
    expect(deckRole(db, dot.id, deck.id)).toBeNull();
    addMemberByEmail(db, deck.id, 'dot@example.com', 'viewer', { unconfirmed: true });
    expect(deckRole(db, dot.id, deck.id)).toBe('viewer');
  });

  it('never take a deck from its maker, whatever other owners do', () => {
    const { deck } = sharedDeck();
    expect(setMemberRole(db, deck.id, ben.id, 'owner')).toBe(true);
    expect(() => setMemberRole(db, deck.id, ana.id, 'viewer')).toThrow(MemberError);
    expect(() => removeMember(db, deck.id, ana.id)).toThrow(MemberError);
    expect(deckRole(db, ana.id, deck.id)).toBe('owner');
  });

  it('take a removed member’s access at once', () => {
    const { deck, event } = sharedDeck();
    expect(removeMember(db, deck.id, ben.id)).toBe(true);
    expect(removeMember(db, deck.id, ben.id)).toBe(false);
    expect(getDeck(db, ben.id, deck.id)).toBeNull();
    expect(updateEvent(db, ben.id, deck.id, event.id, { headline: 'x' })).toBeNull();
    expect(listDecks(db, ben.id)).toEqual([]);
  });

  it('keep each person’s own dashboard order, shared decks included', () => {
    const { deck } = sharedDeck();
    const own = createDeck(db, ben.id, { name: 'Ben’s trip' });
    expect(listDecks(db, ben.id).map((d) => d.id)).toEqual([deck.id, own.id]);
    expect(reorderDecks(db, ben.id, [own.id])).toBe(false);
    expect(reorderDecks(db, ben.id, [own.id, deck.id])).toBe(true);
    expect(listDecks(db, ben.id).map((d) => d.id)).toEqual([own.id, deck.id]);
    // Ana's order is hers alone.
    expect(listDecks(db, ana.id).map((d) => d.id)).toEqual([deck.id]);
  });

  it('give a copy to whoever made it, alone', () => {
    const { deck } = sharedDeck();
    updateDeck(db, ana.id, deck.id, { access: 'link' });
    const copy = duplicateDeck(db, ben.id, deck.id);
    expect(copy?.membership).toEqual({ role: 'owner', sharedBy: null, members: 1 });
    expect(getDeck(db, ana.id, copy?.id ?? '')).toBeNull();
    // An editor's copy starts private; an owner's keeps its access.
    expect(copy?.access).toBe('private');
    expect(duplicateDeck(db, ana.id, deck.id)?.access).toBe('link');
  });

  it('show view counts to editors and owners, not to viewers', () => {
    const { deck } = sharedDeck();
    recordView(db, deck.id, '2027-01-02');
    expect(viewTotals(db, ben.id, '2027-01-01', '2027-01-31')).toEqual({ [deck.id]: 1 });
    expect(viewTotals(db, cy.id, '2027-01-01', '2027-01-31')).toEqual({});
    expect(deckViewDays(db, cy.id, deck.id, ['2027-01-02'])).toBeNull();
    expect(deckViewDays(db, dot.id, deck.id, ['2027-01-02'])).toBeNull();
  });

  it('let only owners see and set a webhook, which runs with its setter’s rights', () => {
    const { deck } = sharedDeck();
    const now = new Date(0);
    expect(setWebhook(db, ben.id, deck.id, 'http://10.0.0.2/', 's', now)).toBeNull();
    expect(getWebhook(db, ben.id, deck.id)).toBeNull();
    setMemberRole(db, deck.id, ben.id, 'owner');
    expect(setWebhook(db, ben.id, deck.id, 'http://10.0.0.2/', 's', now)).not.toBeNull();
    // Ana is an admin, but Ben set it: the call gets Ben's rights.
    expect(listWebhooks(db).map((w) => w.ownerRole)).toEqual(['user']);
    setWebhook(db, ana.id, deck.id, 'http://10.0.0.2/', 's', now);
    expect(listWebhooks(db).map((w) => w.ownerRole)).toEqual(['admin']);
  });

  it('hand a deck to the next owner when its maker’s account goes', () => {
    const { deck } = sharedDeck();
    const alone = createDeck(db, ana.id, { name: 'Ana’s own' });
    expect(handOverDecks(db, ana.id, { dryRun: true })).toBe(2);
    setMemberRole(db, deck.id, ben.id, 'owner');
    expect(handOverDecks(db, ana.id)).toBe(1);
    expect(listMembers(db, deck.id).find((m) => m.maker)?.name).toBe('Ben');
    expect(getDeck(db, ana.id, alone.id)).not.toBeNull();
  });
});

describe('stale saves', () => {
  it('are refused with the newer moment, never applied over it', () => {
    const { deck, event } = sharedDeck();
    expect(event.version).toBe(1);
    const mine = updateEvent(db, ana.id, deck.id, event.id, { headline: 'Ana’s', version: 1 });
    expect(mine?.version).toBe(2);
    let thrown: unknown;
    try {
      updateEvent(db, ben.id, deck.id, event.id, { headline: 'Ben’s', version: 1 });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(StaleError);
    expect((thrown as StaleError).event.headline).toBe('Ana’s');
    expect(getDeck(db, ana.id, deck.id)?.events[0]?.headline).toBe('Ana’s');
    // Saved again on top of the newer version, it goes through.
    expect(
      updateEvent(db, ben.id, deck.id, event.id, { headline: 'Ben’s', version: 2 })?.version,
    ).toBe(3);
    // A save that names no version (an older script) still works.
    expect(updateEvent(db, ben.id, deck.id, event.id, { visible: false })?.version).toBe(4);
  });
});

describe('deck invitations', () => {
  const later = new Date(Date.now() + 86_400_000);

  it('work once, for the deck and role they name, and stay off the admins’ list', () => {
    const { deck } = sharedDeck();
    const invite = createDeckInvite(db, {
      deckId: deck.id,
      role: 'editor',
      tokenHash: 'h1',
      createdBy: ana.id,
      expiresAt: later,
    });
    expect(listOpenInvites(db, new Date())).toEqual([]);
    expect(withdrawInvite(db, invite.id)).toBe(false);
    expect(listDeckInvites(db, deck.id, new Date()).map((i) => i.role)).toEqual(['editor']);
    expect(findDeckInvite(db, 'h1', new Date())).toMatchObject({
      deckName: 'Ida’s 30th',
      role: 'editor',
      invitedBy: 'Ana',
      byAdmin: true,
    });
    expect(joinDeck(db, 'h1', dot.id, new Date())).toBe(deck.id);
    expect(joinDeck(db, 'h1', dot.id, new Date())).toBeNull();
    expect(deckRole(db, dot.id, deck.id)).toBe('editor');
    expect(listDeckInvites(db, deck.id, new Date())).toEqual([]);
  });

  it('raise a viewer’s role but never lower one', () => {
    const { deck } = sharedDeck();
    const make = (hash: string, role: 'owner' | 'viewer') =>
      createDeckInvite(db, {
        deckId: deck.id,
        role,
        tokenHash: hash,
        createdBy: ana.id,
        expiresAt: later,
      });
    make('up', 'owner');
    make('down', 'viewer');
    joinDeck(db, 'up', cy.id, new Date());
    expect(deckRole(db, cy.id, deck.id)).toBe('owner');
    joinDeck(db, 'down', cy.id, new Date());
    expect(deckRole(db, cy.id, deck.id)).toBe('owner');
  });

  it('can be withdrawn by the deck only, and an admin’s invitation never joins a deck', () => {
    const { deck } = sharedDeck();
    const other = createDeck(db, dot.id, { name: 'Other' });
    const invite = createDeckInvite(db, {
      deckId: deck.id,
      role: 'viewer',
      tokenHash: 'h2',
      createdBy: ana.id,
      expiresAt: later,
    });
    expect(withdrawDeckInvite(db, other.id, invite.id)).toBe(false);
    expect(withdrawDeckInvite(db, deck.id, invite.id)).toBe(true);
    createInvite(db, {
      tokenHash: 'admin',
      email: null,
      role: 'user',
      createdBy: ana.id,
      expiresAt: later,
    });
    expect(joinDeck(db, 'admin', dot.id, new Date())).toBeNull();
    expect(listOpenInvites(db, new Date())).toHaveLength(1);
  });

  it('close when whoever made them is no longer an owner of the deck', () => {
    const { deck } = sharedDeck();
    setMemberRole(db, deck.id, ben.id, 'owner');
    addMemberByEmail(db, deck.id, 'dot@example.com', 'owner');
    const link = (hash: string, by: User) =>
      createDeckInvite(db, {
        deckId: deck.id,
        role: 'owner',
        tokenHash: hash,
        createdBy: by.id,
        expiresAt: later,
      });
    link('by-ben', ben);
    link('by-dot', dot);
    link('by-ana', ana);
    setMemberRole(db, deck.id, ben.id, 'viewer');
    removeMember(db, deck.id, dot.id);
    const now = new Date();
    expect(listDeckInvites(db, deck.id, now)).toHaveLength(1);
    expect(findDeckInvite(db, 'by-ben', now)).toBeNull();
    expect(joinDeck(db, 'by-ben', cy.id, now)).toBeNull();
    expect(joinDeck(db, 'by-dot', cy.id, now)).toBeNull();
    expect(claimInvite(db, 'by-dot', now)).toBeNull();
    expect(deckRole(db, cy.id, deck.id)).toBe('viewer');
    // The maker's own link still works.
    expect(joinDeck(db, 'by-ana', cy.id, now)).toBe(deck.id);
    expect(deckRole(db, cy.id, deck.id)).toBe('owner');
  });

  it('close while whoever made them is disabled, and open again after', () => {
    const { deck } = sharedDeck();
    createDeckInvite(db, {
      deckId: deck.id,
      role: 'viewer',
      tokenHash: 'by-ana',
      createdBy: ana.id,
      expiresAt: later,
    });
    const now = new Date();
    db.run(sql`update users set banned = 1 where id = ${ana.id}`);
    expect(findDeckInvite(db, 'by-ana', now)).toBeNull();
    expect(joinDeck(db, 'by-ana', dot.id, now)).toBeNull();
    // Another owner still sees it, and can withdraw it.
    expect(listDeckInvites(db, deck.id, now)).toHaveLength(1);
    db.run(sql`update users set banned = 0 where id = ${ana.id}`);
    expect(findDeckInvite(db, 'by-ana', now)).not.toBeNull();
  });
});
