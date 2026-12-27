// The zod schemas for the API's input, shared by the server and the management app.
import { z } from 'zod';

import {
  AfterDaySchema,
  KioskSecondsSchema,
  DeckAccessSchema,
  DeckOrderSchema,
  DeckRoleSchema,
  IdSchema,
  ImageCreditSchema,
  ImageSourceSchema,
  VideoSchema,
  InstanceSettingsSchema,
  GuestBookSchema,
  GuestPhotosSchema,
  type Deck,
  type DeckRole,
  type ImageCredit,
  type PhotoProvider,
  type Video,
  LocalDateTimeSchema,
  ProgrammeSchema,
  MAX_ALBUM,
  MAX_DECK_IMAGES,
  MAX_IMAGES,
  RepeatSchema,
  RevealSchema,
  RouteSchema,
  SlugSchema,
  ThemeOverrideSchema,
  TimeZoneSchema,
} from './schema';
import { MAX_IMPORT_TEXT } from './import';
import { REMINDER_OFFSETS, type ReminderOffset } from './reminders';
import { GREETING_MAX, REACTIONS } from './guestbook';

/** The most moments one import adds: a deck's whole capacity. */
const MAX_IMPORT_SAVE = 100;

/**
 * What the API accepts, shared by the server and the management app. Patches name only the
 * fields that change; `null` clears an optional field. Ids are always made by the server.
 */

const text = (max: number) => z.string().trim().max(max);

/** Kept exactly as typed (no trimming): a deck password visitors must enter. */
export const DeckPasswordSchema = z
  .string()
  .min(6, 'Use at least 6 characters')
  .max(128, 'Use at most 128 characters');

export const ImageInputSchema = z.object({
  source: ImageSourceSchema,
  focus: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional(),
  alt: text(200).optional(),
  credit: ImageCreditSchema.optional(),
  video: VideoSchema.optional(),
});

export const DeckPatchSchema = z
  .object({
    name: text(80).min(1, 'Name the deck'),
    description: text(500).nullable(),
    slug: SlugSchema.nullable(),
    enabled: z.boolean(),
    showOnDashboard: z.boolean(),
    access: DeckAccessSchema,
    discoverable: z.boolean(),
    /** The visitors' password, sent only to set or change it; `null` removes it. */
    password: DeckPasswordSchema.nullable(),
    order: DeckOrderSchema,
    theme: ThemeOverrideSchema,
    /** What visitors see of a moment once its day is over (M26). */
    afterDay: AfterDaySchema,
    /**
     * Archives the deck (M26), its link still working for visitors or not; `null` brings it back.
     * Only once every moment has arrived, and only for its owners.
     */
    archive: z.object({ link: z.boolean() }).strict().nullable(),
    /** How long a TV or kiosk shows each moment (M36). */
    kioskSeconds: KioskSecondsSchema,
    /** The guest book (M32): on, and whether greetings show without approval. Owners only. */
    guestBook: GuestBookSchema,
    /** Photographs from guests (M33), for every moment or the chosen ones. Owners only. */
    guestPhotos: GuestPhotosSchema,
    /**
     * The deck's own photographs (M44), whole and in order: one slideshow behind every moment
     * without photographs of its own.
     */
    images: z.array(ImageInputSchema).max(MAX_DECK_IMAGES),
    /**
     * The deck's version the change started from (M45): a newer one on the server refuses the
     * change with a 409 `stale`, so two saves of the photographs can't drop one another's.
     */
    version: z.number().int().min(1),
  })
  .partial()
  .strict();

/** A memory as the editor sends it (M26): the note and the whole album, in order. */
export const MemoryInputSchema = z
  .object({
    note: text(500).optional(),
    images: z.array(ImageInputSchema).max(MAX_ALBUM),
  })
  .strict();

const eventFields = {
  localDateTime: LocalDateTimeSchema,
  timeZone: TimeZoneSchema,
  repeat: RepeatSchema.nullable(),
  reveal: RevealSchema.nullable(),
  eyebrow: text(80).nullable(),
  headline: text(140).min(1, 'Write a headline'),
  arrivalText: text(140).nullable(),
  route: RouteSchema.nullable(),
  visible: z.boolean(),
  theme: ThemeOverrideSchema.nullable(),
  /** The event's whole image list, in order; images keep no ids across edits yet (M6). */
  images: z.array(ImageInputSchema).max(MAX_IMAGES),
  /** Makes the moment a memory, or changes it (M26); `null` makes it a moment again. */
  memory: MemoryInputSchema.nullable(),
  /** The day's programme (M34), whole; `null` removes it. */
  programme: ProgrammeSchema.nullable(),
};

