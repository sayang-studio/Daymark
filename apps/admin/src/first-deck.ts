// The first five minutes (M18): the guided first deck and decks from templates. Pure: `now`, the
// time zone and the library come in.
import {
  isLocalDateTime,
  zonedToInstant,
  rankPictures,
  template,
  templateDeck,
  type DeckCreate,
  type ImageInput,
  type InstanceSettings,
  type LibraryImage,
  type TemplateId,
} from '@daymark/core';

/** What the New deck dialog starts a deck from. */
export type Start = 'blank' | TemplateId;

/** Every library word a template's moments look for, best first, each once. */
export function ideaWords(id: TemplateId): string[] {
  return [...new Set(template(id).moments.flatMap((m) => m.pictures))];
}

/** The library for the first-deck guide: pictures that suit the idea first. */
export function picturesFor(library: readonly LibraryImage[], idea: TemplateId | null) {
  return idea ? rankPictures(library, ideaWords(idea)) : [...library];
}

/** Whether a local date and time in a zone is still to come at `now`. */
export function stillToCome(date: string, time: string, timeZone: string, now: number): boolean {
  const local = `${date}T${time || '00:00'}`;
  return isLocalDateTime(local) && zonedToInstant(local, timeZone) > now;
}

/**
 * The guide's answers as a new deck: one moment, named after its headline, in the idea's theme.
 * `null` while the date and time don't make a real moment.
 */
export function firstDeck(answers: {
  headline: string;
  date: string;
  time: string;
  timeZone: string;
  idea: TemplateId | null;
  image: ImageInput | null;
}): DeckCreate | null {
  const headline = answers.headline.trim();
  const localDateTime = `${answers.date}T${answers.time || '00:00'}`;
  if (!headline || !isLocalDateTime(localDateTime)) return null;
  const t = answers.idea ? template(answers.idea) : null;
  return {
    name: headline.slice(0, 80),
    ...(t
      ? { theme: { preset: t.theme, ...(t.countdown ? { countdown: t.countdown } : {}) } }
      : {}),
    events: [
      {
        localDateTime,
        timeZone: answers.timeZone,
        headline: headline.slice(0, 140),
        images: answers.image ? [answers.image] : [],
      },
    ],
  };
}

/** A new deck from the dialog: an empty one, or a template's with pictures from the library. */
export function newDeck(
  start: Start,
  name: string,
  options: { now: number; timeZone: string; library: readonly LibraryImage[] },
): DeckCreate {
  if (start === 'blank') return { name: name.trim() };
  return templateDeck(template(start), { ...options, name });
}

/** The library as far as this owner may use it in a deck: none while library images are off. */
export function usableLibrary(
  settings: InstanceSettings,
  library: readonly LibraryImage[],
): LibraryImage[] {
  return settings.imageSources.library ? [...library] : [];
}
