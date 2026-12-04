import type { ImageSource, InstanceSettings, Route, ThemeOverride } from '@daymark/core';
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

// Change a table here, then run `pnpm --filter @daymark/db generate` and commit the migration.

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date());

/** Accounts. M3 adds what Better Auth needs (sessions, credentials) beside this table. */
export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  role: text('role', { enum: ['admin', 'user'] }).notNull(),
  createdAt: createdAt(),
});

export const decks = sqliteTable(
  'decks',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    slug: text('slug'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull(),
    showOnDashboard: integer('show_on_dashboard', { mode: 'boolean' }).notNull(),
    access: text('access', { enum: ['private', 'link', 'password'] }).notNull(),
    /** Set in M7; only ever a hash. */
    passwordHash: text('password_hash'),
    order: text('order_mode', { enum: ['chronological', 'manual'] }).notNull(),
    theme: text('theme', { mode: 'json' }).$type<ThemeOverride>().notNull(),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [uniqueIndex('decks_slug').on(t.slug), index('decks_owner').on(t.ownerId, t.position)],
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
    eyebrow: text('eyebrow'),
    headline: text('headline').notNull(),
    arrivalText: text('arrival_text'),
    route: text('route', { mode: 'json' }).$type<Route>(),
    visible: integer('visible', { mode: 'boolean' }).notNull(),
    theme: text('theme', { mode: 'json' }).$type<ThemeOverride>(),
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
  },
  (t) => [index('images_event').on(t.eventId, t.position)],
);

/** One row, key `instance`: the settings admins change at runtime. */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<InstanceSettings>().notNull(),
});