export const EventCreateSchema = z
  .object(eventFields)
  .partial()
  .required({ localDateTime: true, timeZone: true, headline: true })
  .strict();

export const EventPatchSchema = z
  .object({
    ...eventFields,
    /**
     * The version this change started from (M23). When someone saved the moment since, the
     * change is refused with 409 `stale` and the newer moment, never applied over theirs.
     */
    version: z.number().int().min(1),
  })
  .partial()
  .strict();

/**
 * A new deck. A template or the first-deck guide (M18) sends its look and moments along, so the
 * deck is made whole in one request or not at all.
 */
export const DeckCreateSchema = z.object({
  name: text(80).min(1, 'Name the deck'),
  description: text(500).optional(),
  theme: ThemeOverrideSchema.optional(),
  events: z.array(EventCreateSchema).max(100).optional(),
});

/** A new order: every id of the collection exactly once. */
export const ReorderSchema = z.object({ ids: z.array(IdSchema).max(500) }).strict();

export const SettingsPatchSchema = InstanceSettingsSchema.partial().strict();

export type DeckCreate = z.infer<typeof DeckCreateSchema>;
export type DeckPatch = z.infer<typeof DeckPatchSchema>;
export type ImageInput = z.infer<typeof ImageInputSchema>;
export type EventCreate = z.infer<typeof EventCreateSchema>;
export type EventPatch = z.infer<typeof EventPatchSchema>;
export type MemoryInput = z.infer<typeof MemoryInputSchema>;

/** Makes a deck from a year's memories (M26), in the decks the asker owns or edits. */
export const YearReviewSchema = z.object({ year: z.number().int().min(1).max(9999) }).strict();
export type YearReview = z.infer<typeof YearReviewSchema>;
export type Reorder = z.infer<typeof ReorderSchema>;
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

/** A collection's name in the image library, such as “Winter” or “Travel”. */
export const CollectionSchema = text(60).min(1, 'Name the collection');

/** A new collection (M43): made first, then filled with images. */
export const CollectionCreateSchema = z
  .object({ name: CollectionSchema, description: text(200).optional() })
  .strict();

/** A collection renamed, described or given a cover (one of its own images; `null`: the first). */
export const CollectionPatchSchema = z
  .object({
    name: CollectionSchema,
    description: text(200).nullable(),
    coverId: IdSchema.nullable(),
  })
  .partial()
  .strict();

export const LibraryPatchSchema = z
  .object({
    /** Moves the image to the end of that collection. */
    collectionId: IdSchema,
    /** Moves it by name, making the collection when there is none (for older clients and scripts). */
    collection: CollectionSchema,
    alt: text(200).nullable(),
    focus: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).nullable(),
  })
  .partial()
  .strict();

/** Several library images at once: moved to the end of a collection, in this order. */
export const LibraryMoveSchema = z
  .object({ ids: z.array(IdSchema).min(1).max(500), collectionId: IdSchema })
  .strict();

/** Several library images deleted at once. */
export const LibraryDeleteSchema = z.object({ ids: z.array(IdSchema).min(1).max(500) }).strict();

/** An image in the library, as the API returns it. */
export type LibraryImage = {
  id: string;
  key: string;
  collectionId: string;
  /** The collection's name, for reading; move an image by `collectionId`. */
  collection: string;
  alt?: string;
  focus?: { x: number; y: number };
  width: number;
  height: number;
};

/** A collection in the library, in the library's order. */
export type LibraryCollection = {
  id: string;
  name: string;
  description?: string;
  position: number;
  /** The cover an admin chose, or `null` when the first image stands in. */
  coverId: string | null;
  /** The picture to show for it: the chosen cover, else its first image; `null` while empty. */
  cover: { id: string; key: string; focus?: { x: number; y: number }; alt?: string } | null;
  count: number;
};

export type CollectionCreate = z.infer<typeof CollectionCreateSchema>;
export type CollectionPatch = z.infer<typeof CollectionPatchSchema>;
export type LibraryMove = z.infer<typeof LibraryMoveSchema>;

/** What an upload answers: the source to put in an event's image list. */
export type UploadedImage = {
  source: { kind: 'upload'; key: string };
  width: number;
  height: number;
  /** For a video (M27): the clip the image is the poster of. */
  video?: Video;
};

export type LibraryPatch = z.infer<typeof LibraryPatchSchema>;

// Integrations (M29): personal access tokens, a deck's webhook, and photo search.

/** `read` only looks; `write` may also change decks, as the management app does. */
export const TokenScopeSchema = z.enum(['read', 'write']);

export const TokenCreateSchema = z
  .object({
    name: text(60).min(1, 'Name the token'),
    scope: TokenScopeSchema,
    /** Days until it stops working; `null` keeps it until it is revoked. */
    expiresInDays: z.number().int().min(1).max(366).nullable(),
  })
  .strict();

