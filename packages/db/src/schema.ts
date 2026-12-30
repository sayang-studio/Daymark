// The Drizzle schema: every table in Daymark's database.
import type {
  AfterDay,
  GuestBook,
  GuestPhoto,
  GuestPhotos,
  GuestPostKind,
  GuestPostStatus,
  Reaction,
  ImageCredit,
  Video,
  ReminderOffset,
  ImageSource,
  InstanceSettings,
  Moderation,
  ReportReason,
  RepeatRule,
  ProgrammeRule,
  RevealRule,
  Route,
  ThemeOverride,
} from '@daymark/core';
import { sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

// Change a table here, then run `pnpm --filter @daymark/db generate` and commit the migration.

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date());

const updatedAt = () =>
  integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`0`)
    .$defaultFn(() => new Date())
    .$onUpdateFn(() => new Date());

// The tables below, up to `authSchema`, are Better Auth's (with its admin, two-factor and passkey
// plugins): property names are its field names, columns are ours.

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  role: text('role', { enum: ['admin', 'user'] }).notNull(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  banned: integer('banned', { mode: 'boolean' }).default(false),
  banReason: text('ban_reason'),
  banExpires: integer('ban_expires', { mode: 'timestamp_ms' }),
  /** Set by Daymark when a session starts (M21); null for someone who never signed in. */
  lastSignInAt: integer('last_sign_in_at', { mode: 'timestamp_ms' }),
  /** Better Auth's two-factor plugin (M31): on once a code from an authenticator app is confirmed. */
  twoFactorEnabled: integer('two_factor_enabled', { mode: 'boolean' }).notNull().default(false),
  /**
   * Someone who signed up on their own with an address nobody has confirmed yet (M35): they can't
   * sign in until they open the link mailed to it. Cleared once the address is confirmed.
   */
  mustConfirmEmail: integer('must_confirm_email', { mode: 'boolean' }).notNull().default(false),
  /** Someone who signed up while registration asked for approval, until an admin gives it (M35). */
  awaitingApproval: integer('awaiting_approval', { mode: 'boolean' }).notNull().default(false),
  /**
   * An admin's daily mail of new reports (M38): null while off; else how far reports have been
   * mailed, set to the moment it was switched on.
   */
  reportSummaryAt: integer('report_summary_at', { mode: 'timestamp_ms' }),
  /**
   * The one-time unlock (M52): bought, given by an admin, or kept by someone who invited editors
   * before it was sold; null for none. A refund clears a bought one.
   */
  unlocked: text('unlocked', { enum: ['paid', 'granted', 'kept'] }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * Purchases of the unlock (M52), one per store order: a purchase unlocks one account only, and a
 * refund found later locks it again. Kept when the account goes, so the order can't be used twice.
 */
export const purchases = sqliteTable('purchases', {
  id: text('id').primaryKey(),
  userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
  store: text('store', { enum: ['play'] }).notNull(),
  orderId: text('order_id').notNull().unique(),
  /** SHA-256 of the store's purchase token, so the same token is never taken twice. */
  tokenHash: text('token_hash').notNull().unique(),
  productId: text('product_id').notNull(),
  refundedAt: integer('refunded_at', { mode: 'timestamp_ms' }),
  createdAt: createdAt(),
});

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    impersonatedBy: text('impersonated_by'),
    /**
     * Whether the session counts as more than a password (M31): made with a passkey, or the person
     * added one in it, or it was already open when an admin began to require a second step.
     */
    secondStep: integer('second_step', { mode: 'boolean' }).notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('sessions_user').on(t.userId)],
);

/** Sign-in methods; for email and password, `providerId` is `credential` and `password` a hash. */
export const accounts = sqliteTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
    refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('accounts_user').on(t.userId)],
);

export const verifications = sqliteTable(
  'verifications',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('verifications_identifier').on(t.identifier)],
);

/**
 * A code from an authenticator app (M31), Better Auth's two-factor plugin. `secret` is encrypted by
 * Better Auth with a key from `DAYMARK_SECRET`; `backupCodes` is a JSON list of recovery-code hashes
 * (`auth.ts`), never the codes. `verified` is false until the first code is confirmed.
 */
export const twoFactors = sqliteTable(
  'two_factors',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    verified: integer('verified', { mode: 'boolean' }).notNull().default(true),
    failedVerificationCount: integer('failed_verification_count').notNull().default(0),
    lockedUntil: integer('locked_until', { mode: 'timestamp_ms' }),
  },
  (t) => [uniqueIndex('two_factors_user').on(t.userId)],
);

