// Tests for reminders, push devices and visitors' subscriptions.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { openDatabase, type Db } from './client';
import { createDeck, createEvent, deleteDeck, updateDeck } from './decks';
import { addOrRaise, removeMember } from './members';
import {
  activeReminders,
  addPushDevice,
  addVisitorReminder,
  cleanUpReminders,
  confirmReminder,
  confirmedVisitor,
  countVisitorReminders,
  forgetEndpoint,
  getReminder,
  memberReminders,
  pushDevicesOf,
  removePushDevice,
  setDeckReminders,
  setMomentReminders,
  stopReminder,
} from './reminders';
import { createUser, type User } from './users';

let db: Db;
let close: () => void;
let ana: User;
let ben: User;
let deckId: string;
let eventId: string;
const T = new Date('2027-01-01T12:00:00Z');
const prefs = { offsets: ['week' as const], time: '09:00', mail: true, push: true };
const keys = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) };

beforeEach(() => {
  ({ db, close } = openDatabase({ path: ':memory:' }));
  ana = createUser(db, { email: 'ana@example.com', name: 'Ana', role: 'user' });
  ben = createUser(db, { email: 'ben@example.com', name: 'Ben', role: 'user' });
  const deck = createDeck(db, ana.id, { name: 'Winter' });
  deckId = deck.id;
  updateDeck(db, ana.id, deckId, { access: 'link' });
  const event = createEvent(db, ana.id, deckId, {
    localDateTime: '2027-02-14T15:00',
    timeZone: 'Europe/Copenhagen',
    headline: 'Mira turns 7',
    visible: true,
    images: [],
  });
  eventId = event?.id ?? '';
});
afterEach(() => close());

const visitor = (over: Partial<Parameters<typeof addVisitorReminder>[1]> = {}) =>
  addVisitorReminder(db, {
    deckId,
    eventId: null,
    offsets: ['day'],
    atTime: '09:00',
    target: { email: 'guest@example.com' },
    confirmed: true,
    now: T,
    ...over,
  });

describe('members’ reminders', () => {
  it('are each member’s own, and only for decks they belong to', () => {
    expect(setDeckReminders(db, ana.id, deckId, prefs, T)).toBe(true);
    expect(memberReminders(db, ana.id, deckId)).toEqual({ deck: prefs, moments: {} });
    expect(setDeckReminders(db, ben.id, deckId, prefs, T)).toBe(false);
    expect(memberReminders(db, ben.id, deckId)).toBeNull();
    addOrRaise(db, deckId, ben.id, 'viewer');
    expect(memberReminders(db, ben.id, deckId)).toEqual({ deck: null, moments: {} });
  });

  it('replaces the deck’s choice, and choosing none removes it', () => {
    setDeckReminders(db, ana.id, deckId, prefs, T);
    setDeckReminders(db, ana.id, deckId, { ...prefs, offsets: ['day', 'today'] }, T);
    expect(memberReminders(db, ana.id, deckId)?.deck?.offsets).toEqual(['day', 'today']);
    setDeckReminders(db, ana.id, deckId, { ...prefs, offsets: [] }, T);
    expect(memberReminders(db, ana.id, deckId)?.deck).toBeNull();
  });

  it('keep their mark when changed, so a reminder due before the next pass still goes', () => {
    setDeckReminders(db, ana.id, deckId, prefs, T);
    const later = new Date(T.getTime() + 60_000);
    setDeckReminders(db, ana.id, deckId, { ...prefs, offsets: ['day'] }, later);
    expect(activeReminders(db).map((r) => r.checkedAt)).toEqual([T]);
    const muchLater = new Date(T.getTime() + 86_400_000);
    setDeckReminders(db, ana.id, deckId, prefs, muchLater);
    expect(activeReminders(db).map((r) => r.checkedAt)).toEqual([
      new Date(muchLater.getTime() - 10 * 60_000),
    ]);
  });

  it('lets a moment choose its own, never, or follow the deck again', () => {
    expect(setMomentReminders(db, ana.id, deckId, eventId, ['month'], T)).toBe(true);
    expect(memberReminders(db, ana.id, deckId)?.moments).toEqual({ [eventId]: ['month'] });
    setMomentReminders(db, ana.id, deckId, eventId, [], T);
    expect(memberReminders(db, ana.id, deckId)?.moments).toEqual({ [eventId]: [] });
    setMomentReminders(db, ana.id, deckId, eventId, null, T);
    expect(memberReminders(db, ana.id, deckId)?.moments).toEqual({});
    expect(setMomentReminders(db, ana.id, deckId, 'not-here', ['day'], T)).toBe(false);
  });

  it('go when the member leaves the deck', () => {
    addOrRaise(db, deckId, ben.id, 'editor');
    setDeckReminders(db, ben.id, deckId, prefs, T);
    removeMember(db, deckId, ben.id);
    cleanUpReminders(db, T);
    expect(activeReminders(db).filter((r) => r.userId === ben.id)).toEqual([]);
  });

  it('stop together from any one reminder’s link', () => {
    setDeckReminders(db, ana.id, deckId, prefs, T);
    setMomentReminders(db, ana.id, deckId, eventId, ['day'], T);
    const one = activeReminders(db)[0];
    stopReminder(db, one?.id ?? '');
    expect(memberReminders(db, ana.id, deckId)).toEqual({ deck: null, moments: {} });
  });
});

