// The zod schemas of Daymark's domain: decks, events, images, themes and settings.
import { z } from 'zod';

import { FONT_IDS } from './fonts';
import { MAX_PROGRAMME } from './programme';
import { isLocalDateTime, isTimeZone } from './time';

/** An opaque identifier, made by the server. */
export const IdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'Not a valid id');

export const LocalDateTimeSchema = z
  .string()
  .refine(isLocalDateTime, 'Use a real date and time, YYYY-MM-DDTHH:mm');

export const TimeZoneSchema = z.string().refine(isTimeZone, 'Not a known time zone');

const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #d8a657');

/** A key in object storage: no leading slash, no `..`, nothing a path could escape with. */
export const StorageKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9/_.-]{0,199}$/, 'Not a valid storage key')
  .refine(
    (key) => key.split('/').every((part) => part !== '' && part !== '.' && part !== '..'),
    'Not a valid storage key',
  );

/** Only https, so a deck never mixes insecure content into its page. */
export const ImageUrlSchema = z.url({ protocol: /^https$/, error: 'Use an https:// address' });

/** A short link: lower-case letters, digits and single hyphens inside, at most 48 characters. */
/** The longest short link `SlugSchema` lets through. */
export const MAX_SLUG = 48;

export const SlugSchema = z
  .string()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/, 'Use lower-case letters, digits and hyphens')
  .refine((slug) => !slug.includes('--'), 'Use single hyphens')
  // `/d/<ref>` takes a deck id or a short link; a short link may not look like an id.
  .refine(
    (slug) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(slug),
    'A short link can’t look like a deck id',
  );

const text = (max: number) => z.string().trim().max(max);

/** How a moment shows the time left; the arrival looks the same in every one. */
export const CountdownLayoutSchema = z.enum(['full', 'days', 'split', 'words', 'quiet']);

/** The layouts in the order the editor offers them, with what each is called there. */
export const COUNTDOWN_LAYOUTS = [
  { id: 'full', name: 'Full clock', hint: 'Days, hours, minutes and seconds.' },
  { id: 'days', name: 'Days only', hint: 'One big number; hours, then minutes, on the last day.' },
  { id: 'split', name: 'Days, then the clock', hint: 'Days lead; the time ticks underneath.' },
  { id: 'words', name: 'In words', hint: 'Written out: “in six weeks”, “in three hours”.' },
  { id: 'quiet', name: 'Quiet corner', hint: 'Small along the bottom; the photograph leads.' },
] as const satisfies readonly {
  id: z.infer<typeof CountdownLayoutSchema>;
  name: string;
  hint: string;
}[];

/** The curated themes (`themes.ts`), by id; `classic` is the look from the first design. */
export const ThemeIdSchema = z.enum(['classic', 'summer', 'winter', 'quiet', 'party', 'coast']);

/**
 * How a deck or an event looks. Every field is optional: an event's choices win over its deck's,
 * which win over the instance's defaults, which win over `DEFAULT_THEME`. Choosing a `preset`
 * puts that theme's tokens in place of everything chosen below it (see `resolveTheme`).
 */
export const ThemeOverrideSchema = z.object({
  preset: ThemeIdSchema.optional(),
  layout: z.enum(['cinematic']).optional(),
  /** The ground behind photos and the scrim's tint. */
  ink: HexColorSchema.optional(),
  accent: HexColorSchema.optional(),
  /** The arrival words, a flight's stop and the sparks. */
  accentSoft: HexColorSchema.optional(),
  text: HexColorSchema.optional(),
  label: HexColorSchema.optional(),
  /** The face for headlines and numerals, and the one for everything else. */
  display: z.enum(FONT_IDS).optional(),
  body: z.enum(FONT_IDS).optional(),
  /** `serif-italic` and `serif` set the headline in the display face, `sans` in the body face. */
  headline: z.enum(['serif-italic', 'serif', 'sans']).optional(),
  /** The countdown's numerals: the display face, the body face, or the body face light. */
  digits: z.enum(['display', 'body', 'light']).optional(),
  countdown: CountdownLayoutSchema.optional(),
  /** How dark the gradient behind the text gets at the bottom, 0 to 1. */
  scrim: z.number().min(0).max(1).optional(),
  slideSeconds: z.number().int().min(3).max(60).optional(),
  /** How photos cross-fade: 1.8 s, 3 s, 0.8 s, or 1.8 s with a gentle zoom in. */
  transition: z.enum(['fade', 'slow', 'quick', 'bloom']).optional(),
  kenBurns: z.boolean().optional(),
  /** How far photos drift while Ken Burns is on: 6, 12 or 20 percent. */
  kenBurnsStrength: z.enum(['subtle', 'standard', 'strong']).optional(),
});

