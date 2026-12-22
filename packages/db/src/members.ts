// Deck membership and roles: who may see and change which deck.
import type { DeckInvitation, DeckMember, DeckRole, Membership } from '@daymark/core';
import { and, asc, count, eq, inArray, isNotNull, isNull, max, ne, or, sql } from 'drizzle-orm';

import type { Db } from './client';
import { madeByAnOwner, open } from './invites';
import { deckMembers, decks, invites, users } from './schema';

// Shared decks (M23). Access to a deck in the management app follows its members, never
// `decks.owner_id` alone: that column names who made the deck, who is always an owner member and
// whom nobody can remove or demote, so a deck can't be taken from the person who made it.

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type DeckRow = typeof decks.$inferSelect;

/** What a role allows, least first: each role may do everything the ones before it may. */
const RANK: Record<DeckRole, number> = { viewer: 0, editor: 1, owner: 2 };

/** Whether `role` allows what `need` does. */
export const roleAllows = (role: DeckRole, need: DeckRole): boolean => RANK[role] >= RANK[need];

/** A change to a deck's members that can't be made; the API answers 409 with `code`. */
export class MemberError extends Error {
  constructor(
    readonly code: 'maker' | 'already-member' | 'no-account',
    message: string,
  ) {
    super(message);
  }
}

/** Someone's role on a deck, or `null` when they aren't one of its members. */
export function deckRole(db: Tx | Db, userId: string, deckId: string): DeckRole | null {
  return (
    db
      .select({ role: deckMembers.role })
      .from(deckMembers)
      .where(and(eq(deckMembers.deckId, deckId), eq(deckMembers.userId, userId)))
      .get()?.role ?? null
  );
}

/** The deck, when `userId` is a member whose role allows `need`; otherwise `undefined`. */
export function reachDeck(
  db: Tx | Db,
  userId: string,
  deckId: string,
  need: DeckRole,
): DeckRow | undefined {
  const row = db
    .select({ deck: decks, role: deckMembers.role })
    .from(deckMembers)
    .innerJoin(decks, eq(decks.id, deckMembers.deckId))
    .where(and(eq(deckMembers.deckId, deckId), eq(deckMembers.userId, userId)))
    .get();
  return row && roleAllows(row.role, need) ? row.deck : undefined;
}

/** The ids of the decks someone is a member of, with at least `need`'s rights. */
export function memberDeckIds(db: Tx | Db, userId: string, need: DeckRole = 'viewer'): string[] {
  return db
    .select({ deckId: deckMembers.deckId, role: deckMembers.role })
    .from(deckMembers)
    .where(eq(deckMembers.userId, userId))
    .all()
    .filter((r) => roleAllows(r.role, need))
    .map((r) => r.deckId);
}

/** Makes someone a member, last on their dashboard. */
export function insertMember(tx: Tx | Db, deckId: string, userId: string, role: DeckRole): void {
  const last = tx
    .select({ p: max(deckMembers.position) })
    .from(deckMembers)
    .where(eq(deckMembers.userId, userId))
    .get();
  tx.insert(deckMembers)
    .values({ deckId, userId, role, position: (last?.p ?? -1) + 1, createdAt: new Date() })
    .run();
}

/** How each of these decks is reached by `userId`, by deck id. */
export function memberships(
  db: Tx | Db,
  userId: string,
  deckIds: readonly string[],
): Map<string, Membership> {
  if (deckIds.length === 0) return new Map();
  const ids = [...deckIds];
  const counts = new Map(
    db
      .select({ deckId: deckMembers.deckId, n: count() })
      .from(deckMembers)
      .where(inArray(deckMembers.deckId, ids))
      .groupBy(deckMembers.deckId)
      .all()
      .map((r) => [r.deckId, r.n]),
  );
  const rows = db
    .select({
      deckId: decks.id,
      makerId: decks.ownerId,
      makerName: users.name,
      role: deckMembers.role,
    })
    .from(decks)
    .innerJoin(users, eq(users.id, decks.ownerId))
    .innerJoin(deckMembers, and(eq(deckMembers.deckId, decks.id), eq(deckMembers.userId, userId)))
    .where(inArray(decks.id, ids))
    .all();
  return new Map(
    rows.map((r) => [
      r.deckId,
      {
        role: r.role,
        sharedBy: r.makerId === userId ? null : { id: r.makerId, name: r.makerName },
        members: counts.get(r.deckId) ?? 1,
      },
    ]),
  );
}