/** A token as the account screen lists it: never the token itself, only how it starts. */
export type ApiToken = {
  id: string;
  name: string;
  scope: TokenScope;
  /** A phone signed in to the Android app (M49), not a token someone made. */
  app?: true;
  /** The first characters, so the owner can tell tokens apart. */
  prefix: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
};

// Signing in to the Android app (M49): the browser gets a one-time code for the signed-in person,
// and the app swaps it, with the verifier only it knows (PKCE), for its own token.

/** Where the sign-in page sends a finished sign-in: the app's own scheme, never a request's. */
export const APP_REDIRECT = 'daymark://auth';

/**
 * The same way back on a server's own address, for an app that asks for it (`back=link`) and a
 * server that names that app in `/.well-known/assetlinks.json`. No other app can take it.
 */
export const APP_VERIFIED_PATH = '/connected';

/** A PKCE challenge: the SHA-256 of the verifier, base64url without padding. */
export const AppChallengeSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Not a valid challenge');

export const AppAuthorizeSchema = z.object({ challenge: AppChallengeSchema }).strict();

export const AppTokenSchema = z
  .object({
    code: z.string().min(1).max(200),
    verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/, 'Not a valid verifier'),
    /** What the phone calls itself, to tell phones apart under Access tokens. */
    device: text(40).optional(),
  })
  .strict();

/** Where a deck's webhook posts; http is allowed for a server on the owner's own network. */
export const WebhookUrlSchema = z
  .url({ protocol: /^https?$/, error: 'Use an address that starts with https:// or http://' })
  .max(500, 'Use a shorter address');

export const WebhookPutSchema = z.object({ url: WebhookUrlSchema }).strict();

/** A deck's webhook as the owner sees it, with the secret its calls are signed with. */
export type Webhook = {
  url: string;
  secret: string;
  createdAt: string;
  /** The last call: when, the HTTP status (null when it never answered) and what went wrong. */
  lastSentAt: string | null;
  lastStatus: number | null;
  lastError: string | null;
};

/** One photograph in a provider's search results, ready to add to a moment. */
export type PhotoResult = {
  id: string;
  provider: PhotoProvider;
  /** A small picture for the results grid. */
  thumb: string;
  /** The picture to show on the moment. */
  url: string;
  width: number;
  height: number;
  alt: string;
  credit: ImageCredit;
};

export type TokenScope = z.infer<typeof TokenScopeSchema>;
export type TokenCreate = z.infer<typeof TokenCreateSchema>;

// Shared decks (M23).

/** The deck fields only its owners may change: who can open it, and how. */
export const SHARING_FIELDS = [
  'slug',
  'enabled',
  'showOnDashboard',
  'access',
  'password',
  'discoverable',
  // Archiving may close the deck's link (M26).
  'archive',
  // Who may write on the deck's moments (M32).
  'guestBook',
  'guestPhotos',
] as const;

/** Adds someone who has an account here to a deck, by their email. */
export const MemberAddSchema = z
  .object({
    email: z.email({ error: 'Enter an email address' }).max(254),
    role: DeckRoleSchema,
  })
  .strict();

export const MemberRoleSchema = z.object({ role: DeckRoleSchema }).strict();

/** A one-time link to a deck, for someone with or without an account. */
export const DeckInviteCreateSchema = z.object({ role: DeckRoleSchema }).strict();

/** One person on a deck, as its members list shows them. */
export type DeckMember = {
  id: string;
  name: string;
  email: string;
  role: DeckRole;
  /** The person who made the deck: always an owner, and nobody can remove them. */
  maker: boolean;
};

/** An open link invitation to a deck. Dates are ISO strings. */
export type DeckInvitation = {
  id: string;
  role: DeckRole;
  /** The address an invitation by email went to; `null` for a link to pass on. */
  email: string | null;
  createdAt: string;
  expiresAt: string;
};

/** How the person asking reaches a deck the API returns (`membership` on each deck). */
export type Membership = {
  role: DeckRole;
  /** The deck's maker, when that isn't the person asking. */
  sharedBy: { id: string; name: string } | null;
  /** How many people the deck has, the asker included. */
  members: number;
};

/** A deck as the management API returns it: the deck, and how the asker reaches it. */
export type MemberDeck = Deck & { membership: Membership };

export type MemberAdd = z.infer<typeof MemberAddSchema>;

// Reminders (M24).

export const ReminderOffsetsSchema = z
  .array(z.enum(REMINDER_OFFSETS))
  .max(REMINDER_OFFSETS.length)
  .refine((list) => new Set(list).size === list.length, 'Choose each reminder once');

/** A local time of day, `HH:mm`. */
export const ReminderTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose a time of day');