/** Passkeys (M31), Better Auth's passkey plugin: public keys only, nothing secret. */
export const passkeys = sqliteTable(
  'passkeys',
  {
    id: text('id').primaryKey(),
    name: text('name'),
    publicKey: text('public_key').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    credentialID: text('credential_id').notNull(),
    counter: integer('counter').notNull(),
    deviceType: text('device_type').notNull(),
    backedUp: integer('backed_up', { mode: 'boolean' }).notNull(),
    transports: text('transports'),
    aaguid: text('aaguid'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    index('passkeys_user').on(t.userId),
    uniqueIndex('passkeys_credential').on(t.credentialID),
  ],
);

/** The tables by Better Auth's model names, for its Drizzle adapter. */
export const authSchema = {
  user: users,
  session: sessions,
  account: accounts,
  verification: verifications,
  twoFactor: twoFactors,
  passkey: passkeys,
};

export const decks = sqliteTable(
  'decks',
  {
    id: text('id').primaryKey(),
    /**
     * Who made the deck (M23: its first owner, whom no member can remove). Their uploads, their
     * account being disabled and deleting it still follow this column; access follows `deck_members`.
     */
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    slug: text('slug'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
    showOnDashboard: integer('show_on_dashboard', { mode: 'boolean' }).notNull(),
    access: text('access', { enum: ['private', 'link', 'password'] }).notNull(),
    /** Set in M7; only ever a hash. */
    passwordHash: text('password_hash'),
    /** The owner's choice to let search engines find it (M30). */
    discoverable: integer('discoverable', { mode: 'boolean' }).notNull().default(false),
    order: text('order_mode', { enum: ['chronological', 'manual'] }).notNull(),
    /** What visitors see of a moment once its day is over (M26). */
    afterDay: text('after_day', {
      enum: ['keep', 'hide', 'memories'] as const satisfies readonly AfterDay[],
    })
      .notNull()
      .default('keep'),
    /** When the deck was archived (M26); null while it is on the dashboard. */
    archivedAt: integer('archived_at', { mode: 'timestamp_ms' }),
    /** Whether an archived deck's link still opens it for visitors. */
    archiveLink: integer('archive_link', { mode: 'boolean' }).notNull().default(true),
    /** How long a TV or kiosk shows each moment, in seconds (M36). */
    kioskSeconds: integer('kiosk_seconds').notNull().default(60),
    /**
     * Set while an admin holds the deck after reports (M38): out of search results, or disabled
     * for visitors. Its owners can't switch either back; a copy of the deck keeps it.
     */
    moderation: text('moderation', { mode: 'json' }).$type<Moderation>(),
    /** The guest book (M32), as its owners set it; null: off. */
    guestBook: text('guest_book', { mode: 'json' }).$type<GuestBook>(),
    /** Photographs from guests (M33): on or off, and the moments that take them. */
    guestPhotos: text('guest_photos', { mode: 'json' }).$type<GuestPhotos>(),
    theme: text('theme', { mode: 'json' }).$type<ThemeOverride>().notNull(),
    /** Raised by every change to the deck itself (M45), so a save based on an older one is refused. */
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [uniqueIndex('decks_slug').on(t.slug), index('decks_owner').on(t.ownerId)],
);

export const events = sqliteTable(
  'events',
  {
    id: text('id').primaryKey(),
    deckId: text('deck_id')
      .notNull()
      .references(() => decks.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    localDateTime: text('local_date_time').notNull(),
    timeZone: text('time_zone').notNull(),
    /** How the moment repeats, null for once; see `recurrence.ts` in `@daymark/core`. */
    repeat: text('repeat', { mode: 'json' }).$type<RepeatRule>(),
    /** When a covered moment opens to visitors (M25), null for one never covered. */
    reveal: text('reveal', { mode: 'json' }).$type<RevealRule>(),
    eyebrow: text('eyebrow'),
    headline: text('headline').notNull(),
    arrivalText: text('arrival_text'),
    route: text('route', { mode: 'json' }).$type<Route>(),
    visible: integer('visible', { mode: 'boolean' }).notNull(),
    theme: text('theme', { mode: 'json' }).$type<ThemeOverride>(),
    /** Raised by every save (M23), so a save based on an older version is refused. */
    version: integer('version').notNull().default(1),
    /**
     * Set when the moment became a memory (M26), with its note; the album is the rows in `images`
     * marked `album`.
     */
    memory: text('memory', { mode: 'json' }).$type<{ note?: string }>(),
    /** The day's programme (M34), null for a moment without one. */
    programme: text('programme', { mode: 'json' }).$type<ProgrammeRule>(),
  },
  (t) => [index('events_deck').on(t.deckId, t.position)],
);

export const images = sqliteTable(
  'images',
  {
    id: text('id').primaryKey(),
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    source: text('source', { mode: 'json' }).$type<ImageSource>().notNull(),
    focusX: real('focus_x'),
    focusY: real('focus_y'),
    alt: text('alt'),
    /** The photographer and provider, for a photograph found through Unsplash or Pexels (M29). */
    credit: text('credit', { mode: 'json' }).$type<ImageCredit>(),
    /** The clip this upload is the poster of (M27), stored beside it; null for a still. */
    video: text('video', { mode: 'json' }).$type<Video>(),
    /** One of the photographs from the day in the moment's memory (M26), not the moment's own. */
    album: integer('album', { mode: 'boolean' }).notNull().default(false),
  },
  (t) => [index('images_event').on(t.eventId, t.position)],
);

/**
 * A deck's own photographs (M44): one slideshow behind every moment without photographs of its
 * own. The same columns as a moment's `images`, but for the deck.
 */
export const deckImages = sqliteTable(
  'deck_images',
  {
    id: text('id').primaryKey(),
    deckId: text('deck_id')
      .notNull()
      .references(() => decks.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    source: text('source', { mode: 'json' }).$type<ImageSource>().notNull(),
    focusX: real('focus_x'),
    focusY: real('focus_y'),
    alt: text('alt'),
    credit: text('credit', { mode: 'json' }).$type<ImageCredit>(),
    video: text('video', { mode: 'json' }).$type<Video>(),
  },
  (t) => [index('deck_images_deck').on(t.deckId, t.position)],
);

/**
 * Who may reach a deck, and how (M23): `owner` everything, including sharing and deleting;
 * `editor` its moments, photographs and words; `viewer` sees it while it is private. `position`
 * is the deck's place on that person's dashboard.
 */
export const deckMembers = sqliteTable(
  'deck_members',
  {
    deckId: text('deck_id')
      .notNull()
      .references(() => decks.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['owner', 'editor', 'viewer'] }).notNull(),
    position: integer('position').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.deckId, t.userId] }),
    index('deck_members_user').on(t.userId, t.position),
  ],
);

/**
 * Key `instance`: the settings admins change at runtime. Key `sweptAt`: when a Node server last
 * swept unused uploads (a Worker keeps that in its Durable Object's storage).
 */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<InstanceSettings | number>().notNull(),
});

