// Tests for display order, themes and the visitor snapshot.
import { describe, expect, it } from 'vitest';

import { displayOrder, presentDeck, resolveTheme } from './deck';
import { sampleDeck, sampleEvent } from './fixtures';
import { DEFAULT_SETTINGS, DEFAULT_THEME } from './schema';
import { themePreset } from './themes';

const now = Date.parse('2026-12-04T12:00:00Z');
const ids = (events: { id: string }[]) => events.map((e) => e.id);

describe('displayOrder', () => {
  it('sorts a chronological deck by moment, across time zones', () => {
    const deck = sampleDeck({
      events: [
        sampleEvent({
          id: 'cph',
          localDateTime: '2027-01-01T00:00',
          timeZone: 'Europe/Copenhagen',
        }),
        // Midnight in Singapore comes seven hours before midnight in Copenhagen.
        sampleEvent({ id: 'sin', localDateTime: '2027-01-01T00:00', timeZone: 'Asia/Singapore' }),
      ],
    });
    expect(ids(displayOrder(deck, now))).toEqual(['sin', 'cph']);
  });

  it('keeps the owner order for a manual deck and for ties', () => {
    const deck = sampleDeck();
    expect(ids(displayOrder({ ...deck, order: 'manual' }, now))).toEqual([
      'ev-lisbon',
      'ev-newyear',
      'ev-flat',
    ]);
    const tie = [sampleEvent({ id: 'b' }), sampleEvent({ id: 'a' })];
    expect(ids(displayOrder({ order: 'chronological', events: tie }, now))).toEqual(['b', 'a']);
  });

  it('leaves hidden events out', () => {
    const deck = sampleDeck();
    const hidden = deck.events.map((e) => (e.id === 'ev-flat' ? { ...e, visible: false } : e));
    expect(ids(displayOrder({ ...deck, events: hidden }, now))).toEqual([
      'ev-newyear',
      'ev-lisbon',
    ]);
  });
});

describe('resolveTheme', () => {
  it('lets later layers win and unset fields fall through', () => {
    const theme = resolveTheme({ accent: '#111111', scrim: 0.5 }, undefined, { accent: '#222222' });
    expect(theme).toEqual({ ...DEFAULT_THEME, accent: '#222222', scrim: 0.5 });
  });

  it('is the default theme with no layers', () => {
    expect(resolveTheme()).toEqual(DEFAULT_THEME);
  });

  // The order the editor promises: moment, then deck, then the instance default, then Classic.
  const instance = { preset: 'coast' } as const;
  const deck = { preset: 'winter' } as const;
  const moment = { preset: 'party' } as const;

  it('takes the moment’s theme over the deck’s and the instance’s', () => {
    expect(resolveTheme(instance, deck, moment)).toMatchObject({
      preset: 'party',
      ...themePreset('party').tokens,
    });
  });

  it('falls back to the deck’s theme, then the instance’s, then Classic', () => {
    expect(resolveTheme(instance, deck, {})).toMatchObject(themePreset('winter').tokens);
    expect(resolveTheme(instance, {}, undefined)).toMatchObject(themePreset('coast').tokens);
    expect(resolveTheme({}, {}, {})).toMatchObject({
      preset: 'classic',
      ...themePreset('classic').tokens,
    });
  });

  it('keeps the countdown layout and slides when a moment picks another theme', () => {
    const theme = resolveTheme({}, { ...deck, countdown: 'days', slideSeconds: 9 }, moment);
    expect(theme).toMatchObject({ preset: 'party', countdown: 'days', slideSeconds: 9 });
  });

  it('lays a layer’s own colours over its theme, but not over a later layer’s theme', () => {
    expect(resolveTheme({}, { ...deck, accent: '#123456' }).accent).toBe('#123456');
    expect(resolveTheme({}, { ...deck, accent: '#123456' }, moment).accent).toBe(
      themePreset('party').tokens.accent,
    );
    expect(resolveTheme({ accent: '#123456' }, deck).accent).toBe(
      themePreset('winter').tokens.accent,
    );
    expect(resolveTheme({}, deck, { accent: '#654321' }).accent).toBe('#654321');
  });
});

describe('presentDeck', () => {
  it('opens on the next event and fills in what was left empty', () => {
    const presented = presentDeck(sampleDeck(), DEFAULT_SETTINGS, now);
    // A moment whose day is over comes after the upcoming ones (M26).
    expect(ids(presented.events)).toEqual(['ev-newyear', 'ev-lisbon', 'ev-flat']);
    expect(presented.opening).toBe(0);
    const lisbon = presented.events[1];
    expect(lisbon?.instant).toBe(Date.parse('2027-02-14T08:40:00Z'));
    expect(lisbon?.images[0]?.focus).toEqual({ x: 0.5, y: 0.5 });
    expect(lisbon?.images[1]?.alt).toBe('Dusk');
    expect(presented.events[0]?.route).toBeNull();
    expect(presented.description).toBe('');
  });

  it('opens on the most recent event once all have passed', () => {
    const later = Date.parse('2027-06-01T00:00:00Z');
    // Past moments run newest first, so the most recent one leads.
    const presented = presentDeck(sampleDeck(), DEFAULT_SETTINGS, later);
    expect(presented.opening).toBe(0);
    const instants = presented.events.map((event) => event.instant);
    expect(instants[0]).toBe(Math.max(...instants));
  });

  it('is empty with opening -1 for a deck without visible events', () => {
    const presented = presentDeck(sampleDeck({ events: [] }), DEFAULT_SETTINGS, now);
    expect(presented).toMatchObject({ events: [], opening: -1 });
  });

  it('leaves out images from sources the admin switched off', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      imageSources: { uploads: true, library: true, urls: false },
    };
    const lisbon = presentDeck(sampleDeck(), settings, now).events[1];
    expect(lisbon?.images.map((i) => i.source.kind)).toEqual(['library']);
  });

  it('layers the instance, deck and event themes', () => {
    const base = sampleDeck({ theme: { accent: '#333333', kenBurns: false } });
    const settings = { ...DEFAULT_SETTINGS, defaultTheme: { accent: '#111111', slideSeconds: 10 } };
    const deck = {
      ...base,
      events: base.events.map((e) =>
        e.id === 'ev-lisbon' ? { ...e, theme: { accent: '#444444' } } : e,
      ),
    };
    const presented = presentDeck(deck, settings, now);
    const lisbon = presented.events.find((e) => e.id === 'ev-lisbon');
    expect(lisbon?.theme).toMatchObject({ accent: '#444444', kenBurns: false, slideSeconds: 10 });
    expect(presented.events[0]?.theme.accent).toBe('#333333');
  });

  it('never carries access details to visitors', () => {
    const presented = presentDeck(sampleDeck({ access: 'password' }), DEFAULT_SETTINGS, now);
    expect(Object.keys(presented).sort()).toEqual([
      'backdrop',
      'description',
      'events',
      'name',
      'opening',
    ]);
  });
});

