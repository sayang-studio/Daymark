// The live demo decks on the use-case pages: fictional moments built in code for every request,
// never stored as anyone's deck (docs/brief.md). Pictures come from the image library; with no
// match, a moment shows the presentation's built-in gradient.

import {
  momentStart,
  pickPicture,
  type Deck,
  type DeckEvent,
  type LibraryImage,
} from '@daymark/core';

import type { UseCase } from './content';

/** A use case's demo deck at `now`, with pictures from `library`. */
export function demoDeck(useCase: UseCase, library: readonly LibraryImage[], now: number): Deck {
  const used = new Set<string>();
  const events = useCase.moments.map((moment, i): DeckEvent => {
    const image = pickPicture(library, moment.pictures, used);
    if (image) used.add(image.id);
    const id = `demo-${useCase.slug}-${String(i + 1)}`;
    return {
      id,
      ...momentStart(moment, now, moment.timeZone),
      timeZone: moment.timeZone,
      eyebrow: moment.eyebrow,
      headline: moment.headline,
      arrivalText: moment.arrivalText,
      ...(moment.route ? { route: moment.route } : {}),
      visible: true,
      images: image
        ? [
            {
              id: `${id}-image`,
              source: { kind: 'library', key: image.key },
              ...(image.focus ? { focus: image.focus } : {}),
              alt: image.alt ?? '',
            },
          ]
        : [],
    };
  });
  return {
    id: `demo-${useCase.slug}`,
    name: useCase.deckName,
    description: `A demo deck with fictional moments: ${useCase.eyebrow.toLowerCase()} on Daymark.`,
    slug: null,
    enabled: true,
    showOnDashboard: false,
    access: 'link',
    order: 'chronological',
    theme: { preset: useCase.theme },
    events,
  };
}