/**
 * The library's collections (M43), made before their images: renaming one renames it for every
 * image at once. The cover is one of its images; without one, the first image stands in.
 */
export const libraryCollections = sqliteTable(
  'library_collections',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    position: integer('position').notNull(),
    coverId: text('cover_id').references((): AnySQLiteColumn => libraryImages.id, {
      onDelete: 'set null',
    }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('library_collections_name').on(t.name),
    index('library_collections_position').on(t.position),
  ],
);

/** The library: images admins provide for every owner to pick, each in one collection. */
export const libraryImages = sqliteTable(
  'library_images',
  {
    id: text('id').primaryKey(),
    key: text('key').notNull(),
    /** A collection holding images can't be deleted; move them first. */
    collectionId: text('collection_id')
      .notNull()
      .references((): AnySQLiteColumn => libraryCollections.id, { onDelete: 'restrict' }),
    position: integer('position').notNull(),
    alt: text('alt'),
    focusX: real('focus_x'),
    focusY: real('focus_y'),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('library_images_key').on(t.key),
    index('library_images_collection').on(t.collectionId, t.position),
  ],
);

/**
 * One-time invitations copied by hand: an admin's to Daymark (M21), or a deck owner's to one deck
 * (M23, `deckId` set). Only a SHA-256 of the token is kept, so the database alone can't be used
 * to accept one.
 */
export const invites = sqliteTable(
  'invites',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull(),
    /** Fills in the sign-up form; the person may change it. */
    email: text('email'),
    role: text('role', { enum: ['admin', 'user'] }).notNull(),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    /** When it was accepted; an accepted invitation never works again. */
    usedAt: integer('used_at', { mode: 'timestamp_ms' }),
    usedBy: text('used_by').references(() => users.id, { onDelete: 'set null' }),
    /** A deck invitation's deck and the role it gives there; null for an admin's invitation. */
    deckId: text('deck_id').references(() => decks.id, { onDelete: 'cascade' }),
    deckRole: text('deck_role', { enum: ['owner', 'editor', 'viewer'] }),
  },
  (t) => [uniqueIndex('invites_token_hash').on(t.tokenHash), index('invites_deck').on(t.deckId)],
);

