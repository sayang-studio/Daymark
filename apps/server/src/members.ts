// Shared decks (M23): a deck's members, adding someone by email, one-time links to a deck, and
// leaving. Every route answers 404 to someone who isn't on the deck, and 403 to a member whose
// role doesn't allow the change.

import { randomBytes } from 'node:crypto';

import {
  deckForMember,
  DeckInviteCreateSchema,
  MemberAddSchema,
  MemberRoleSchema,
  type DeckRole,
  UNLOCK_TO_INVITE,
  mayInviteEditors,
} from '@daymark/core';
import {
  countInviteMail,
  uncountInviteMail,
  forgetLostSubscribers,
  createDeckInvite,
  deckRole,
  getDeck,
  joinDeck,
  listDeckInvites,
  listMembers,
  removeMember,
  roleAllows,
  setMemberRole,
  withdrawDeckInvite,
  type Db,
  type User,
  getSettings,
  getUser,
  unlockedOf,
  MemberError,
} from '@daymark/db';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { z } from 'zod';

import type { AttemptLimiters } from './access';
import type { Mode } from './config';
import { deckInviteMail, type Mailer } from './mail';
import { INVITE_DAYS, byToken } from './people';
import type { TokenHasher } from './secrets';

type Env = { Variables: { user: User } };

/**
 * How many invitations one person may have mailed in 24 hours, from all their decks. Admins: no
 * limit. Counted in the database (`invite_mails`), so a restart gives none back.
 */
export const INVITE_MAILS_A_DAY = 30;

const WHO_MAY: Record<DeckRole, string> = {
  owner: 'Only the deck’s owners can do that.',
  editor: 'Only the deck’s owners and editors can do that.',
  viewer: '',
};

/** A role in words, for a sentence: “an editor”. */
const roleWords = (role: DeckRole) =>
  role === 'owner' ? 'an owner' : role === 'editor' ? 'an editor' : 'a viewer';

/**
 * The asker's role on the deck in the path, when it allows `need`: 404 for someone who isn't on
 * the deck (it looks missing), 403 for a member with too little.
 */
export function requireRole(db: Db, c: Context<Env>, need: DeckRole): DeckRole {
  const role = deckRole(db, c.get('user').id, c.req.param('deck') ?? '');
  if (!role) throw new HTTPException(404, { message: 'Not found' });
  if (!roleAllows(role, need)) {
    const res = Response.json({ error: WHO_MAY[need], code: 'role' }, { status: 403 });
    throw new HTTPException(403, { res });
  }
  return role;
}