/** A deck's members, owners first, then in the order they joined. */
export function listMembers(db: Db, deckId: string): DeckMember[] {
  const maker = db.select({ id: decks.ownerId }).from(decks).where(eq(decks.id, deckId)).get();
  const rows = db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: deckMembers.role,
      joined: deckMembers.createdAt,
    })
    .from(deckMembers)
    .innerJoin(users, eq(users.id, deckMembers.userId))
    .where(eq(deckMembers.deckId, deckId))
    .orderBy(asc(deckMembers.createdAt))
    .all();
  return rows
    .map(({ joined, ...r }) => ({ ...r, maker: r.id === maker?.id, joined }))
    .sort(
      (a, b) =>
        Number(b.maker) - Number(a.maker) ||
        RANK[b.role] - RANK[a.role] ||
        a.joined.getTime() - b.joined.getTime(),
    )
    .map(({ joined, ...r }) => (void joined, r));
}

/**
 * Adds someone with an account to a deck by their email. Only for the deck's owners: the caller
 * checks that. Throws `MemberError` when nobody has that email or they're a member already. An
 * address nobody confirmed may not be that person's, so it counts as nobody's and gets the same
 * answer; `unconfirmed` lets it count, for a Daymark without mail, which has no way to confirm one.
 */
export function addMemberByEmail(
  db: Db,
  deckId: string,
  email: string,
  role: DeckRole,
  { unconfirmed = false } = {},
): DeckMember {
  return db.transaction((tx) => {
    const user = tx
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(
        and(
          eq(users.email, email.trim().toLowerCase()),
          unconfirmed ? undefined : eq(users.emailVerified, true),
        ),
      )
      .get();
    if (!user) {
      throw new MemberError(
        'no-account',
        'Nobody here has an account with that email, or they haven’t confirmed it yet. Send them a link instead.',
      );
    }
    if (deckRole(tx, user.id, deckId)) {
      throw new MemberError('already-member', 'They’re already a member of this deck.');
    }
    insertMember(tx, deckId, user.id, role);
    return { ...user, role, maker: false };
  });
}

const makerOf = (tx: Tx | Db, deckId: string) =>
  tx.select({ id: decks.ownerId }).from(decks).where(eq(decks.id, deckId)).get()?.id;

const refuseMaker = () => {
  throw new MemberError('maker', 'The person who made a deck stays its owner.');
};

/** Changes a member's role; `false` when they aren't a member. The deck's maker keeps theirs. */
export function setMemberRole(db: Db, deckId: string, userId: string, role: DeckRole): boolean {
  return db.transaction((tx) => {
    if (makerOf(tx, deckId) === userId) refuseMaker();
    const changed = tx
      .update(deckMembers)
      .set({ role })
      .where(and(eq(deckMembers.deckId, deckId), eq(deckMembers.userId, userId)))
      .returning({ id: deckMembers.userId })
      .all();
    return changed.length > 0;
  });
}

/**
 * Takes someone off a deck (removed by an owner, or leaving); `false` when they weren't on it.
 * Their uploads stay theirs; moments that use them keep showing them.
 */
export function removeMember(db: Db, deckId: string, userId: string): boolean {
  return db.transaction((tx) => {
    if (makerOf(tx, deckId) === userId) refuseMaker();
    const gone = tx
      .delete(deckMembers)
      .where(and(eq(deckMembers.deckId, deckId), eq(deckMembers.userId, userId)))
      .returning({ id: deckMembers.userId })
      .all();
    return gone.length > 0;
  });
}

/** The user ids of a deck's members: whose uploads its moments may use. */
export function memberIds(db: Tx | Db, deckId: string): string[] {
  return db
    .select({ id: deckMembers.userId })
    .from(deckMembers)
    .where(eq(deckMembers.deckId, deckId))
    .all()
    .map((r) => r.id);
}

/**
 * Before an account is deleted: each deck it made that has another owner passes to the owner who
 * joined first, so co-owners keep it. Returns how many decks will still go with the account.
 */
export function handOverDecks(db: Db, userId: string, { dryRun = false } = {}): number {
  return db.transaction((tx) => {
    const made = tx.select({ id: decks.id }).from(decks).where(eq(decks.ownerId, userId)).all();
    let staying = 0;
    for (const { id } of made) {
      const heir = tx
        .select({ userId: deckMembers.userId })
        .from(deckMembers)
        .where(
          and(
            eq(deckMembers.deckId, id),
            eq(deckMembers.role, 'owner'),
            ne(deckMembers.userId, userId),
          ),
        )
        .orderBy(asc(deckMembers.createdAt))
        .get();
      if (!heir) {
        staying++;
        continue;
      }
      if (!dryRun) tx.update(decks).set({ ownerId: heir.userId }).where(eq(decks.id, id)).run();
    }
    return staying;
  });
}

// Deck invitations: one-time links in the `invites` table (M21's), with the deck and role.

