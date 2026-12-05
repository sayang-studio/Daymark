// Ready-made decks (M18): fictional moments, a theme and words to find library pictures by. The
// management app fills a new deck from one; the use-case pages' demo decks share the date and
// picture helpers. Dates are relative to `now`, so a template never goes stale.

import type { DeckCreate, EventCreate, ImageInput, LibraryImage } from './api';
import type { CountdownLayout, DeckEvent, Route, ThemeId } from './schema';

/** One moment of a template or a demo deck. */
export type TemplateMoment = {
  headline: string;
  eyebrow?: string;
  arrivalText?: string;
  /** How many days from today, at `time`. */
  inDays: number;
  /** `HH:mm`, local to the moment's time zone. */
  time: string;
  /** Left out: the owner's own time zone. */
  timeZone?: string;
  /** For a yearly moment: the years its `{years}` counts at the coming time. */
  yearsAt?: number;
  /** A fixed day each year instead of `inDays`, as `MM-DD`. */
  everyYearOn?: string;
  /**
   * A fixed day once, as `MM-DD`, in the season that ends on `season` (`MM-DD`): this year's
   * until that day is over, then next year's. An advent calendar's doors keep to one December.
   */
  onDate?: { date: string; season: string };
  /** Covered until its own time (M25), as an advent calendar's doors are. */
  surprise?: boolean;
  route?: Route;
  /** Words to find in the image library's descriptions, best first; none found shows a gradient. */
  pictures: string[];
};

export type TemplateId = 'trip' | 'birthday' | 'wedding' | 'holidays' | 'advent' | 'day';

export type DeckTemplate = {
  id: TemplateId;
  /** What the New deck dialog and the first-deck guide call it. */
  name: string;
  hint: string;
  /** The new deck's name, which the owner may change before creating it. */
  deckName: string;
  theme: ThemeId;
  countdown?: CountdownLayout;
  /** What the first-deck guide suggests as the headline for this idea. */
  idea: string;
  moments: TemplateMoment[];
};

/** Library words for the advent doors, each door starting at a different one. */
const ADVENT_PICTURES = ['christmas tree', 'candles glowing', 'snowy cabin', 'warm bulbs', 'misty'];

export const TEMPLATES: readonly DeckTemplate[] = [
  {
    id: 'trip',
    name: 'A trip',
    hint: 'Flight out, a day away, the way home.',
    deckName: 'A week in Lisbon',
    theme: 'summer',
    idea: 'A week of sun in Lisbon',
    moments: [
      {
        headline: 'A week of sun',
        eyebrow: 'Lisbon · day one',
        arrivalText: 'Wheels up',
        inDays: 60,
        time: '09:40',
        route: { from: 'Home', to: 'Lisbon' },
        pictures: ['plane window', 'suitcase', 'sun setting over the sea'],
      },
      {
        headline: 'A day by the sea',
        eyebrow: 'Cascais · no plans',
        arrivalText: 'Sun’s out',
        inDays: 63,
        time: '10:00',
        pictures: ['sun setting over the sea', 'sand dunes', 'beach'],
      },
      {
        headline: 'The way home',
        eyebrow: 'Lisbon · last morning',
        arrivalText: 'Home again',
        inDays: 67,
        time: '16:20',
        route: { from: 'Lisbon', to: 'Home' },
        pictures: ['suitcase', 'plane window', 'misty'],
      },
    ],
  },
  {
    id: 'birthday',
    name: 'A birthday',
    hint: 'The day, the party, the new age every year.',
    deckName: 'Ida’s birthday',
    theme: 'party',
    idea: 'Ida’s birthday',
    moments: [
      {
        headline: 'Ida turns {years}',
        eyebrow: 'The big day',
        arrivalText: 'Happy birthday, Ida',
        inDays: 40,
        time: '08:00',
        yearsAt: 30,
        pictures: ['birthday cake', 'heart balloons', 'candles glowing'],
      },
      {
        headline: 'The party',
        eyebrow: 'Saturday · bring your dancing shoes',
        arrivalText: 'Let’s celebrate',
        inDays: 42,
        time: '19:00',
        pictures: ['party lights', 'champagne', 'warm bulbs'],
      },
    ],
  },
  {
    id: 'wedding',
    name: 'A wedding',
    hint: 'Dinner before, the vows, the honeymoon.',
    deckName: 'Emma and Jonas get married',
    theme: 'quiet',
    idea: 'Emma and Jonas say yes',
    moments: [
      {
        headline: 'The rehearsal dinner',
        eyebrow: 'The night before',
        arrivalText: 'See you at the table',
        inDays: 179,
        time: '19:00',
        pictures: ['candles glowing', 'string', 'warm bulbs'],
      },
      {
        headline: 'Emma and Jonas say yes',
        eyebrow: 'The wedding',
        arrivalText: 'Today we say yes',
        inDays: 180,
        time: '14:00',
        pictures: ['wedding rings', 'love letter', 'heart balloons'],
      },
      {
        headline: 'Honeymoon by the sea',
        eyebrow: 'Two weeks of nothing',
        arrivalText: 'Off we go',
        inDays: 183,
        time: '11:15',
        route: { from: 'Home', to: 'Santorini' },
        pictures: ['sun setting over the sea', 'plane window', 'sand dunes'],
      },
    ],
  },
  {
    id: 'holidays',
    name: 'The holidays',
    hint: 'Tree, Christmas Eve, New Year; back every year.',
    deckName: 'The holidays',
    theme: 'winter',
    idea: 'Home for the holidays',
    moments: [
      {
        headline: 'The tree goes up',
        eyebrow: 'At home · Advent',
        arrivalText: 'Lights on',
        inDays: 0,
        everyYearOn: '12-13',
        time: '16:00',
        pictures: ['christmas tree', 'warm bulbs'],
      },
      {
        headline: 'Home for the holidays',
        eyebrow: 'Christmas Eve',
        arrivalText: 'Merry Christmas',
        inDays: 0,
        everyYearOn: '12-24',
        time: '18:00',
        pictures: ['snowy cabin', 'christmas tree', 'candles glowing'],
      },
      {
        headline: 'A new year begins',
        eyebrow: 'New Year’s Eve',
        arrivalText: 'Happy new year',
        inDays: 0,
        everyYearOn: '01-01',
        time: '00:00',
        pictures: ['fireworks', 'champagne', 'party lights'],
      },
    ],
  },
  {
    id: 'advent',
    name: 'An advent calendar',
    hint: 'Twenty-four covered doors; one opens each morning.',
    deckName: 'Advent at home',
    theme: 'winter',
    countdown: 'split',
    idea: 'A surprise every morning',
    moments: Array.from({ length: 24 }, (_, i): TemplateMoment => {
      const day = i + 1;
      return {
        headline: day === 24 ? 'Christmas Eve' : `Door ${String(day)}`,
        eyebrow: `Advent · ${String(day)} December`,
        arrivalText: day === 24 ? 'Merry Christmas' : 'Today’s surprise',
        inDays: 0,
        onDate: { date: `12-${String(day).padStart(2, '0')}`, season: '12-24' },
        time: '07:00',
        surprise: true,
        pictures: ADVENT_PICTURES.slice(i % ADVENT_PICTURES.length).concat(
          ADVENT_PICTURES.slice(0, i % ADVENT_PICTURES.length),
        ),
      };
    }),
  },
  {
    id: 'day',
    name: 'One big day',
    hint: 'A single moment, the days in large numbers.',
    deckName: 'The big day',
    theme: 'classic',
    countdown: 'days',
    idea: 'The big day',
    moments: [
      {
        headline: 'The big day',
        eyebrow: 'Mark the date',
        arrivalText: 'It’s here',
        inDays: 100,
        time: '12:00',
        pictures: ['champagne', 'party lights', 'sun setting over the sea'],
      },
    ],
  },
];