export function memberApi({
  db,
  baseUrl,
  mode,
  now,
  body,
  hashToken,
  limits,
  mailer = null,
}: {
  db: Db;
  baseUrl: URL;
  mode: Mode;
  now: () => number;
  body: <S extends z.ZodType>(c: Context, schema: S) => Promise<z.infer<S>>;
  hashToken: TokenHasher;
  limits: AttemptLimiters;
  /** Sends invitations by email; without it the owner passes the link on. */
  mailer?: Mailer | null;
}) {
  const api = new Hono<Env>();
  const deckId = (c: Context<Env>) => c.req.param('deck') ?? '';
  const notFound = () => new HTTPException(404, { message: 'Not found' });
  // Inviting someone to edit or own a deck needs the unlock where it is sold (M52); looking is free,
  // and admins have no limits.
  const mayGive = (c: Context<Env>, role: DeckRole) => {
    if (role === 'viewer') return;
    const me = getUser(db, c.get('user').id);
    if (me?.role === 'admin' || mayInviteEditors(getSettings(db), unlockedOf(db, me?.id ?? ''))) {
      return;
    }
    const res = Response.json({ error: UNLOCK_TO_INVITE, code: 'unlock' }, { status: 403 });
    throw new HTTPException(403, { res });
  };

  // An address gets only so many invitations by mail from all decks together (M23).
  const inviteMails = limits('invite-mail', 3, 24 * 3600_000);
  /** A one-time link to the deck in the path, bound to `email` when it is mailed there. */
  const makeInvite = async (c: Context<Env>, role: DeckRole, email: string | null) => {
    const token = randomBytes(32).toString('base64url');
    const invite = createDeckInvite(db, {
      deckId: deckId(c),
      role,
      email,
      tokenHash: (await hashToken(token)).current,
      createdBy: c.get('user').id,
      expiresAt: new Date(now() + INVITE_DAYS * 24 * 3600 * 1000),
    });
    return { invite, link: new URL(`/app/invite/${token}`, baseUrl).href };
  };

  // Every member sees who else is on the deck; only owners see the open links.
  api.get('/decks/:deck/members', (c) => {
    const role = requireRole(db, c, 'viewer');
    c.header('Cache-Control', 'no-store');
    return c.json({
      members: listMembers(db, deckId(c)),
      invites: role === 'owner' ? listDeckInvites(db, deckId(c), new Date(now())) : [],
    });
  });

  // Adding someone by email (M23) always sends an invitation they accept: the answer is the same
  // whether or not the address has an account here, and the deck reaches their list only once
  // they join. Without mail the owner gets the link to pass on.
  api.post('/decks/:deck/members', async (c) => {
    const { email: typed, role } = await body(c, MemberAddSchema);
    requireRole(db, c, 'owner');
    mayGive(c, role);
    if (mode === 'single-owner') {
      throw new HTTPException(400, { message: 'This Daymark has one owner' });
    }
    const email = typed.trim().toLowerCase();
    // The members list shows their addresses already, so this says nothing new.
    if (listMembers(db, deckId(c)).some((m) => m.email.toLowerCase() === email)) {
      throw new MemberError('already-member', 'They’re already a member of this deck.');
    }
    // Each is checked and counted in one go, so requests sent at once can't share the last one left.
    if (mailer && !(await inviteMails.take(email))) {
      return c.json(
        {
          error: 'That address got several invitations lately. Try again tomorrow, or send a link.',
          code: 'invite-mails',
        },
        429,
      );
    }
    const me = getUser(db, c.get('user').id);
    const limited = !!mailer && me?.role !== 'admin';
    const mailId = limited
      ? countInviteMail(db, c.get('user').id, INVITE_MAILS_A_DAY, new Date(now()))
      : null;
    if (limited && !mailId) {
      await inviteMails.release(email);
      return c.json(
        {
          error: `You’ve sent ${String(INVITE_MAILS_A_DAY)} invitations by email today, which is the most a day. Try again tomorrow, or make a link and send it yourself.`,
          code: 'inviter-mails',
        },
        429,
      );
    }
    const { invite, link } = await makeInvite(c, role, mailer ? email : null);
    if (!mailer) return c.json({ invite, link, mailed: false }, 201);
    const deck = getDeck(db, c.get('user').id, deckId(c));
    try {
      await mailer.send(
        deckInviteMail(email, {
          from: me?.name ?? 'Someone',
          deck: deck?.name ?? 'a deck',
          role: roleWords(role),
          link,
          host: baseUrl.host,
          days: INVITE_DAYS,
        }),
      );
    } catch {
      await inviteMails.release(email);
      withdrawDeckInvite(db, deckId(c), invite.id);
      if (mailId) uncountInviteMail(db, mailId);
      return c.json({ error: 'The mail couldn’t be sent. Try again later.' }, 502);
    }
    return c.json({ invite, link: null, mailed: true }, 201);
  });

  api.put('/decks/:deck/members/:user', async (c) => {
    const { role } = await body(c, MemberRoleSchema);
    requireRole(db, c, 'owner');
    mayGive(c, role);
    if (!setMemberRole(db, deckId(c), c.req.param('user'), role)) throw notFound();
    return c.body(null, 204);
  });

  // An owner removes someone; anyone may take themself off (leaving), except the deck's maker.
  api.delete('/decks/:deck/members/:user', (c) => {
    const leaving = c.req.param('user') === c.get('user').id;
    requireRole(db, c, leaving ? 'viewer' : 'owner');
    if (!removeMember(db, deckId(c), c.req.param('user'))) throw notFound();
    forgetLostSubscribers(db);
    return c.body(null, 204);
  });

  // A one-time link: like an admin's invitation (M21), it works once for seven days and lets
  // someone without an account make one for this deck, even while sign-up is closed.
  api.post('/decks/:deck/invites', async (c) => {
    const { role } = await body(c, DeckInviteCreateSchema);
    requireRole(db, c, 'owner');
    mayGive(c, role);
    if (mode === 'single-owner') {
      throw new HTTPException(400, { message: 'This Daymark has one owner' });
    }
    return c.json(await makeInvite(c, role, null), 201);
  });

  api.delete('/decks/:deck/invites/:id', (c) => {
    requireRole(db, c, 'owner');
    if (!withdrawDeckInvite(db, deckId(c), c.req.param('id'))) throw notFound();
    return c.body(null, 204);
  });

  // Someone signed in opens a deck's link and joins it.
  api.post('/join/:token', async (c) => {
    if (mode === 'single-owner') throw notFound();
    const me = c.get('user').id;
    const joined = await byToken(hashToken, c.req.param('token'), (hash) =>
      joinDeck(db, hash, me, new Date(now())),
    );
    const deck = joined ? getDeck(db, me, joined) : null;
    if (!deck) throw notFound();
    return c.json(deckForMember(deck, now()));
  });

  return api;
}
