// Decks search engines may find (M30): the structured data a discoverable deck's page carries.
// Built only from `indexedDeck`, so a covered moment (M25) never reaches it.

import { deckPath, zonedIso, type IndexedDeck } from '@daymark/core';

import { jsonLd } from './site';

/**
 * A schema.org `Event` for each moment still to come that isn't covered, with its own address
 * and preview card; empty when there is none. `card` gives a moment's card path, or null.
 */
export function deckEventsLd(
  deck: IndexedDeck,
  ref: string,
  baseUrl: URL,
  card: (eventId: string) => string | null,
): string {
  const events = deck.upcoming.map((moment) => {
    const image = card(moment.id);
    return {
      '@context': 'https://schema.org',
      '@type': 'Event',
      name: moment.headline,
      startDate: zonedIso(moment.instant, moment.timeZone),
      eventStatus: 'https://schema.org/EventScheduled',
      // The deck's own address: moment pages stay `noindex` and out of robots.txt.
      url: new URL(deckPath(ref), baseUrl).href,
      ...(moment.eyebrow ? { description: moment.eyebrow } : {}),
      ...(image ? { image: [new URL(image, baseUrl).href] } : {}),
      superEvent: { '@type': 'EventSeries', name: deck.name },
    };
  });
  return events.length > 0 ? jsonLd(events) : '';
}