export function template(id: TemplateId): DeckTemplate {
  const found = TEMPLATES.find((t) => t.id === id);
  if (!found) throw new Error(`No template ${id}`);
  return found;
}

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

/** A moment's first local date and time in `timeZone` as of `now`, and how it repeats. */
export function momentStart(
  moment: TemplateMoment,
  now: number,
  timeZone: string,
): Pick<DeckEvent, 'localDateTime' | 'repeat'> {
  const t = today(now, timeZone);
  if (moment.onDate) {
    const md = `${pad(t.m)}-${pad(t.d)}`;
    const year = md > moment.onDate.season ? t.y + 1 : t.y;
    return { localDateTime: `${String(year)}-${moment.onDate.date}T${moment.time}` };
  }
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

const wordPattern = (word: string) =>
  new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');

/** The first library image whose description holds one of the words, best word first. */
export function pickPicture(
  library: readonly LibraryImage[],
  words: readonly string[],
  used: ReadonlySet<string> = new Set(),
): LibraryImage | null {
  for (const word of words) {
    const pattern = wordPattern(word);
    const found = library.find((image) => !used.has(image.id) && pattern.test(image.alt ?? ''));
    if (found) return found;
  }
  return null;
}

/** The library with the images that match the words first, best word first; the rest after. */
export function rankPictures(
  library: readonly LibraryImage[],
  words: readonly string[],
): LibraryImage[] {
  const patterns = words.map(wordPattern);
  const rank = (image: LibraryImage) => {
    const i = patterns.findIndex((p) => p.test(image.alt ?? ''));
    return i < 0 ? patterns.length : i;
  };
  // Array sort is stable, so images of the same rank keep the library's order.
  return [...library].sort((a, b) => rank(a) - rank(b));
}

/** A library image as an event's image. */
export function libraryImage(image: LibraryImage): ImageInput {
  return {
    source: { kind: 'library', key: image.key },
    ...(image.focus ? { focus: image.focus } : {}),
    ...(image.alt ? { alt: image.alt } : {}),
  };
}

/**
 * A new deck filled from a template as of `now`: its moments in `timeZone` (unless a moment
 * names its own), each with a different library picture where one matches.
 */
export function templateDeck(
  t: DeckTemplate,
  options: { now: number; timeZone: string; library: readonly LibraryImage[]; name?: string },
): DeckCreate {
  const used = new Set<string>();
  const events = t.moments.map((moment): EventCreate => {
    const zone = moment.timeZone ?? options.timeZone;
    const image = pickPicture(options.library, moment.pictures, used);
    if (image) used.add(image.id);
    const start = momentStart(moment, options.now, zone);
    return {
      localDateTime: start.localDateTime,
      timeZone: zone,
      ...(start.repeat ? { repeat: start.repeat } : {}),
      ...(moment.surprise
        ? { reveal: { localDateTime: start.localDateTime, timeZone: zone } }
        : {}),
      headline: moment.headline,
      ...(moment.eyebrow ? { eyebrow: moment.eyebrow } : {}),
      ...(moment.arrivalText ? { arrivalText: moment.arrivalText } : {}),
      ...(moment.route ? { route: moment.route } : {}),
      images: image ? [libraryImage(image)] : [],
    };
  });
  return {
    name: options.name?.trim() || t.deckName,
    theme: { preset: t.theme, ...(t.countdown ? { countdown: t.countdown } : {}) },
    events,
  };
}
