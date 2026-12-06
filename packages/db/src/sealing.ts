// The values Daymark seals at rest (M42), as the start-up pass reads and rewrites them: a
// webhook's signing secret and a browser's push secret. The database only stores strings; the
// sealing itself is the server's (apps/server/src/secrets.ts), with WebCrypto.
import { and, eq, isNotNull } from 'drizzle-orm';

import type { Db } from './db';
import { pushDevices, reminders, webhooks } from './schema';

export type StoredSecret = {
  kind: 'webhook' | 'push-device' | 'reminder';
  /** The row: a webhook's deck id, or the device's or subscription's id. */
  id: string;
  value: string;
};

/** Every stored secret Daymark reads back, sealed or not. */
export function storedSecrets(db: Db): StoredSecret[] {
  return [
    ...db
      .select({ id: webhooks.deckId, value: webhooks.secret })
      .from(webhooks)
      .all()
      .map((r) => ({ kind: 'webhook' as const, ...r })),
    ...db
      .select({ id: pushDevices.id, value: pushDevices.auth })
      .from(pushDevices)
      .all()
      .map((r) => ({ kind: 'push-device' as const, ...r })),
    ...db
      .select({ id: reminders.id, value: reminders.auth })
      .from(reminders)
      .where(isNotNull(reminders.auth))
      .all()
      .flatMap((r) =>
        r.value === null ? [] : [{ kind: 'reminder' as const, ...r, value: r.value }],
      ),
  ];
}

/** Writes a stored secret back sealed, unless it changed since it was read (a new secret). */
export function replaceStoredSecret(db: Db, secret: StoredSecret, value: string): void {
  if (secret.kind === 'webhook') {
    db.update(webhooks)
      .set({ secret: value })
      .where(and(eq(webhooks.deckId, secret.id), eq(webhooks.secret, secret.value)))
      .run();
  } else if (secret.kind === 'push-device') {
    db.update(pushDevices)
      .set({ auth: value })
      .where(and(eq(pushDevices.id, secret.id), eq(pushDevices.auth, secret.value)))
      .run();
  } else {
    db.update(reminders)
      .set({ auth: value })
      .where(and(eq(reminders.id, secret.id), eq(reminders.auth, secret.value)))
      .run();
  }
}
