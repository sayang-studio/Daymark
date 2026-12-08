// Tests for reveals: covered moments and when they open.
import { describe, expect, it } from 'vitest';

import { DeckCreateSchema, EventPatchSchema } from './api';
import { presentDeck } from './deck';
import { exportDeck, parseDeckExport } from './export';
import { sampleDeck, sampleEvent } from './fixtures';
import { happenedBetween, nextHappeningAt, nextMoment } from './next';
import { COVERED_HEADLINE, isCovered, revealedOn, revealInstant } from './reveal';
import { DEFAULT_SETTINGS, EventSchema, type Deck } from './schema';
import { template, templateDeck } from './templates';

const NOW = Date.parse('2026-12-05T12:00:00Z');
const HOUR = 3_600_000;

/** A covered trip: its words, picture and route are the secret. */
const secret = sampleEvent({
  id: 'ev-secret',
  localDateTime: '2027-02-14T09:40',
  reveal: { localDateTime: '2026-12-24T18:00', timeZone: 'Europe/Copenhagen' },
  eyebrow: 'SECRET-EYEBROW',
  headline: 'SECRET-HEADLINE',
  arrivalText: 'SECRET-ARRIVAL',
  route: { from: 'AAL', to: 'SECRET-PLACE' },
  images: [
    {
      id: 'img-secret',
      source: { kind: 'upload', key: 'u/1/SECRET-KEY.jpg' },
      alt: 'SECRET-ALT',
    },
  ],
});
const REVEAL = Date.parse('2026-12-24T17:00:00Z');

const deckWith = (...events: Deck['events']) => sampleDeck({ events });

describe('reveal math', () => {
  it('reads the reveal in its own zone and opens at that instant exactly', () => {
    expect(revealInstant(secret)).toBe(REVEAL);
    expect(revealInstant(sampleEvent())).toBeNull();
    expect(isCovered(secret, REVEAL - 1)).toBe(true);
    expect(isCovered(secret, REVEAL)).toBe(false);
    expect(isCovered(sampleEvent(), NOW)).toBe(false);
  });

  it('keeps the wall-clock time across a daylight saving change', () => {
    // 29 March 2027: Copenhagen moves from UTC+1 to UTC+2 at 02:00.
    const spring = { reveal: { localDateTime: '2027-03-29T07:00', timeZone: 'Europe/Copenhagen' } };
    expect(revealInstant(spring)).toBe(Date.parse('2027-03-29T05:00:00Z'));
    const winter = { reveal: { localDateTime: '2027-03-27T07:00', timeZone: 'Europe/Copenhagen' } };
    expect(revealInstant(winter)).toBe(Date.parse('2027-03-27T06:00:00Z'));
  });

  it('says when, with the year only when it is another one', () => {
    expect(revealedOn(REVEAL, 'Europe/Copenhagen', NOW)).toBe('Revealed on 24 December');
    expect(revealedOn(Date.parse('2027-06-23T10:00:00Z'), 'Europe/Copenhagen', NOW)).toBe(
      'Revealed on 23 June 2027',
    );
  });

  it('is part of a moment and of a change to one, and can be cleared', () => {
    expect(EventSchema.safeParse(secret).success).toBe(true);
    expect(
      EventSchema.safeParse({
        ...secret,
        reveal: { localDateTime: '2026-13-01T00:00', timeZone: 'UTC' },
      }).success,
    ).toBe(false);
    expect(EventPatchSchema.safeParse({ reveal: null }).success).toBe(true);
    expect(
      EventPatchSchema.safeParse({ reveal: { localDateTime: '2026-12-24T18:00' } }).success,
    ).toBe(false);
  });
});

describe('a covered moment as visitors see it', () => {
  const deck = deckWith(secret, sampleEvent());

  it('carries nothing of its own but its theme, and counts down to the reveal', () => {
    const presented = presentDeck(deck, DEFAULT_SETTINGS, NOW);
    const covered = presented.events.find((e) => e.id === 'ev-secret');
    expect(covered).toMatchObject({
      covered: true,
      instant: REVEAL,
      localDateTime: '2026-12-24T18:00',
      timeZone: 'Europe/Copenhagen',
      headline: COVERED_HEADLINE,
      eyebrow: '',
      arrivalText: '',
      route: null,
      images: [],
      repeat: null,
      template: null,
      revealedAt: null,
      programme: null,
    });
    expect(JSON.stringify(presented)).not.toMatch(/SECRET|2027-02-14/);
  });

  it('sorts by its reveal, so its place says nothing of its own time', () => {
    const presented = presentDeck(deck, DEFAULT_SETTINGS, NOW);
    // The reveal (24 December) comes before New Year, though the trip itself is in February.
    expect(presented.events.map((e) => e.id)).toEqual(['ev-secret', 'ev-newyear']);
    expect(presented.opening).toBe(0);
  });

  it('opens at the reveal, with the time it opened for the reveal animation', () => {
    const presented = presentDeck(deck, DEFAULT_SETTINGS, REVEAL);
    const open = presented.events.find((e) => e.id === 'ev-secret');
    expect(open).toMatchObject({
      covered: false,
      headline: 'SECRET-HEADLINE',
      revealedAt: REVEAL,
      instant: Date.parse('2027-02-14T08:40:00Z'),
    });
    expect(presented.events.find((e) => e.id === 'ev-newyear')?.revealedAt).toBeNull();
  });

  it('shows everything to the editor’s preview', () => {
    const presented = presentDeck(deck, DEFAULT_SETTINGS, NOW, { uncover: true });
    expect(presented.events.find((e) => e.id === 'ev-secret')).toMatchObject({
      covered: false,
      headline: 'SECRET-HEADLINE',
      revealedAt: null,
    });
  });

  it('travels in the export from format version 5 (M26), so an import keeps the surprise', () => {
    const doc = exportDeck(deck, () => 'images/a.jpg', new Date(NOW).toISOString());
    const parsed = parseDeckExport(JSON.parse(JSON.stringify(doc)));
    expect(parsed.ok && parsed.value.deck.events[0]?.reveal).toEqual(secret.reveal);
  });
});

