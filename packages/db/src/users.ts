import { randomUUID } from 'node:crypto';

import {
  DEFAULT_SETTINGS,
  InstanceSettingsSchema,
  type InstanceSettings,
  type SettingsPatch,
  type UserRole,
} from '@daymark/core';
import { count, eq } from 'drizzle-orm';

import type { Db } from './client';
import { settings, users } from './schema';

export type User = { id: string; email: string; name: string; role: UserRole };

export function createUser(db: Db, input: { email: string; name: string; role: UserRole }): User {
  const row = db
    .insert(users)
    .values({
      id: randomUUID(),
      email: input.email.trim().toLowerCase(),
      name: input.name,
      role: input.role,
    })
    .returning()
    .get();
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

/** How many accounts exist; none means the instance still needs its first owner. */
export function countUsers(db: Db): number {
  return db.select({ n: count() }).from(users).get()?.n ?? 0;
}

/** How many admins exist; the last one may not be removed, banned or demoted. */
export function countAdmins(db: Db): number {
  return db.select({ n: count() }).from(users).where(eq(users.role, 'admin')).get()?.n ?? 0;
}

/** The email of the only account, or `null` unless there is exactly one; for single-owner sign-in. */
export function soleUserEmail(db: Db): string | null {
  const rows = db.select({ email: users.email }).from(users).limit(2).all();
  return rows.length === 1 ? (rows[0]?.email ?? null) : null;
}

export function getUser(db: Db, id: string): User | null {
  const row = db.select().from(users).where(eq(users.id, id)).get();
  return row ? { id: row.id, email: row.email, name: row.name, role: row.role } : null;
}

const KEY = 'instance';

/** The instance's settings; fields a stored row lacks (from an older version) take defaults. */
export function getSettings(db: Db): InstanceSettings {
  const row = db.select().from(settings).where(eq(settings.key, KEY)).get();
  const merged = { ...DEFAULT_SETTINGS, ...(row?.value ?? {}) };
  const parsed = InstanceSettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_SETTINGS;
}

export function updateSettings(db: Db, patch: SettingsPatch): InstanceSettings {
  const next = InstanceSettingsSchema.parse({ ...getSettings(db), ...patch });
  db.insert(settings)
    .values({ key: KEY, value: next })
    .onConflictDoUpdate({ target: settings.key, set: { value: next } })
    .run();
  return next;
}