export const ImageSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upload'), key: StorageKeySchema }),
  z.object({ kind: z.literal('library'), key: StorageKeySchema }),
  z.object({ kind: z.literal('url'), url: ImageUrlSchema }),
]);

/** The image providers Daymark can search (M29), each optional behind its own key. */
export const PhotoProviderSchema = z.enum(['unsplash', 'pexels']);

/**
 * Who took a photograph found through a provider (M29), shown on the moment as the provider asks:
 * the photographer's name and page, and the photo's own page on the provider.
 */
export const ImageCreditSchema = z
  .object({
    provider: PhotoProviderSchema,
    name: text(100).min(1, 'Name the photographer'),
    url: ImageUrlSchema,
    photoUrl: ImageUrlSchema.optional(),
  })
  .strict();

/** The longest side of each stored size of a video (M27); a smaller original is never enlarged. */
export const VIDEO_SIZES = [960, 1920] as const;
/** The longest video a moment may move with (M27), in seconds. */
export const MAX_VIDEO_SECONDS = 20;

/**
 * The moving part of an uploaded image (M27): the image is its poster, and the clip is stored
 * beside it at `sizes` in `formats`. A `loop` plays muted over and over; a `live` (a Live Photo)
 * plays once as the moment comes into view.
 */
export const VideoSchema = z
  .object({
    kind: z.enum(['loop', 'live']),
    seconds: z
      .number()
      .positive()
      .max(MAX_VIDEO_SECONDS + 1),
    sizes: z
      .array(z.union([z.literal(VIDEO_SIZES[0]), z.literal(VIDEO_SIZES[1])]))
      .min(1)
      .max(VIDEO_SIZES.length),
    formats: z
      .array(z.enum(['mp4', 'webm']))
      .min(1)
      .max(2),
  })
  .strict();

export const ImageSchema = z.object({
  id: IdSchema,
  source: ImageSourceSchema,
  /** The point to keep in view when the image is cropped, each from 0 to 1; centred by default. */
  focus: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional(),
  alt: text(200).optional(),
  credit: ImageCreditSchema.optional(),
  /** Set when the image is the poster of a video (M27); only uploads have one. */
  video: VideoSchema.optional(),
});

const PlaceSchema = text(40).min(1, 'Name a place');

export const RouteSchema = z.object({
  from: PlaceSchema,
  via: PlaceSchema.optional(),
  to: PlaceSchema,
});

/**
 * How a moment repeats (see `recurrence.ts`): every year or month from its first time. A start
 * year, for counting years in the text, only goes with a yearly moment.
 */
export const RepeatSchema = z
  .object({
    every: z.enum(['year', 'month']),
    startYear: z.number().int().min(1).max(9999).optional(),
  })
  .strict()
  .refine((r) => r.every === 'year' || r.startYear === undefined, {
    message: 'A start year only goes with a yearly moment',
    path: ['startYear'],
  });

/** The most photographs a memory's album holds (M26). */
export const MAX_ALBUM = 40;
/** The most photographs a moment shows. */
export const MAX_IMAGES = 20;
/** The most photographs a deck's own slideshow holds (M44); it runs behind every moment. */
export const MAX_DECK_IMAGES = 50;

/**
 * What a moment keeps once its day is over (M26): a short note and an album of photographs from
 * the day. A moment with a memory shows “40 days ago” instead of its arrival words.
 */
export const MemorySchema = z.object({
  note: text(500).optional(),
  images: z.array(ImageSchema).max(MAX_ALBUM),
});

/**
 * When a covered moment opens (M25): a wall-clock time in a zone, like the moment's own time.
 * Until then visitors see only a cover and a countdown to it.
 */
export const RevealSchema = z
  .object({ localDateTime: LocalDateTimeSchema, timeZone: TimeZoneSchema })
  .strict();

/** A wall-clock time of day, `HH:mm`. */
export const TimeOfDaySchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 14:30');