describe('push devices', () => {
  it('keeps a browser once, and only its owner removes it', () => {
    addPushDevice(db, ana.id, { endpoint: 'https://push.example/1', keys });
    addPushDevice(db, ana.id, { endpoint: 'https://push.example/1', keys });
    expect(pushDevicesOf(db, ana.id)).toHaveLength(1);
    expect(removePushDevice(db, ben.id, 'https://push.example/1')).toBe(false);
    expect(removePushDevice(db, ana.id, 'https://push.example/1')).toBe(true);
    expect(pushDevicesOf(db, ana.id)).toEqual([]);
  });

  it('stay with the member who kept them first', () => {
    addOrRaise(db, deckId, ben.id, 'viewer');
    const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys };
    addPushDevice(db, ana.id, sub);
    addPushDevice(db, ben.id, sub);
    expect(pushDevicesOf(db, ana.id)).toHaveLength(1);
    expect(pushDevicesOf(db, ben.id)).toHaveLength(0);
  });

  it('are forgotten with every subscription when the push service says they’re gone', () => {
    addPushDevice(db, ana.id, { endpoint: 'https://push.example/1', keys });
    visitor({ target: { endpoint: 'https://push.example/1', ...keys } });
    forgetEndpoint(db, 'https://push.example/1');
    expect(pushDevicesOf(db, ana.id)).toEqual([]);
    expect(countVisitorReminders(db, deckId)).toBe(0);
  });
});

describe('visitors’ subscriptions', () => {
  it('replace an older one for the same address on the deck, so nothing comes twice', () => {
    visitor();
    visitor({ offsets: ['week'] });
    visitor({ eventId });
    expect(countVisitorReminders(db, deckId)).toBe(1);
    visitor({ target: { email: 'other@example.com' } });
    expect(countVisitorReminders(db, deckId)).toBe(2);
  });

  it('say when an address is already confirmed', () => {
    visitor({ confirmed: false });
    expect(confirmedVisitor(db, deckId, 'guest@example.com')).toBe(false);
    visitor();
    expect(confirmedVisitor(db, deckId, 'guest@example.com')).toBe(true);
  });

  it('wait for mail to be confirmed', () => {
    const row = visitor({ confirmed: false });
    expect(activeReminders(db)).toEqual([]);
    confirmReminder(db, row?.id ?? '', new Date(T.getTime() + 1000));
    expect(activeReminders(db).map((r) => r.checkedAt)).toEqual([new Date(T.getTime() + 1000)]);
    expect(getReminder(db, row?.id ?? '')?.deckName).toBe('Winter');
  });

  it('are deleted when stopped', () => {
    const row = visitor();
    stopReminder(db, row?.id ?? '');
    expect(countVisitorReminders(db, deckId)).toBe(0);
  });

  it('are deleted when the deck stops being shared, is disabled or is deleted', () => {
    visitor();
    cleanUpReminders(db, T);
    expect(countVisitorReminders(db, deckId)).toBe(1);
    updateDeck(db, ana.id, deckId, { access: 'private' });
    cleanUpReminders(db, T);
    expect(countVisitorReminders(db, deckId)).toBe(0);

    updateDeck(db, ana.id, deckId, { access: 'link', enabled: false });
    visitor();
    cleanUpReminders(db, T);
    expect(countVisitorReminders(db, deckId)).toBe(0);

    updateDeck(db, ana.id, deckId, { enabled: true });
    visitor();
    deleteDeck(db, ana.id, deckId);
    expect(activeReminders(db)).toEqual([]);
  });

  it('are deleted when mail isn’t confirmed within two days', () => {
    visitor({ confirmed: false });
    cleanUpReminders(db, new Date(T.getTime() + 86_400_000));
    expect(countVisitorReminders(db, deckId)).toBe(1);
    cleanUpReminders(db, new Date(T.getTime() + 3 * 86_400_000));
    expect(countVisitorReminders(db, deckId)).toBe(0);
  });
});
