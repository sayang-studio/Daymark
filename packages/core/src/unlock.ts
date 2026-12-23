// The one-time unlock (M52): on an instance that sells it, a person who paid once (or was given
// it) gets more room for photographs, more decks, and may invite others to edit them.
import { z } from 'zod';

import type { InstanceSettings, Quotas } from './schema';

/** How an account came to be unlocked: bought, given by an admin, or kept from before. */
export const UnlockedSchema = z.enum(['paid', 'granted', 'kept']);
export type Unlocked = z.infer<typeof UnlockedSchema>;

/** What an account sees about the unlock: whether it is sold here and what it gives. */
export type UnlockStatus = {
  /** Whether this Daymark sells the unlock; when off, nothing here is limited by it. */
  on: boolean;
  unlocked: Unlocked | null;
  /** Room for photographs with it, in MB. */
  storageMb: number;
  /** How many decks with it; `null` where decks aren't limited, missing from an older server. */
  decks?: number | null;
  /** The Google Play product to buy, or `null` where it can't be bought. */
  playProduct: string | null;
};

/** Words for whoever needs the unlock to invite someone to edit. */
export const UNLOCK_TO_INVITE =
  'Inviting people to edit your decks needs Daymark unlocked: a one-time purchase in the Android app. Sharing a link to look is free.';

type Limits = Pick<InstanceSettings, 'quotas' | 'unlock'>;

/** How many decks an unlocked person may have: never fewer than the usual, `null` for no limit. */
export const unlockedDecks = ({ quotas, unlock }: Limits): number | null =>
  quotas.decks === null ? null : Math.max(quotas.decks, unlock.decks);

/** A person's limits: the unlock's room and decks in place of the usual, when they have it. */
export function quotasFor(settings: Limits, unlocked: Unlocked | null): Quotas {
  const { quotas, unlock } = settings;
  if (!unlock.on || !unlocked) return quotas;
  return {
    ...quotas,
    storageMb: quotas.storageMb === null ? null : Math.max(quotas.storageMb, unlock.storageMb),
    decks: unlockedDecks(settings),
  };
}

/** Whether someone may invite people to edit or own a deck: always, unless the unlock is sold. */
export function mayInviteEditors(settings: InstanceSettings, unlocked: Unlocked | null): boolean {
  return !settings.unlock.on || unlocked !== null;
}