/** One item of a moment's programme (M34), at a time on the moment's own day and in its zone. */
export const ProgrammeItemSchema = z
  .object({
    id: IdSchema,
    time: TimeOfDaySchema,
    title: text(80).min(1, 'Name the item'),
    place: text(80).optional(),
    text: text(200).optional(),
    /** Reminds people who chose “On the day” (M24) shortly before it. */
    remind: z.boolean().optional(),
  })
  .strict();

/**
 * What happens when on a moment's day (M34). From `from` (the start of the day when left out)
 * until the day is over, the deck shows it, with “now” and “next”, instead of the countdown.
 */
export const ProgrammeSchema = z
  .object({
    from: TimeOfDaySchema.optional(),
    items: z.array(ProgrammeItemSchema).max(MAX_PROGRAMME),
  })
  .strict()
  .refine((p) => new Set(p.items.map((item) => item.id)).size === p.items.length, {
    message: 'Each item needs its own id',
    path: ['items'],
  });

export const EventSchema = z.object({
  id: IdSchema,
  /** The wall-clock moment in `timeZone`; never stored as UTC or with an offset. */
  localDateTime: LocalDateTimeSchema,
  timeZone: TimeZoneSchema,
  /** Left out for a moment that happens once. */
  repeat: RepeatSchema.optional(),
  /** Left out for a moment visitors may see at once. */
  reveal: RevealSchema.optional(),
  eyebrow: text(80).optional(),
  headline: text(140).min(1, 'Write a headline'),
  arrivalText: text(140).optional(),
  route: RouteSchema.optional(),
  visible: z.boolean(),
  images: z.array(ImageSchema).max(MAX_IMAGES),
  theme: ThemeOverrideSchema.optional(),
  /** Raised by every save on the server (M23); a save names the version it started from. */
  version: z.number().int().min(1).optional(),
  /** Set once the moment's day is over and someone made it a memory (M26). */
  memory: MemorySchema.optional(),
  /** The day's programme (M34); left out for a moment without one. */
  programme: ProgrammeSchema.optional(),
});

/** A deck's guest book (M32): on or off, and whether greetings show without approval. */
export const GuestBookSchema = z.object({ on: z.boolean(), autoApprove: z.boolean() }).strict();

/** Photographs from guests on a deck (M33): on or off, for every moment or the chosen ones. */
export const GuestPhotosSchema = z
  .object({ on: z.boolean(), moments: z.array(IdSchema).max(200).nullable() })
  .strict();

export const DeckAccessSchema = z.enum(['private', 'link', 'password']);
export const DeckOrderSchema = z.enum(['chronological', 'manual']);

/**
 * What visitors see of a moment once its day is over (M26): `keep` it after the upcoming ones,
 * `hide` it, or show every such moment as a memory after the upcoming ones.
 */
export const AfterDaySchema = z.enum(['keep', 'hide', 'memories']);

/** Seconds a kiosk shows each moment (M36); the share dialog offers `KIOSK_INTERVALS`. */
export const KioskSecondsSchema = z.number().int().min(10).max(3600);

/** An archived deck (M26): when, and whether its link still opens it for visitors. */
export const ArchiveSchema = z.object({ at: z.iso.datetime(), link: z.boolean() });

/**
 * Why someone reported a deck, a greeting or a guest's photograph (M38): a short list, so the
 * admins' queue can count them.
 */
export const ReportReasonSchema = z.enum(['spam', 'abuse', 'explicit', 'private', 'other']);

/**
 * What an admin did to a deck after reports (M38): took it out of search results (`unlisted`) or
 * disabled it for visitors (`disabled`). Its owners can't undo it; an admin lifts it. Owners and
 * members still reach the deck in the management app.
 */
export const ModerationSchema = z.object({
  action: z.enum(['unlisted', 'disabled']),
  at: z.iso.datetime(),
  reasons: z.array(ReportReasonSchema),
  /** Whether the deck was enabled when an admin disabled it, so showing it again restores that. */
  wasEnabled: z.boolean().optional(),
});

/**
 * What each person may keep on the instance (M38); `null` is no limit. Storage counts every file
 * of their uploads (photographs and videos); decks count the decks they made.
 */
export const QuotasSchema = z.object({
  storageMb: z.number().int().min(1).max(10_000_000).nullable(),
  decks: z.number().int().min(1).max(100_000).nullable(),
  photos: z.number().int().min(1).max(10_000_000).nullable(),
  videos: z.number().int().min(1).max(10_000_000).nullable(),
});

