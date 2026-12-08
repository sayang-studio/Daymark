// Tests for the deck templates.
import { describe, expect, it } from 'vitest';

import { DeckCreateSchema, type EventCreate, type LibraryImage } from './api';
import { eventInstant } from './deck';
import { fillYears, occurrence } from './recurrence';
import { ThemeIdSchema } from './schema';
import {
  momentStart,
  pickPicture,
  rankPictures,
  template,
  templateDeck,
  TEMPLATES,
  type TemplateMoment,
} from './templates';

const NOW = Date.UTC(2026, 11, 5, 12); // 5 December 2026, noon UTC

/** A new event's time, as `occurrence` reads it. */
const when = (e: EventCreate) => ({
  localDateTime: e.localDateTime,
  timeZone: e.timeZone,
  ...(e.repeat ? { repeat: e.repeat } : {}),
});
const DAY = 24 * 60 * 60 * 1000;

const image = (id: string, alt: string, extra: Partial<LibraryImage> = {}): LibraryImage => ({
  id,
  key: `library/${id}`,
  collectionId: 'c-test',
  collection: 'Test',
  alt,
  width: 2048,
  height: 1365,
  ...extra,
});

const library = [
  image('cake', 'A pink birthday cake with five lit candles'),
  image('lights', 'Party lights over a garden'),
  image('window', 'A plane window above the clouds', { focus: { x: 0.2, y: 0.4 } }),
  image('sea', 'The sun setting over the sea'),
];

describe('templates', () => {
  it('offers trip, birthday, wedding, holidays, advent and one big day, each with a theme', () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual([
      'trip',
      'birthday',
      'wedding',
      'holidays',
      'advent',
      'day',
    ]);
    for (const t of TEMPLATES) {
      expect(ThemeIdSchema.options).toContain(t.theme);
      expect(t.moments.length).toBeGreaterThan(0);
    }
  });

  it('makes a deck the API accepts from every template, with and without pictures', () => {
    for (const t of TEMPLATES) {
      for (const lib of [library, []]) {
        const deck = templateDeck(t, { now: NOW, timeZone: 'Europe/Copenhagen', library: lib });
        expect(DeckCreateSchema.safeParse(deck).success).toBe(true);
        expect(deck.name).toBe(t.deckName);
        expect(deck.theme?.preset).toBe(t.theme);
        expect(deck.events).toHaveLength(t.moments.length);
      }
    }
  });

  it('puts every moment of a template in the future, in the owner’s time zone', () => {
    for (const timeZone of ['Europe/Copenhagen', 'America/Los_Angeles', 'Pacific/Auckland']) {
      // An advent calendar made in December keeps its past doors, already open (reveal.test.ts).
      for (const t of TEMPLATES.filter((t) => t.id !== 'advent')) {
        const deck = templateDeck(t, { now: NOW, timeZone, library: [] });
        for (const event of deck.events ?? []) {
          expect(event.timeZone).toBe(timeZone);
          expect(occurrence(when(event), NOW).instant).toBeGreaterThan(NOW);
        }
      }
    }
  });

  it('gives each moment a different library picture where one matches', () => {
    const deck = templateDeck(template('trip'), {
      now: NOW,
      timeZone: 'Europe/Copenhagen',
      library,
    });
    const keys = (deck.events ?? []).map((e) => e.images?.[0]?.source);
    expect(keys[0]).toEqual({ kind: 'library', key: 'library/window' });
    expect(deck.events?.[0]?.images?.[0]?.focus).toEqual({ x: 0.2, y: 0.4 });
    expect(keys[1]).toEqual({ kind: 'library', key: 'library/sea' });
    // The way home wants the window or the sea again; both are taken, so it shows a gradient.
    expect(deck.events?.[2]?.images).toEqual([]);
  });

  it('keeps a name the owner typed and sets the big day’s countdown to days', () => {
    const deck = templateDeck(template('day'), {
      now: NOW,
      timeZone: 'Europe/Copenhagen',
      library: [],
      name: '  Our move  ',
    });
    expect(deck.name).toBe('Our move');
    expect(deck.theme).toEqual({ preset: 'classic', countdown: 'days' });
  });

  it('counts the birthday’s years and brings the holidays back every year', () => {
    const birthday = templateDeck(template('birthday'), {
      now: NOW,
      timeZone: 'Europe/Copenhagen',
      library: [],
    }).events?.[0];
    if (!birthday) throw new Error('no birthday');
    expect(fillYears(birthday.headline, occurrence(when(birthday), NOW).years)).toBe(
      'Ida turns 30',
    );
    const holidays = templateDeck(template('holidays'), {
      now: NOW,
      timeZone: 'Europe/Copenhagen',
      library: [],
    });
    expect(holidays.events?.every((e) => e.repeat?.every === 'year')).toBe(true);
    const eve = holidays.events?.[1];
    if (!eve) throw new Error('no Christmas Eve');
    expect(new Date(occurrence(when(eve), NOW).instant).toISOString()).toBe(
      '2026-12-24T17:00:00.000Z',
    );
  });
});

describe('momentStart', () => {
  const moment: TemplateMoment = { headline: 'x', inDays: 10, time: '09:00', pictures: [] };

  it('counts days from today in the given time zone', () => {
    // 5 December, 12:00 UTC is already 6 December in Auckland.
    expect(momentStart(moment, NOW, 'Europe/Copenhagen').localDateTime).toBe('2026-12-15T09:00');
    expect(momentStart(moment, NOW, 'Pacific/Auckland').localDateTime).toBe('2026-12-16T09:00');
  });

  it('keeps the wall-clock time across a daylight saving change', () => {
    // 5 December + 120 days is 4 April 2027, after Europe moves its clocks on 28 March.
    const later = momentStart({ ...moment, inDays: 120 }, NOW, 'Europe/Copenhagen');
    expect(later.localDateTime).toBe('2027-04-04T09:00');
    const at = eventInstant({ ...later, timeZone: 'Europe/Copenhagen' }, NOW);
    expect(new Date(at).toISOString()).toBe('2027-04-04T07:00:00.000Z');
    expect(at - NOW).toBeLessThan(121 * DAY);
  });
});

describe('pictures', () => {
  it('picks by the best word first and skips images already used', () => {
    expect(pickPicture(library, ['champagne', 'party lights'])?.id).toBe('lights');
    expect(pickPicture(library, ['party lights', 'cake'], new Set(['lights']))?.id).toBe('cake');
    expect(pickPicture(library, ['fireworks'])).toBeNull();
  });

  it('ranks matching images first and keeps the rest in library order', () => {
    expect(rankPictures(library, ['sun setting', 'plane']).map((i) => i.id)).toEqual([
      'sea',
      'window',
      'cake',
      'lights',
    ]);
  });
});