describe('what is next, and webhooks', () => {
  it('counts down to the reveal under the placeholder, then to the moment', () => {
    const deck = deckWith(secret);
    expect(nextMoment(deck, NOW)).toEqual({
      id: 'ev-secret',
      eyebrow: '',
      headline: COVERED_HEADLINE,
      instant: REVEAL,
      localDateTime: '2026-12-24T18:00',
      timeZone: 'Europe/Copenhagen',
      covered: true,
    });
    expect(nextMoment(deck, REVEAL)).toMatchObject({ headline: 'SECRET-HEADLINE', covered: false });
  });

  it('tells of a reveal before the moment arrives, and of the arrival after', () => {
    const deck = deckWith(secret);
    expect(happenedBetween(deck, REVEAL - HOUR, REVEAL)).toEqual([
      {
        type: 'moment.revealed',
        at: REVEAL,
        moment: expect.objectContaining({ headline: 'SECRET-HEADLINE', covered: false }),
      },
    ]);
    expect(happenedBetween(deck, NOW, REVEAL - 1)).toEqual([]);
    expect(nextHappeningAt(deck, NOW)).toBe(REVEAL);
    expect(nextHappeningAt(deck, REVEAL)).toBe(Date.parse('2027-02-14T08:40:00Z'));
  });

  it('sends only the arrival when a moment opens as it arrives, as advent doors do', () => {
    const door = sampleEvent({
      id: 'door',
      localDateTime: '2026-12-06T07:00',
      reveal: { localDateTime: '2026-12-06T07:00', timeZone: 'Europe/Copenhagen' },
      headline: 'Door 6',
    });
    const at = Date.parse('2026-12-06T06:00:00Z');
    expect(happenedBetween(deckWith(door), at - HOUR, at)).toEqual([
      { type: 'moment.arrived', at, moment: expect.objectContaining({ headline: 'Door 6' }) },
    ]);
  });

  it('keeps a moment that arrives while still covered under its placeholder', () => {
    const late = sampleEvent({
      id: 'late',
      localDateTime: '2026-12-06T07:00',
      reveal: { localDateTime: '2026-12-10T07:00', timeZone: 'Europe/Copenhagen' },
      headline: 'SECRET-HEADLINE',
    });
    const at = Date.parse('2026-12-06T06:00:00Z');
    const [arrived] = happenedBetween(deckWith(late), at - HOUR, at);
    expect(arrived).toMatchObject({ type: 'moment.arrived', moment: { covered: true } });
    expect(JSON.stringify(arrived)).not.toContain('SECRET');
  });
});

describe('the advent calendar template', () => {
  const advent = template('advent');

  it('makes 24 doors in one December, each covered until its own morning', () => {
    const deck = templateDeck(advent, { now: NOW, timeZone: 'Europe/Copenhagen', library: [] });
    expect(DeckCreateSchema.safeParse(deck).success).toBe(true);
    expect(deck.events).toHaveLength(24);
    deck.events?.forEach((event, i) => {
      const day = String(i + 1).padStart(2, '0');
      expect(event.localDateTime).toBe(`2026-12-${day}T07:00`);
      expect(event.reveal).toEqual({
        localDateTime: `2026-12-${day}T07:00`,
        timeZone: 'Europe/Copenhagen',
      });
    });
  });

  it('moves on to next December once Christmas Eve is over', () => {
    const later = Date.parse('2026-12-27T12:00:00Z');
    const deck = templateDeck(advent, { now: later, timeZone: 'Europe/Copenhagen', library: [] });
    expect(deck.events?.[0]?.localDateTime).toBe('2027-12-01T07:00');
    const onEve = Date.parse('2026-12-24T20:00:00Z');
    expect(
      templateDeck(advent, { now: onEve, timeZone: 'Europe/Copenhagen', library: [] }).events?.[0]
        ?.localDateTime,
    ).toBe('2026-12-01T07:00');
  });
});