/**
 * Deck invitations mailed (M51), one row each, to limit how many a person sends in 24 hours: who
 * and when, never to whom. Older rows go when the next one is counted. Apart from `invites`, so withdrawing one or deleting its deck gives
 * none back.
 */
export const inviteMails = sqliteTable(
  'invite_mails',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sentAt: integer('sent_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('invite_mails_user').on(t.userId, t.sentAt)],
);

/**
 * How often something was tried or mailed lately (M51), to limit it: the tries at a password, the
 * mails to one address. `key` is a keyed hash of what is counted, never the address itself; a row
 * goes when its window has ended and the next one is counted.
 */
export const attempts = sqliteTable(
  'attempts',
  {
    key: text('key').primaryKey(),
    count: integer('count').notNull(),
    until: integer('until', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [index('attempts_until').on(t.until)],
);

/**
 * How many times visitors opened a deck on a day (M22): daily totals only, nothing about who
 * visited. `day` is the UTC date, `YYYY-MM-DD`; owners' own visits aren't counted.
 */
export const deckViews = sqliteTable(
  'deck_views',
  {
    deckId: text('deck_id')
      .notNull()
      .references(() => decks.id, { onDelete: 'cascade' }),
    day: text('day').notNull(),
    views: integer('views').notNull(),
  },
  (t) => [primaryKey({ columns: [t.deckId, t.day] })],
);

/**
 * Personal access tokens (M29): a person's scripts and dashboards use one instead of a session.
 * Only a SHA-256 of the token is kept; `prefix` is its first characters, to tell tokens apart.
 * The Android app's sign-in (M49) is a row here too, with `kind` `app`: it ends with the person's
 * sessions, and its expiry moves on while the app is used.
 */
export const apiTokens = sqliteTable(
  'api_tokens',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    scope: text('scope', { enum: ['read', 'write'] }).notNull(),
    tokenHash: text('token_hash').notNull(),
    prefix: text('prefix').notNull(),
    kind: text('kind', { enum: ['personal', 'app'] })
      .notNull()
      .default('personal'),
    createdAt: createdAt(),
    /** Null: until revoked. */
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    uniqueIndex('api_tokens_token_hash').on(t.tokenHash),
    index('api_tokens_user').on(t.userId),
  ],
);

/**
 * One-time codes that carry a sign-in from the browser to the Android app (M49): the code's
 * peppered hash, whom it signs in and the PKCE challenge only the app that asked can answer.
 * Deleted as they are used.
 */
export const appCodes = sqliteTable('app_codes', {
  codeHash: text('code_hash').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  challenge: text('challenge').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
});

/**
 * A deck's webhook (M29): Daymark posts to `url` when one of its moments arrives, signed with
 * `secret` (kept as is: signing needs it). `checkedAt` is how far moments have been looked at.
 */
export const webhooks = sqliteTable('webhooks', {
  deckId: text('deck_id')
    .primaryKey()
    .references(() => decks.id, { onDelete: 'cascade' }),
  url: text('url').notNull(),
  secret: text('secret').notNull(),
  createdAt: createdAt(),
  checkedAt: integer('checked_at', { mode: 'timestamp_ms' }).notNull(),
  lastSentAt: integer('last_sent_at', { mode: 'timestamp_ms' }),
  lastStatus: integer('last_status'),
  lastError: text('last_error'),
  /**
   * Who last set the address (M23): calls run with their rights, so a co-owner can't borrow an
   * admin's leave to reach a local address. Null when they're gone: then the deck's maker.
   */
  setBy: text('set_by').references(() => users.id, { onDelete: 'set null' }),
});

/**
 * Reminders that failed (a mail or push service that was down), and when to try them again. Only
 * which they were is kept: the words are worked out anew, so a moment moved meanwhile isn't
 * announced for its old day. A programme item's aren't kept: “in 15 minutes” can't wait. `to` is `mail` or a push endpoint.
 */
export type ReminderRetry = {
  at: number;
  failed: { moment: string; instant: number; to: string[] }[];
};

/**
 * Reminders (M24). A member's row (`userId` set) holds their choice for every moment of a deck
 * (`eventId` null) or for one moment; a visitor's row (`userId` null) is one subscription by
 * mail (`email`) or by this device's notifications (`endpoint`, `p256dh`, `auth`), and holds no
 * more than that. `checkedAt` is how far reminders have been sent.
 */
export const reminders = sqliteTable(
  'reminders',
  {
    id: text('id').primaryKey(),
    deckId: text('deck_id')
      .notNull()
      .references(() => decks.id, { onDelete: 'cascade' }),
    eventId: text('event_id').references(() => events.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'cascade' }),
    offsets: text('offsets', { mode: 'json' }).$type<ReminderOffset[]>().notNull(),
    /** The local time of day, `HH:mm`, in each moment's own zone. */
    atTime: text('at_time').notNull(),
    /** A member's: by mail to their account's address, and to their devices (`push_devices`). */
    byMail: integer('by_mail', { mode: 'boolean' }).notNull(),
    byPush: integer('by_push', { mode: 'boolean' }).notNull(),
    email: text('email'),
    endpoint: text('endpoint'),
    p256dh: text('p256dh'),
    auth: text('auth'),
    /** A visitor's mail starts only once they open the link sent to it. */
    confirmed: integer('confirmed', { mode: 'boolean' }).notNull(),
    createdAt: createdAt(),
    checkedAt: integer('checked_at', { mode: 'timestamp_ms' }).notNull(),
    /** What couldn't be sent in the last pass and is tried once more; null when nothing waits. */
    retry: text('retry', { mode: 'json' }).$type<ReminderRetry>(),
  },
  (t) => [index('reminders_deck').on(t.deckId), index('reminders_user').on(t.userId)],
);

/** A member's browsers that take reminders as notifications (M24), by their push subscription. */
export const pushDevices = sqliteTable(
  'push_devices',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('push_devices_endpoint').on(t.endpoint),
    index('push_devices_user').on(t.userId),
  ],
);

