// Tests for deck view counts.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type Db } from './client';
import { createDeck, deleteDeck, duplicateDeck } from './decks';
import { createUser, type User } from './users';
import { deckViewDays, recordView, viewTotals } from './views';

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

describe('deck views', () => {
  it('adds visits up per deck and day', () => {
    const winter = createDeck(db, ana.id, { name: 'Winter' });
    const summer = createDeck(db, ana.id, { name: 'Summer' });
    recordView(db, winter.id, '2027-01-01');
    recordView(db, winter.id, '2027-01-01');
    recordView(db, winter.id, '2027-01-03');
    recordView(db, summer.id, '2026-11-01');

    expect(viewTotals(db, ana.id, '2027-01-01', '2027-01-30')).toEqual({ [winter.id]: 3 });
    expect(viewTotals(db, ana.id, '2026-11-01', '2027-01-30')).toEqual({
      [winter.id]: 3,
      [summer.id]: 1,
    });
    expect(deckViewDays(db, ana.id, winter.id, ['2027-01-01', '2027-01-02', '2027-01-03'])).toEqual(
      [
        { day: '2027-01-01', views: 2 },
        { day: '2027-01-02', views: 0 },
        { day: '2027-01-03', views: 1 },
      ],
    );
  });

  it('shows another owner nothing, admins included', () => {
    const winter = createDeck(db, ana.id, { name: 'Winter' });
    recordView(db, winter.id, '2027-01-01');
    expect(viewTotals(db, ben.id, '2027-01-01', '2027-01-01')).toEqual({});
    expect(deckViewDays(db, ben.id, winter.id, ['2027-01-01'])).toBeNull();
  });

  it('starts a copy at nothing and goes with a deleted deck', () => {
    const winter = createDeck(db, ana.id, { name: 'Winter' });
    recordView(db, winter.id, '2027-01-01');
    const copy = duplicateDeck(db, ana.id, winter.id);
    expect(copy && deckViewDays(db, ana.id, copy.id, ['2027-01-01'])).toEqual([
      { day: '2027-01-01', views: 0 },
    ]);
    deleteDeck(db, ana.id, winter.id);
    expect(viewTotals(db, ana.id, '2027-01-01', '2027-01-01')).toEqual({});
  });
});
