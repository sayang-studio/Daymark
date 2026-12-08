// Fictional sample decks and events for tests.
import type { Deck, DeckEvent } from './schema';

/** Fictional sample data for tests. */
export function sampleEvent(overrides: Partial<DeckEvent> = {}): DeckEvent {
  return {
    id: 'ev-newyear',
    localDateTime: '2027-01-01T00:00',
    timeZone: 'Europe/Copenhagen',
    eyebrow: 'Aalborg · New Year’s Eve',
    headline: 'Counting down to midnight, together',
    arrivalText: 'Happy new year',
    visible: true,
    images: [{ id: 'img-snow', source: { kind: 'upload', key: 'u/1/snow.jpg' } }],
    ...overrides,
  };
}

export function sampleDeck(overrides: Partial<Deck> = {}): Deck {
  return {
    id: 'deck-winter',
    name: 'Winter, worth waiting for',
    slug: 'winter',
    enabled: true,
    showOnDashboard: true,
    access: 'link',
    order: 'chronological',
    theme: {},
    events: [
      sampleEvent({
        id: 'ev-lisbon',
        localDateTime: '2027-02-14T09:40',
        headline: 'Counting down to a week of sun',
        route: { from: 'AAL', via: 'AMS', to: 'LIS' },
        images: [
          { id: 'img-sea', source: { kind: 'url', url: 'https://images.example.com/sea.jpg' } },
          { id: 'img-dusk', source: { kind: 'library', key: 'library/dusk.jpg' }, alt: 'Dusk' },
        ],
      }),
      sampleEvent(),
      sampleEvent({
        id: 'ev-flat',
        localDateTime: '2026-11-20T15:00',
        headline: 'Moving into the flat by the fjord',
        images: [],
      }),
    ],
    ...overrides,
  };
}