type InviteRow = typeof invites.$inferSelect;
const toDeckInvitation = (row: InviteRow): DeckInvitation => ({
  id: row.id,
  role: row.deckRole ?? 'viewer',
  email: row.email,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
});

export function createDeckInvite(
  db: Db,
  input: {
    deckId: string;
    role: DeckRole;
    tokenHash: string;
    createdBy: string;
    expiresAt: Date;
    /** The address it was mailed to (M23, adding by email): the account it makes uses it. */
    email?: string | null;
  },
): DeckInvitation {
  const row = db
    .insert(invites)
    .values({
      id: crypto.randomUUID(),
      tokenHash: input.tokenHash,
      email: input.email ?? null,
      role: 'user',
      deckId: input.deckId,
      deckRole: input.role,
      createdBy: input.createdBy,
      expiresAt: input.expiresAt,
    })
    .returning()
    .get();
  return toDeckInvitation(row);
}

/** A link someone made an account from whose address isn't confirmed yet: nobody has joined by it. */
const waitingToJoin = sql`EXISTS (SELECT 1 FROM users u WHERE u.id = ${invites.usedBy} AND u.must_confirm_email = 1 AND u.email_verified = 0)`;

/** A deck's invitations nobody has joined by yet, oldest first. */
export function listDeckInvites(db: Db, deckId: string, now: Date): DeckInvitation[] {
  return db
    .select()
    .from(invites)
    .where(and(eq(invites.deckId, deckId), or(open(now), and(waitingToJoin, madeByAnOwner))))
    .orderBy(asc(invites.createdAt))
    .all()
    .map(toDeckInvitation);
}

/** Closes a link, also one an account still waits to join by; `false` when there is none. */
export function withdrawDeckInvite(db: Db, deckId: string, id: string): boolean {
  const gone = db
    .delete(invites)
    .where(
      and(
        eq(invites.id, id),
        eq(invites.deckId, deckId),
        or(isNull(invites.usedAt), waitingToJoin),
      ),
    )
    .returning({ id: invites.id })
    .all();
  return gone.length > 0;
}

/** What an open deck invitation offers, for the page that opens it. */
export type DeckInviteInfo = {
  deckId: string;
  deckName: string;
  role: DeckRole;
  invitedBy: string | null;
  /** Who made it, by id; `null` once their account is gone. */
  makerId: string | null;
  /** An admin made it: they pick whom to let in, so the domain list and approval don't apply. */
  byAdmin: boolean;
  expiresAt: Date;
};

/** The open deck invitation behind a token's hash, or `null`. */
export function findDeckInvite(db: Db, tokenHash: string, now: Date): DeckInviteInfo | null {
  const row = db
    .select({ invite: invites, deckName: decks.name, invitedBy: users.name, by: users.role })
    .from(invites)
    .innerJoin(decks, eq(decks.id, invites.deckId))
    .leftJoin(users, eq(users.id, invites.createdBy))
    .where(and(eq(invites.tokenHash, tokenHash), open(now)))
    .get();
  if (!row?.invite.deckId) return null;
  return {
    deckId: row.invite.deckId,
    deckName: row.deckName,
    role: row.invite.deckRole ?? 'viewer',
    invitedBy: row.invitedBy,
    makerId: row.invite.createdBy,
    byAdmin: row.by === 'admin',
    expiresAt: row.invite.expiresAt,
  };
}

/**
 * Accepts a deck invitation for someone signed in: marks it used and makes them a member, in one
 * transaction, so it works once. Someone already on the deck keeps the higher of the two roles.
 * `null` when the invitation is used, withdrawn or too old.
 */
export function joinDeck(db: Db, tokenHash: string, userId: string, now: Date): string | null {
  return db.transaction((tx) => {
    const row = tx
      .update(invites)
      .set({ usedAt: now, usedBy: userId })
      .where(and(eq(invites.tokenHash, tokenHash), isNotNull(invites.deckId), open(now)))
      .returning()
      .get();
    if (!row?.deckId) return null;
    addOrRaise(tx, row.deckId, userId, row.deckRole ?? 'viewer');
    return row.deckId;
  });
}

/** Makes someone a member, or raises their role to `role` when it is higher. */
export function addOrRaise(tx: Tx | Db, deckId: string, userId: string, role: DeckRole): void {
  const current = deckRole(tx, userId, deckId);
  if (!current) insertMember(tx, deckId, userId, role);
  else if (!roleAllows(current, role)) {
    tx.update(deckMembers)
      .set({ role })
      .where(and(eq(deckMembers.deckId, deckId), eq(deckMembers.userId, userId)))
      .run();
  }
}
