import { describe, expect, it } from 'vitest';

import { presentDeck } from './deck';
import {
  canBeDiscoverable,
  compareGallery,
  galleryEntry,
  isDiscoverable,
  zonedIso,
} from './discover';
import { sampleDeck, sampleEvent } from './fixtures';
import { DEFAULT_SETTINGS, type Deck } from './schema';

const NOW = Date.parse('2026-12-05T12:00:00Z');
const ON = { ...DEFAULT_SETTINGS, discoverableDecks: true };

/** A covered moment that is the soonest to come: everything of its own is the secret. */
const secret = sampleEvent({
  id: 'ev-secret',
  localDateTime: '2026-12-20T09:40',
  reveal: { localDateTime: '2026-12-18T18:00', timeZone: 'Europe/Copenhagen' },
  eyebrow: 'SECRET-EYEBROW',
  headline: 'SECRET-HEADLINE',
  route: { from: 'AAL', to: 'SECRET-PLACE' },
  images: [{ id: 'img-secret', source: { kind: 'upload', key: 'u/1/SECRET-KEY.jpg' } }],
});

describe('isDiscoverable', () => {
  const deck = sampleDeck({ discoverable: true });

  it('needs the instance setting, the owner’s choice and a deck anyone with the link opens', () => {
    expect(isDiscoverable(deck, ON)).toBe(true);
    expect(isDiscoverable(deck, DEFAULT_SETTINGS)).toBe(false);
    expect(isDiscoverable(sampleDeck(), ON)).toBe(false);
    expect(isDiscoverable({ ...deck, access: 'password' }, ON)).toBe(false);
    expect(isDiscoverable({ ...deck, access: 'private' }, ON)).toBe(false);
    expect(isDiscoverable({ ...deck, enabled: false }, ON)).toBe(false);
    expect(isDiscoverable({ ...deck, galleryHidden: true }, ON)).toBe(false);
    const archived = { at: '2027-01-02T00:00:00.000Z', link: true };
    expect(isDiscoverable({ ...deck, archived }, ON)).toBe(false);
  });

  it('is offered only for an enabled deck shared by link', () => {
    expect(canBeDiscoverable(deck)).toBe(true);
    expect(canBeDiscoverable({ ...deck, access: 'password' })).toBe(false);
    expect(canBeDiscoverable({ ...deck, enabled: false })).toBe(false);
  });
});

describe('galleryEntry', () => {
  const entry = (deck: Deck, now = NOW) => galleryEntry(presentDeck(deck, ON, now), now);

  it('shows the soonest moment still to come with its photograph', () => {
    const shown = entry(sampleDeck());
    expect(shown.name).toBe('Winter, worth waiting for');
    expect(shown.next).toMatchObject({
      id: 'ev-newyear',
      headline: 'Counting down to midnight, together',
    });
    expect(shown.upcoming.map((m) => m.id)).toEqual(['ev-newyear', 'ev-lisbon']);
    expect(shown.image?.source).toEqual({ kind: 'upload', key: 'u/1/snow.jpg' });
  });

  it('never shows anything of a covered moment, even when it comes first', () => {
    const shown = entry(sampleDeck({ events: [secret, ...sampleDeck().events] }));
    expect(shown.next?.id).toBe('ev-newyear');
    expect(shown.upcoming.map((m) => m.id)).not.toContain('ev-secret');
    expect(JSON.stringify(shown)).not.toMatch(/SECRET|ev-secret/);
    // Only covered moments to come: nothing next, and no picture of the secret.
    const only = entry(sampleDeck({ events: [secret] }));
    expect(only).toMatchObject({ next: null, upcoming: [], image: null });
    expect(JSON.stringify(only)).not.toMatch(/SECRET/);
  });

  it('shows a covered moment once it is revealed', () => {
    const after = Date.parse('2026-12-18T17:00:00Z');
    const shown = entry(sampleDeck({ events: [secret] }), after);
    expect(shown.next).toMatchObject({ id: 'ev-secret', headline: 'SECRET-HEADLINE' });
  });

  it('falls back to a photograph of a past moment, and to none', () => {
    const past = sampleEvent({ localDateTime: '2026-01-01T00:00' });
    expect(entry(sampleDeck({ events: [past] }))).toMatchObject({ next: null });
    expect(entry(sampleDeck({ events: [past] })).image?.source.kind).toBe('upload');
    expect(entry(sampleDeck({ events: [{ ...past, images: [] }] })).image).toBeNull();
  });

  it('leaves out hidden moments', () => {
    const shown = entry(sampleDeck({ events: [sampleEvent({ visible: false })] }));
    expect(shown.upcoming).toEqual([]);
  });
});

describe('compareGallery', () => {
  it('puts the soonest first and decks with nothing to come last, by name', () => {
    const at = (name: string, instant: number | null) => ({
      name,
      description: '',
      image: null,
      upcoming: [],
      next:
        instant === null
          ? null
          : { id: name, eyebrow: '', headline: name, instant, timeZone: 'UTC', image: null },
    });
    const sorted = [at('Zed', null), at('Late', 20), at('Alpha', null), at('Soon', 10)].sort(
      compareGallery,
    );
    expect(sorted.map((e) => e.name)).toEqual(['Soon', 'Late', 'Alpha', 'Zed']);
  });
});

describe('zonedIso', () => {
  it('writes the wall time with the zone’s offset, across a daylight saving change', () => {
    expect(zonedIso(Date.parse('2027-01-01T00:00:00+01:00'), 'Europe/Copenhagen')).toBe(
      '2027-01-01T00:00:00+01:00',
    );
    expect(zonedIso(Date.parse('2027-07-01T09:30:00+02:00'), 'Europe/Copenhagen')).toBe(
      '2027-07-01T09:30:00+02:00',
    );
    expect(zonedIso(Date.parse('2027-03-14T18:00:00-04:00'), 'America/New_York')).toBe(
      '2027-03-14T18:00:00-04:00',
    );
    expect(zonedIso(Date.parse('2027-03-14T18:00:00+05:30'), 'Asia/Kolkata')).toBe(
      '2027-03-14T18:00:00+05:30',
    );
  });
});