/**
 * Reports (M38): one per person per item. `kind` and `targetId` name the item: a deck now, a
 * greeting (M32) or a guest's photograph (M33) later; `deckId` is the deck it belongs to, so a
 * report goes with its deck. `status` is `open` until an admin dismisses it or acts on it.
 * Reporters are shown to admins only, never to the deck's owners.
 */
export const reports = sqliteTable(
  'reports',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: ['deck', 'greeting', 'photo'] }).notNull(),
    targetId: text('target_id').notNull(),
    deckId: text('deck_id')
      .notNull()
      .references(() => decks.id, { onDelete: 'cascade' }),
    reporterId: text('reporter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reason: text('reason', {
      enum: [
        'spam',
        'abuse',
        'explicit',
        'private',
        'other',
      ] as const satisfies readonly ReportReason[],
    }).notNull(),
    note: text('note'),
    status: text('status', { enum: ['open', 'dismissed', 'actioned'] })
      .notNull()
      .default('open'),
    createdAt: createdAt(),
    resolvedAt: integer('resolved_at', { mode: 'timestamp_ms' }),
    resolvedBy: text('resolved_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    uniqueIndex('reports_once').on(t.kind, t.targetId, t.reporterId),
    index('reports_status').on(t.status, t.createdAt),
    index('reports_deck').on(t.deckId),
  ],
);

/**
 * What guests leave on a deck's moments (M32): a greeting now, a photograph with M33. Each waits
 * as `pending` until an owner or editor approves or hides it (or shows at once when the deck says
 * so). It keeps only its writer's account, its text and times: nothing about their device. It
 * goes with its moment, its deck and its writer's account.
 */
export const guestPosts = sqliteTable(
  'guest_posts',
  {
    id: text('id').primaryKey(),
    kind: text('kind', {
      enum: ['greeting', 'photo'] as const satisfies readonly GuestPostKind[],
    }).notNull(),
    deckId: text('deck_id')
      .notNull()
      .references(() => decks.id, { onDelete: 'cascade' }),
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    /** A photograph's upload (M33), in the deck maker's folder; null for a greeting. */
    photo: text('photo', { mode: 'json' }).$type<GuestPhoto>(),
    status: text('status', {
      enum: ['pending', 'approved', 'hidden'] as const satisfies readonly GuestPostStatus[],
    }).notNull(),
    createdAt: createdAt(),
    decidedAt: integer('decided_at', { mode: 'timestamp_ms' }),
    decidedBy: text('decided_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('guest_posts_deck').on(t.deckId, t.status),
    index('guest_posts_event').on(t.eventId, t.status),
    index('guest_posts_user').on(t.userId),
  ],
);

/** One reaction per person per moment (M32); it goes with its moment and its person's account. */
export const reactions = sqliteTable(
  'reactions',
  {
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    deckId: text('deck_id')
      .notNull()
      .references(() => decks.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    reaction: text('reaction', {
      enum: [
        'love',
        'celebrate',
        'cantwait',
        'cheers',
        'wonderful',
      ] as const satisfies readonly Reaction[],
    }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.userId] }), index('reactions_deck').on(t.deckId)],
);
