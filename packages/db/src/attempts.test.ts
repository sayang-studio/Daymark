// Tests for counts that hold something back for a while: tries at a password, mails to an address.
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { attemptsSpent, clearAttempts, releaseAttempt, takeAttempt } from './attempts';
import { openDatabase } from './client';
import type { Db } from './db';

let db: Db;
let close: () => void;
beforeEach(() => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
});
afterEach(() => close());

const HOUR = 3600_000;
const at = (hours: number) => new Date(Date.UTC(2031, 5, 1) + hours * HOUR);
/** One of two an hour under a key. */
const take = (key: string, hours: number) =>
  takeAttempt(db, key, { limit: 2, windowMs: HOUR, now: at(hours) });
const rows = () =>
  db.all<{ key: string; count: number }>(sql`select key, count from attempts order by key`);

describe('attempts', () => {
  it('allows as many as the limit within the window, for each key apart', () => {
    expect([take('a', 0), take('a', 0.5), take('a', 0.9)]).toEqual([true, true, false]);
    expect(take('b', 0.9)).toBe(true);
  });

  it('starts over when the window that began with the first one ends', () => {
    take('a', 0);
    take('a', 0.9);
    expect(attemptsSpent(db, 'a', { limit: 2, now: at(0.99) })).toBe(true);
    expect(attemptsSpent(db, 'a', { limit: 2, now: at(1) })).toBe(false);
    expect([take('a', 1), take('a', 1), take('a', 1)]).toEqual([true, true, false]);
  });

  it('counts no higher than the limit, so one given back is one more', () => {
    for (let i = 0; i < 5; i++) take('a', 0);
    releaseAttempt(db, 'a');
    expect([take('a', 0.5), take('a', 0.5)]).toEqual([true, false]);
  });

  it('never goes below none when more are given back than were taken', () => {
    take('a', 0);
    releaseAttempt(db, 'a');
    releaseAttempt(db, 'a');
    expect([take('a', 0), take('a', 0), take('a', 0)]).toEqual([true, true, false]);
  });

  it('forgets a key once it is cleared, and no other', () => {
    for (const key of ['a', 'a', 'b', 'b']) take(key, 0);
    clearAttempts(db, 'a');
    expect([take('a', 0), take('b', 0)]).toEqual([true, false]);
  });

  it('keeps nothing whose window has ended', () => {
    take('a', 0);
    take('b', 0.5);
    take('c', 1.2);
    expect(rows()).toEqual([
      { key: 'b', count: 1 },
      { key: 'c', count: 1 },
    ]);
  });
});