describe('repeating moments', () => {
  const birthday = sampleEvent({
    id: 'ev-birthday',
    localDateTime: '2020-06-14T00:00',
    repeat: { every: 'year', startYear: 1996 },
    eyebrow: 'Ana · {years}',
    headline: 'Ana turns {years}',
    arrivalText: 'Happy {years}th, Ana',
  });

  it('sorts by the next time, not the first', () => {
    const deck = sampleDeck();
    deck.events.push(birthday);
    // Next 14 June comes after 14 February and 1 January 2027.
    expect(ids(displayOrder(deck, now))).toEqual([
      'ev-newyear',
      'ev-lisbon',
      'ev-birthday',
      'ev-flat',
    ]);
  });

  it('presents the next time and fills in the years', () => {
    const presented = presentDeck(sampleDeck({ events: [birthday] }), DEFAULT_SETTINGS, now);
    const shown = presented.events[0];
    expect(shown).toMatchObject({
      localDateTime: '2027-06-14T00:00',
      instant: Date.parse('2027-06-13T22:00:00Z'),
      until: Date.parse('2027-06-14T22:00:00Z'),
      repeat: { every: 'year', startYear: 1996, first: '2020-06-14T00:00' },
      years: 31,
      eyebrow: 'Ana · 31',
      headline: 'Ana turns 31',
      arrivalText: 'Happy 31th, Ana',
      template: {
        eyebrow: 'Ana · {years}',
        headline: 'Ana turns {years}',
        arrivalText: 'Happy {years}th, Ana',
      },
    });
    expect(presented.opening).toBe(0);
  });

  it('keeps no template when nothing counts', () => {
    const plain = { ...birthday, repeat: { every: 'year' as const } };
    const shown = presentDeck(sampleDeck({ events: [plain] }), DEFAULT_SETTINGS, now).events[0];
    expect(shown?.template).toBeNull();
    expect(shown?.headline).toBe('Ana turns {years}');
    const once = presentDeck(sampleDeck(), DEFAULT_SETTINGS, now).events[0];
    expect(once).toMatchObject({ repeat: null, until: null, years: null, template: null });
  });
});

describe('the deck’s own photographs (M44)', () => {
  const now = Date.UTC(2026, 11, 1);
  const fjord = { kind: 'upload' as const, key: 'uploads/ana/fjord.webp' };
  const dusk = { kind: 'url' as const, url: 'https://example.com/dusk.jpg' };
  const images = [
    { id: 'd1', source: fjord },
    {
      id: 'd2',
      source: dusk,
      alt: 'Dusk',
      focus: { x: 0.2, y: 0.8 },
    },
  ];

  it('is a backdrop in the deck’s own look, with every detail filled in', () => {
    const deck = sampleDeck({ images, theme: { preset: 'winter', slideSeconds: 9 } });
    const shown = presentDeck(deck, DEFAULT_SETTINGS, now);
    expect(shown.backdrop?.images).toEqual([
      { source: fjord, focus: { x: 0.5, y: 0.5 }, alt: '', credit: null, video: null },
      {
        source: dusk,
        focus: { x: 0.2, y: 0.8 },
        alt: 'Dusk',
        credit: null,
        video: null,
      },
    ]);
    expect(shown.backdrop?.theme.slideSeconds).toBe(9);
    expect(shown.backdrop?.theme.preset).toBe('winter');
  });

  it('is null without photographs, or when the admin switched off every source they use', () => {
    expect(presentDeck(sampleDeck(), DEFAULT_SETTINGS, now).backdrop).toBeNull();
    const off = {
      ...DEFAULT_SETTINGS,
      imageSources: { uploads: false, library: true, urls: false },
    };
    expect(presentDeck(sampleDeck({ images }), off, now).backdrop).toBeNull();
  });

  it('leaves a covered moment carrying nothing of its own, over the deck’s photographs', () => {
    const covered = sampleEvent({
      id: 'secret',
      headline: 'The surprise trip',
      reveal: { localDateTime: '2027-06-01T09:00', timeZone: 'Europe/Copenhagen' },
    });
    const shown = presentDeck(sampleDeck({ images, events: [covered] }), DEFAULT_SETTINGS, now);
    expect(shown.events[0]?.covered).toBe(true);
    expect(shown.events[0]?.images).toEqual([]);
    expect(JSON.stringify(shown.backdrop)).not.toContain('surprise');
  });
});
