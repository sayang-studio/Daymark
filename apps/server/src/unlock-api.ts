// The one-time unlock (M52): what an account sees about it, buying it in the Android app (the
// server checks the purchase with Google), admins giving it, and refunds found later.
import { UnlockedSchema, unlockedDecks, type UnlockStatus } from '@daymark/core';
import {
  getSettings,
  getUser,
  recordPurchase,
  refundPurchase,
  setUnlocked,
  unlockedOf,
  type Db,
  type User,
} from '@daymark/db';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

import type { PlayStore } from './play';

type Env = { Variables: { user: User } };
type Body = <S extends z.ZodType>(c: Context, schema: S) => Promise<z.infer<S>>;

const PurchaseSchema = z.object({ purchaseToken: z.string().min(1).max(4000) }).strict();
const GrantSchema = z.object({ unlocked: z.boolean() }).strict();

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** What an account sees about the unlock. */
export function unlockStatus(db: Db, userId: string, play: PlayStore | null): UnlockStatus {
  const settings = getSettings(db);
  const { unlock } = settings;
  return {
    on: unlock.on,
    unlocked: unlockedOf(db, userId),
    storageMb: unlock.storageMb,
    decks: unlockedDecks(settings),
    playProduct: unlock.on && play ? play.product : null,
  };
}

export function unlockApi({ db, body, play }: { db: Db; body: Body; play: PlayStore | null }) {
  const api = new Hono<Env>();
  const refuse = (status: 402 | 409 | 503, error: string, code: string) => {
    throw new HTTPException(status, { res: Response.json({ error, code }, { status }) });
  };

  api.get('/account/unlock', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json(unlockStatus(db, c.get('user').id, play));
  });

  // The Android app sends the purchase token Google Play gave it; only Google's answer counts.
  api.post('/account/unlock/play', async (c) => {
    const { purchaseToken } = await body(c, PurchaseSchema);
    const me = c.get('user').id;
    if (!getSettings(db).unlock.on || !play) {
      return refuse(503, 'This Daymark doesn’t sell the unlock.', 'unlock-off');
    }
    const check = await play.verify(purchaseToken);
    if (!check.ok) {
      if (check.reason === 'pending') {
        return refuse(
          402,
          'The payment is still pending. It unlocks once Google Play has it.',
          'pending',
        );
      }
      return refuse(402, 'Google Play doesn’t know this purchase as paid.', check.reason);
    }
    const outcome = recordPurchase(db, {
      userId: me,
      orderId: check.orderId,
      tokenHash: await sha256(purchaseToken),
      productId: play.product,
    });
    if (outcome === 'taken') {
      return refuse(409, 'This purchase already unlocked another account.', 'taken');
    }
    if (outcome === 'refunded') return refuse(402, 'This purchase was refunded.', 'refunded');
    return c.json(unlockStatus(db, me, play));
  });

  // Admins give it, to family say, and take back only what they gave.
  api.put('/admin/users/:id/unlock', async (c) => {
    if (c.get('user').role !== 'admin') throw new HTTPException(404, { message: 'Not found' });
    const { unlocked } = await body(c, GrantSchema);
    const id = c.req.param('id');
    if (!getUser(db, id)) throw new HTTPException(404, { message: 'Not found' });
    const now = unlockedOf(db, id);
    if (unlocked && now === null) setUnlocked(db, id, 'granted');
    if (!unlocked && now === 'granted') setUnlocked(db, id, null);
    if (!unlocked && now !== null && now !== 'granted') {
      return refuse(409, 'Only an unlock an admin gave can be taken back here.', 'not-granted');
    }
    return c.json({ unlocked: UnlockedSchema.nullable().parse(unlockedOf(db, id)) });
  });

  return api;
}

/** How often refunds are looked for, and how far back. */
export const REFUNDS_EVERY = 6 * 3600_000;
// Google lists refunds of the last 30 days at most; a day less keeps the request inside that.
const REFUND_WINDOW = 29 * 86_400_000;

/** Locks again the accounts whose purchase Google Play refunded; returns how many orders. */
export async function checkRefunds(db: Db, play: PlayStore, now: number): Promise<number> {
  let n = 0;
  for (const order of await play.voided(now - REFUND_WINDOW)) {
    if (refundPurchase(db, order, new Date(now))) n++;
  }
  return n;
}
