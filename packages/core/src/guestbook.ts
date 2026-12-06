// The guest book (M32): reactions and short greetings on a deck's moments by people signed in,
// when the instance and the deck both allow it. Free of zod, so the presentation's browser code
// can use the reactions and their words.

/** The reactions anyone may leave on a moment, one per person, in the order they show. */
export const REACTIONS = ['love', 'celebrate', 'cantwait', 'cheers', 'wonderful'] as const;
export type Reaction = (typeof REACTIONS)[number];

/** How each reaction is named to people and screen readers. */
export const REACTION_LABELS: Record<Reaction, string> = {
  love: 'Love',
  celebrate: 'Celebrate',
  cantwait: 'Can’t wait',
  cheers: 'Cheers',
  wonderful: 'Wonderful',
};

/** The longest greeting, in characters. */
export const GREETING_MAX = 280;

/**
 * Where a guest's post stands. `pending` waits for an owner or editor; `approved` shows to
 * everyone who can open the deck; `hidden` shows to nobody but its writer and the deck's editors.
 */
export const GUEST_POST_STATUSES = ['pending', 'approved', 'hidden'] as const;
export type GuestPostStatus = (typeof GUEST_POST_STATUSES)[number];

/** What a guest may post: a greeting (M32) or a photograph (M33). */
export const GUEST_POST_KINDS = ['greeting', 'photo'] as const;
export type GuestPostKind = (typeof GUEST_POST_KINDS)[number];

/** A deck's guest book: on or off, and whether greetings show without approval. */
export type GuestBook = { on: boolean; autoApprove: boolean };

/** Whether a deck's guest book is open: the instance allows guest books and its owners turned it on. */
export const guestBookOpen = (
  deck: { guestBook?: GuestBook | undefined },
  settings: { guestBooks: boolean },
): boolean => settings.guestBooks && !!deck.guestBook?.on;

/**
 * Photographs from guests (M33): on or off, and the moments that take them (`null`: every moment
 * shown to visitors).
 */
export type GuestPhotos = { on: boolean; moments: string[] | null };

/** The longest line a guest may add to their photographs, in characters. */
export const GUEST_PHOTO_CAPTION_MAX = 200;

/** Whether a deck takes photographs from guests: the instance allows them and its owners turned it on. */
export const guestPhotosOpen = (
  deck: { guestPhotos?: GuestPhotos | undefined },
  settings: { guestPhotos: boolean },
): boolean => settings.guestPhotos && !!deck.guestPhotos?.on;

/** Whether one moment takes photographs from guests, by the deck's switch and its chosen moments. */
export const guestPhotosFor = (
  deck: { guestPhotos?: GuestPhotos | undefined },
  settings: { guestPhotos: boolean },
  eventId: string,
): boolean =>
  guestPhotosOpen(deck, settings) &&
  (deck.guestPhotos?.moments == null || deck.guestPhotos.moments.includes(eventId));

/** A stored photograph from a guest: its upload's key and size. */
export type GuestPhoto = { key: string; width: number; height: number };

/** One greeting as the deck page shows it. */
export type PublicGreeting = {
  id: string;
  name: string;
  text: string;
  at: string;
  /** Written by the person asking: they may delete it, and see it before it is approved. */
  mine: boolean;
  status: GuestPostStatus;
};

/** A moment's guest book on the deck page. */
export type PublicMomentBook = {
  reactions: Record<Reaction, number>;
  /** The asker's own reaction, or null (and always null when nobody is signed in). */
  mine: Reaction | null;
  greetings: PublicGreeting[];
};

/** What the deck page asks for: every moment's guest book, and who is asking. */
export type PublicGuestBook = {
  signedIn: boolean;
  /** Where to sign in and come back. */
  signIn: string;
  /** Whether a greeting shows at once, or waits for the owner. */
  autoApprove: boolean;
  /** Whether the asker may report a greeting (signed in and not a member). */
  canReport: boolean;
  /** Where a report of a greeting starts, its id added to the end. */
  reportBase: string;
  moments: Record<string, PublicMomentBook>;
};

/** A guest's post as the deck's owners and editors see it in the editor. */
export type GuestPost = {
  id: string;
  kind: GuestPostKind;
  eventId: string;
  /** A greeting's words, or a photograph's line (empty without one). */
  text: string;
  /** A photograph's upload (M33); null for a greeting. */
  photo: GuestPhoto | null;
  status: GuestPostStatus;
  author: { id: string; name: string };
  createdAt: string;
  decidedAt: string | null;
};

/** The editor's view of a deck's guest book: every post, and each moment's reactions. */
export type DeckGuestBook = {
  posts: GuestPost[];
  reactions: Record<string, Record<Reaction, number>>;
};

/** Every reaction at zero. */
export const noReactions = (): Record<Reaction, number> =>
  Object.fromEntries(REACTIONS.map((r) => [r, 0])) as Record<Reaction, number>;

/** What a guest's upload page shows (M33): the moment, their own photographs and what is left. */
export type GuestPhotoPage = {
  deck: { name: string; ref: string };
  moment: { id: string; headline: string };
  photos: GuestPost[];
  /** How many more this person may add to the deck. */
  left: number;
  limit: number;
};