/** A member's reminders for every moment of a deck. */
export const DeckRemindersSchema = z
  .object({
    offsets: ReminderOffsetsSchema,
    time: ReminderTimeSchema,
    mail: z.boolean(),
    push: z.boolean(),
  })
  .strict();

/** A member's choice for one moment: `null` follows the deck, `[]` never reminds. */
export const MomentRemindersSchema = z
  .object({ offsets: ReminderOffsetsSchema.nullable() })
  .strict();

const base64url = (min: number, max: number) =>
  z
    .string()
    .min(min)
    .max(max)
    .regex(/^[A-Za-z0-9_-]+=*$/, 'Not a push key');

/** A browser's push subscription, as `PushSubscription.toJSON()` gives it. */
export const PushSubscriptionSchema = z.object({
  endpoint: z.url({ protocol: /^https$/, error: 'Not a push address' }).max(1000),
  keys: z.object({ p256dh: base64url(80, 100), auth: base64url(16, 32) }),
});

const visitorCommon = {
  offsets: ReminderOffsetsSchema.refine((list) => list.length > 0, 'Choose at least one'),
  /** One moment, or `null` for every moment of the deck. */
  moment: IdSchema.nullable(),
};

/** A visitor's bell on a deck shared by link: by this device's notifications, or by mail. */
export const VisitorRemindersSchema = z.discriminatedUnion('by', [
  z
    .object({ by: z.literal('push'), subscription: PushSubscriptionSchema, ...visitorCommon })
    .strict(),
  z.object({ by: z.literal('mail'), email: z.email().max(254), ...visitorCommon }).strict(),
]);

/** A deck's reminders as one member sees them in deck settings and the editor. */
export type MemberReminders = {
  /** Their reminders for every moment, `null` while they have none. */
  deck: DeckReminders | null;
  /** Moments that choose their own: their offsets, `[]` for never. */
  moments: Record<string, ReminderOffset[]>;
  /** Their account's email, when this Daymark can send mail; `null` without mail. */
  email: string | null;
  /** How many browsers of theirs get notifications. */
  devices: number;
  /** The key browsers subscribe to push with. */
  publicKey: string;
  /** How many visitors subscribed by the link; only owners see it. */
  visitors: number | null;
};

export type DeckReminders = z.infer<typeof DeckRemindersSchema>;
export type MomentReminders = z.infer<typeof MomentRemindersSchema>;
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionSchema>;
export type VisitorReminders = z.infer<typeof VisitorRemindersSchema>;

// The guest book (M32).

/** A greeting someone signed in leaves on a moment: plain text, kept as typed but trimmed. */
export const GreetingCreateSchema = z
  .object({
    text: z
      .string()
      .trim()
      .min(1, 'Write a few words')
      .max(GREETING_MAX, `Use at most ${String(GREETING_MAX)} characters`),
  })
  .strict();

/** A person's reaction to a moment: one of a fixed few. */
export const ReactionSchema = z.object({ reaction: z.enum(REACTIONS) }).strict();

/** An owner's or editor's decision on a guest's post. */
export const GuestPostDecisionSchema = z
  .object({ status: z.enum(['approved', 'hidden']) })
  .strict();

/** The file or link to read for an import (M39), and the deck whose moments mark duplicates. */
export const ImportReadSchema = z
  .object({
    source: z.discriminatedUnion('kind', [
      z
        .object({ kind: z.enum(['ics', 'csv', 'vcf']), text: z.string().max(MAX_IMPORT_TEXT) })
        .strict(),
      z.object({ kind: z.literal('link'), url: z.string().trim().min(1).max(2000) }).strict(),
    ]),
    /** The owner's zone, for floating times, whole days and birthdays. */
    timeZone: TimeZoneSchema,
    /** For CSV dates that could be day or month first; the owner's locale decides. */
    dayFirst: z.boolean().optional(),
    deck: IdSchema.optional(),
  })
  .strict();

/** The moments the owner ticked, into a deck of theirs or a new one by its name. */
export const ImportSaveSchema = z
  .object({
    deck: IdSchema.optional(),
    name: text(80).min(1, 'Name the deck').optional(),
    events: z
      .array(
        EventCreateSchema.pick({
          localDateTime: true,
          timeZone: true,
          headline: true,
          eyebrow: true,
          repeat: true,
        }),
      )
      .min(1, 'Choose at least one moment')
      .max(MAX_IMPORT_SAVE),
  })
  .strict()
  .refine((v) => (v.deck === undefined) !== (v.name === undefined), {
    message: 'Name a deck to add to or a new one',
  });

export type ImportRead = z.infer<typeof ImportReadSchema>;
export type ImportSave = z.infer<typeof ImportSaveSchema>;
