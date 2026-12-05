// The live demo decks on the use-case pages: fictional moments built in code for every request,
// never stored as anyone's deck (docs/brief.md). Pictures come from the image library; with no
// match, a moment shows the presentation's built-in gradient.

import type { Deck, DeckEvent, LibraryImage } from '@daymark/core';

import type { DemoMoment, UseCase } from './content';

const pad = (n: number) => String(n).padStart(2, '0');

/** Today's date in a time zone, as year, month and day. */
function today(now: number, timeZone: string): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { y: part('year'), m: part('month'), d: part('day') };
}

/** A moment's first local date and time, and how it repeats. */
function when(moment: DemoMoment, now: number): Pick<DeckEvent, 'localDateTime' | 'repeat'> {
  const t = today(now, moment.timeZone);
  if (moment.everyYearOn) {
    // A past year: the yearly rule rolls it on to the coming time.
    return {
      localDateTime: `${String(t.y - 1)}-${moment.everyYearOn}T${moment.time}`,
      repeat: { every: 'year' },
    };
  }
  const day = new Date(Date.UTC(t.y, t.m - 1, t.d + moment.inDays));
  const date = `${pad(day.getUTCMonth() + 1)}-${pad(day.getUTCDate())}`;
  if (moment.yearsAt !== undefined) {
    // The year of birth, so `{years}` reads `yearsAt` at the coming birthday; most years of
    // birth have no 29 February.
    const start = day.getUTCFullYear() - moment.yearsAt;
    return {
      localDateTime: `${String(start).padStart(4, '0')}-${date === '02-29' ? '02-28' : date}T${moment.time}`,
      repeat: { every: 'year', startYear: start },
    };
  }
  return { localDateTime: `${String(day.getUTCFullYear())}-${date}T${moment.time}` };
}

/** The first library image whose description holds one of the words, best word first. */
function pick(library: readonly LibraryImage[], words: string[], used: Set<string>) {
  for (const word of words) {
    const pattern = new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
    const found = library.find((image) => !used.has(image.id) && pattern.test(image.alt ?? ''));
    if (found) return found;
  }
  return null;
}

/** A use case's demo deck at `now`, with pictures from `library`. */
export function demoDeck(useCase: UseCase, library: readonly LibraryImage[], now: number): Deck {
  const used = new Set<string>();
  const events = useCase.moments.map((moment, i): DeckEvent => {
    const image = pick(library, moment.pictures, used);
    if (image) used.add(image.id);
    const id = `demo-${useCase.slug}-${String(i + 1)}`;
    return {
      id,
      ...when(moment, now),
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