export const DeckSchema = z
  .object({
    id: IdSchema,
    name: text(80).min(1, 'Name the deck'),
    description: text(500).optional(),
    /** The short link's name, or null for the id-based link only. */
    slug: SlugSchema.nullable(),
    /** Off: visitors see that the deck isn't available; the owner still edits and previews it. */
    enabled: z.boolean(),
    /** Only tidies the owner's dashboard; never changes who can open the deck. */
    showOnDashboard: z.boolean(),
    access: DeckAccessSchema,
    /**
     * Search engines may find it (M30), as its owner chose; it counts only while the instance
     * allows it and the deck is shared by link (`isDiscoverable`). Absent: off.
     */
    discoverable: z.boolean().optional(),
    /** Whether a visitor's password is set; the password itself never leaves the server. */
    hasPassword: z.boolean().optional(),
    order: DeckOrderSchema,
    /** Left out for `keep`, how decks behaved before M26. */
    afterDay: AfterDaySchema.optional(),
    /** Set while the deck is archived (M26); off the dashboard, its link working or not. */
    archived: ArchiveSchema.optional(),
    /** How long a TV or kiosk shows each moment before the next (M36). Absent: a minute. */
    kioskSeconds: KioskSecondsSchema.optional(),
    /** Set while an admin holds the deck after reports (M38); never in an export. */
    moderation: ModerationSchema.optional(),
    /** The deck's guest book (M32), as its owners set it; absent: off. Never in an export. */
    guestBook: GuestBookSchema.optional(),
    /** Photographs from guests (M33), as its owners set them; absent: off. Never in an export. */
    guestPhotos: GuestPhotosSchema.optional(),
    theme: ThemeOverrideSchema,
    /**
     * The deck's own photographs (M44): one slideshow behind every moment without photographs of
     * its own, running on while visitors move between moments. Absent: none.
     */
    images: z.array(ImageSchema).max(MAX_DECK_IMAGES).optional(),
    /** Raised by every change to the deck itself on the server (M45); a save may name it. */
    version: z.number().int().min(1).optional(),
    /** In the owner's manual order; chronological decks sort when presented. */
    events: z.array(EventSchema).max(100),
  })
  .superRefine((deck, ctx) => {
    const ids = new Set<string>();
    (deck.images ?? []).forEach((image, i) => {
      if (ids.has(image.id)) {
        ctx.addIssue({ code: 'custom', message: `Duplicate id ${image.id}`, path: ['images', i] });
      }
      ids.add(image.id);
    });
    deck.events.forEach((event, i) => {
      const found = [
        event.id,
        ...event.images.map((image) => image.id),
        ...(event.memory?.images ?? []).map((image) => image.id),
      ];
      found.forEach((id) => {
        if (ids.has(id)) {
          ctx.addIssue({ code: 'custom', message: `Duplicate id ${id}`, path: ['events', i] });
        }
        ids.add(id);
      });
    });
  });

export const UserRoleSchema = z.enum(['admin', 'user']);

/**
 * A person's role on one deck (M23): `owner` everything, sharing and deleting included; `editor`
 * its moments, photographs and words; `viewer` sees it while it is private.
 */
export const DeckRoleSchema = z.enum(['owner', 'editor', 'viewer']);

/** What admins change at runtime; how the instance is deployed stays in the environment. */
/** An email domain on the sign-up list (M35), such as `example.com`: lower case, no `@`. */
export const EmailDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, {
    error: 'Enter a domain such as example.com',
  });

/**
 * Who may make an account on their own (M35): anyone (`open`), anyone an admin then approves
 * (`approval`), or nobody but the invited (`closed`). Both open choices need mail.
 */
export const RegistrationSchema = z.enum(['open', 'approval', 'closed']);

/** What admins change at runtime; how the instance is deployed stays in the environment. */
/**
 * The one-time unlock (M52), off by default: while on, more than the usual room for photographs
 * and inviting people to edit need it. A self-hosted Daymark leaves it off.
 */
export const UnlockSettingSchema = z.object({
  on: z.boolean(),
  /** Room for photographs with the unlock, in MB. */
  storageMb: z.number().int().min(1).max(10_000_000),
  /**
   * How many decks with the unlock, where decks are limited at all. The default also reads the
   * settings saved before there was one: without it they would all fall back to a fresh instance's.
   */
  decks: z.number().int().min(1).max(100_000).default(100),
});

