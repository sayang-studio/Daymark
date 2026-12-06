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

/** What a guest may post: a greeting now, a photograph with M33. */
export const GUEST_POST_KINDS = ['greeting'] as const;
export type GuestPostKind = (typeof GUEST_POST_KINDS)[number];

/** A deck's guest book: on or off, and whether greetings show without approval. */
export type GuestBook = { on: boolean; autoApprove: boolean };

/** Whether a deck's guest book is open: the instance allows guest books and its owners turned it on. */
export const guestBookOpen = (
  deck: { guestBook?: GuestBook | undefined },
  settings: { guestBooks: boolean },
): boolean => settings.guestBooks && !!deck.guestBook?.on;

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
  text: string;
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