export const InstanceSettingsSchema = z.object({
  registration: RegistrationSchema,
  /**
   * The only email domains self sign-up, magic links and provider sign-in may make accounts for
   * (M35); empty for any domain. Invitations aren't limited by it.
   */
  signUpDomains: z.array(EmailDomainSchema).max(50),
  imageSources: z.object({ uploads: z.boolean(), library: z.boolean(), urls: z.boolean() }),
  defaultTheme: ThemeOverrideSchema,
  landingPage: z.boolean(),
  /** Search engines may index the landing page; public decks stay `noindex` either way. */
  searchIndexing: z.boolean(),
  /** Admins see when a newer release is out; off by default, as it asks GitHub (M22). */
  updateCheck: z.boolean(),
  /** Embedded countdowns carry a small “Daymark” link (M14). */
  embedCredit: z.boolean(),
  /** Owners may let search engines find a deck shared by link: no `noindex`, in the sitemap (M30). */
  discoverableDecks: z.boolean(),
  /** Who must sign in with more than a password: a passkey, or a code from an app (M31). */
  secondStep: z.enum(['off', 'admins', 'everyone']),
  /** Limits for each person who isn't an admin (M38); all `null`, none. */
  quotas: QuotasSchema,
  /** The `/mcp` endpoint for AI assistants, signed in with an access token (M41); off by default. */
  mcp: z.boolean(),
  /** Owners may open a guest book on their decks (M32); off by default. */
  guestBooks: z.boolean(),
  /** Whether owners may let guests add photographs (M33). */
  guestPhotos: z.boolean(),
  unlock: UnlockSettingSchema,
});

export type Id = z.infer<typeof IdSchema>;
export type CountdownLayout = z.infer<typeof CountdownLayoutSchema>;
export type ThemeId = z.infer<typeof ThemeIdSchema>;
export type ThemeOverride = z.infer<typeof ThemeOverrideSchema>;
/** Every theme field set: zod types optional fields as `T | undefined`, which this drops. */
export type Theme = { [K in keyof ThemeOverride]-?: Exclude<ThemeOverride[K], undefined> };
export type ImageSource = z.infer<typeof ImageSourceSchema>;
export type Image = z.infer<typeof ImageSchema>;
export type ImageCredit = z.infer<typeof ImageCreditSchema>;
export type Video = z.infer<typeof VideoSchema>;
export type PhotoProvider = z.infer<typeof PhotoProviderSchema>;
export type Route = z.infer<typeof RouteSchema>;
export type RepeatRule = z.infer<typeof RepeatSchema>;
export type RevealRule = z.infer<typeof RevealSchema>;
export type DeckEvent = z.infer<typeof EventSchema>;
export type Memory = z.infer<typeof MemorySchema>;
export type ProgrammeRule = z.infer<typeof ProgrammeSchema>;
export type ProgrammeItemRule = z.infer<typeof ProgrammeItemSchema>;
export type AfterDay = z.infer<typeof AfterDaySchema>;
export type Archive = z.infer<typeof ArchiveSchema>;
export type DeckAccess = z.infer<typeof DeckAccessSchema>;
export type DeckOrder = z.infer<typeof DeckOrderSchema>;
export type Deck = z.infer<typeof DeckSchema>;
export type UserRole = z.infer<typeof UserRoleSchema>;
export type Registration = z.infer<typeof RegistrationSchema>;
export type DeckRole = z.infer<typeof DeckRoleSchema>;
export type InstanceSettings = z.infer<typeof InstanceSettingsSchema>;
export type ReportReason = z.infer<typeof ReportReasonSchema>;
export type Moderation = z.infer<typeof ModerationSchema>;
export type Quotas = z.infer<typeof QuotasSchema>;

// Kept in its own module, so code that needs only the look doesn't load zod (M19).
export { DEFAULT_THEME } from './theme-default';

/**
 * A fresh instance: closed registration, every image source on, the landing page shown and kept
 * out of search engines, and embeds credited.
 */
export const DEFAULT_SETTINGS: InstanceSettings = {
  registration: 'closed',
  signUpDomains: [],
  imageSources: { uploads: true, library: true, urls: true },
  defaultTheme: {},
  landingPage: true,
  searchIndexing: false,
  updateCheck: false,
  embedCredit: true,
  discoverableDecks: false,
  secondStep: 'off',
  quotas: { storageMb: null, decks: null, photos: null, videos: null },
  mcp: false,
  guestBooks: false,
  guestPhotos: false,
  unlock: { on: false, storageMb: 1024, decks: 100 },
};
