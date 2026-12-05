// People (M21): the admins' users list, one-time invitations, disabling, roles, deleting and
// password links, and the parts of everyone's account Better Auth doesn't answer by itself.

import { createHash, randomBytes } from 'node:crypto';

import {
  addOrRaise,
  claimInvite,
  clearSecondStep,
  listPasskeys,
  recoveryCodesLeft,
  secondStepOf,
  uploadsInUse,
  createInvite,
  emailTaken,
  findDeckInvite,
  findOpenInvite,
  finishInvite,
  getUser,
  getUserSummary,
  handOverDecks,
  listOpenInvites,
  listUsers,
  releaseInvite,
  withdrawInvite,
  type Db,
  type User,
} from '@daymark/db';
import type { ObjectStore } from '@daymark/storage';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

import { attemptLimiter } from './access';
import { PASSWORD_LINK_HOURS, isLastAdmin, makePasswordLink, serially, type Auth } from './auth';
import type { Mode } from './config';
import { uploadFolder } from './media';

type Env = { Variables: { user: User } };

/** How long an invitation works. */
export const INVITE_DAYS = 7;

const Email = z.email({ error: 'Enter an email address' }).max(254);
const Password = z
  .string()
  .min(10, { error: 'At least 10 characters' })
  .max(256, { error: 'At most 256 characters' });
const Role = z.enum(['admin', 'user']);

const InviteCreateSchema = z
  .object({ email: Email.nullable().optional(), role: Role.default('user') })
  .strict();
const InviteAcceptSchema = z
  .object({ name: z.string().trim().min(1).max(80), email: Email, password: Password })
  .strict();
const RoleSchema = z.object({ role: Role }).strict();
const EmailChangeSchema = z.object({ email: Email, password: z.string().min(1).max(256) }).strict();

/** Only a hash of a one-time token is stored; the token itself exists only in its link. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const notFound = () => new HTTPException(404, { message: 'Not found' });

/** Distinct uploads in a list of stored files (`uploads/<owner>/<id>/<width>.webp`). */
export function countUploads(keys: readonly string[]): number {
  return new Set(keys.map((key) => key.split('/').slice(0, 3).join('/'))).size;
}

export type PeopleOptions = {
  db: Db;
  auth: Auth;
  baseUrl: URL;
  mode: Mode;
  store: ObjectStore | null;
  /** Reads and checks a JSON body. */
  body: <S extends z.ZodType>(c: Context, schema: S) => Promise<z.infer<S>>;
  /** Signs someone in by passing a request to Better Auth, as the sign-in screen would. */
  signIn: (c: Context, email: string, password: string) => Promise<Response>;
  /** Runs account creation one at a time with sign-up. */
  oneAtATime: <T>(task: () => Promise<T>) => Promise<T>;
};

/**
 * `/api/invites/:token`: open to visitors, since the token is the permission. Answers 404 for a
 * token that is unknown, used, withdrawn or too old, all alike. A deck's invitation (M23) also
 * names the deck and the role, and makes the new account a member of it.
 */
export function inviteApi({ db, mode, body, signIn, oneAtATime, auth }: PeopleOptions) {
  const api = new Hono();
  const open = (token: string) =>
    mode === 'single-owner' ? null : findOpenInvite(db, hashToken(token), new Date());

  api.get('/invites/:token', (c) => {
    const invite = open(c.req.param('token'));
    if (!invite) throw notFound();
    const deck = invite.deckId
      ? findDeckInvite(db, hashToken(c.req.param('token')), new Date())
      : null;
    if (invite.deckId && !deck) throw notFound();
    return c.json({
      email: invite.email,
      role: invite.role,
      expiresAt: invite.expiresAt,
      deck: deck && { name: deck.deckName, role: deck.role, invitedBy: deck.invitedBy },
    });
  });

  api.post('/invites/:token', async (c) => {
    const input = await body(c, InviteAcceptSchema);
    const token = c.req.param('token');
    return oneAtATime(async () => {
      if (!open(token)) throw notFound();
      if (emailTaken(db, input.email)) {
        return c.json({ error: 'An account already uses that email', code: 'email-taken' }, 409);
      }
      const invite = claimInvite(db, hashToken(token), new Date());
      if (!invite) throw notFound();
      let userId: string;
      try {
        const { user } = await auth.api.createUser({
          body: {
            email: input.email,
            password: input.password,
            name: input.name,
            role: invite.role,
          },
        });
        userId = user.id;
      } catch (error) {
        releaseInvite(db, invite.id);
        throw error;
      }
      finishInvite(db, invite.id, userId);
      if (invite.deckId) addOrRaise(db, invite.deckId, userId, invite.deckRole ?? 'viewer');
      return signIn(c, input.email, input.password);
    });
  });
  return api;
}

/** `/api/admin/*`: admins only. Everyone else gets 404, as if there were nothing here. */
export function adminApi({ db, auth, baseUrl, mode, store, body }: PeopleOptions) {
  const api = new Hono<Env>();
  api.use('*', async (c, next) => {
    if (c.get('user').role !== 'admin') throw notFound();
    await next();
  });

  /** The person an admin acts on, never the admin themself for actions that lock them out. */
  const target = (c: Context<Env>, { notSelf = false } = {}) => {
    const user = getUser(db, c.req.param('id') ?? '');
    if (!user) throw notFound();
    if (notSelf && user.id === c.get('user').id) {
      throw new HTTPException(400, { message: 'Ask another admin to do this to your account' });
    }
    return user;
  };
  const keepAnAdmin = (id: string) => {
    if (isLastAdmin(db, id)) {
      const res = Response.json(
        { error: 'Daymark needs at least one admin', code: 'last-admin' },
        { status: 409 },
      );
      throw new HTTPException(409, { res });
    }
  };
  const summary = (c: Context<Env>, id: string) => {
    const row = getUserSummary(db, id);
    if (!row) throw notFound();
    return c.json(row);
  };
  const headers = (c: Context) => c.req.raw.headers;
  // Changes that could remove an admin run one at a time, so two admins demoting or disabling
  // each other at once can't both pass the last-admin check.
  const oneAtATime = serially();

  api.get('/users', (c) =>
    c.json({ users: listUsers(db), invites: listOpenInvites(db, new Date()) }),
  );

  api.post('/invites', async (c) => {
    if (mode === 'single-owner') {
      throw new HTTPException(400, { message: 'This Daymark has one owner' });
    }
    const input = await body(c, InviteCreateSchema);
    const token = randomBytes(32).toString('base64url');
    const invite = createInvite(db, {
      tokenHash: hashToken(token),
      email: input.email?.trim().toLowerCase() || null,
      role: input.role,
      createdBy: c.get('user').id,
      expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 3600 * 1000),
    });
    const link = new URL(`/app/invite/${token}`, baseUrl).href;
    return c.json({ invite, link }, 201);
  });
  api.delete('/invites/:id', (c) => {
    if (!withdrawInvite(db, c.req.param('id'))) throw notFound();
    return c.body(null, 204);
  });

  // Disabling ends every session at once; their public decks then answer like missing ones.
  api.post('/users/:id/disable', async (c) => {
    const user = target(c, { notSelf: true });
    await oneAtATime(async () => {
      keepAnAdmin(user.id);
      await auth.api.banUser({ headers: headers(c), body: { userId: user.id } });
    });
    return summary(c, user.id);
  });
  api.post('/users/:id/enable', async (c) => {
    const user = target(c);
    await auth.api.unbanUser({ headers: headers(c), body: { userId: user.id } });
    return summary(c, user.id);
  });
  api.put('/users/:id/role', async (c) => {
    const { role } = await body(c, RoleSchema);
    const user = target(c);
    await oneAtATime(async () => {
      if (role !== 'admin') keepAnAdmin(user.id);
      await auth.api.setRole({ headers: headers(c), body: { userId: user.id, role } });
    });
    return summary(c, user.id);
  });

  // The way back in for someone who lost their password, phone or passkeys (M31): the link also
  // turns off their second step, which the admin's confirmation says. Not for the admin themself,
  // who turns theirs off in their account, with their password.
  api.post('/users/:id/password-link', async (c) => {
    const user = target(c);
    const link = await makePasswordLink(auth, baseUrl, user.id);
    const cleared = user.id === c.get('user').id ? null : clearSecondStep(db, user.id);
    const expiresAt = new Date(Date.now() + PASSWORD_LINK_HOURS * 3600 * 1000);
    return c.json({ link, expiresAt, cleared }, 201);
  });

  // What deleting someone takes with it, for the confirmation to name.
  // The files that go with an account: its uploads, but none a deck shared with others still shows.
  const uploadsOf = async (id: string) => {
    const kept = uploadsInUse(db, uploadFolder(id));
    const files = store ? await store.list(uploadFolder(id)) : [];
    return files.filter((key) => !kept.has(key.split('/').slice(0, 3).join('/')));
  };
  // Decks with another owner pass to them (M23), so only the rest go with the account.
  api.get('/users/:id/removal', async (c) => {
    const user = target(c);
    const decks = handOverDecks(db, user.id, { dryRun: true });
    return c.json({ decks, uploads: countUploads(await uploadsOf(user.id)) });
  });
  api.delete('/users/:id', async (c) => {
    const user = target(c, { notSelf: true });
    await oneAtATime(async () => {
      keepAnAdmin(user.id);
      handOverDecks(db, user.id);
      await auth.api.removeUser({ headers: headers(c), body: { userId: user.id } });
    });
    // Decks nobody else owned, their moments and invitations went with the account (foreign
    // keys); files after, except the pictures decks it shared with others still show.
    const files = await uploadsOf(user.id).catch(() => []);
    await store?.delete(files).catch((error: unknown) => {
      console.error(`Couldn’t delete the uploads of a deleted account: ${String(error)}`);
    });
    return c.body(null, 204);
  });

  return api;
}

/** `/api/account/*`: what everyone signed in may change about themselves beyond Better Auth's. */
export function accountApi({ db, auth, body }: PeopleOptions) {
  const api = new Hono<Env>();
  // Ten wrong passwords per account every quarter of an hour, as for deck passwords.
  const attempts = attemptLimiter();

  // A new email needs the current password: it is what signs in, and what a reset link goes to.
  api.put('/account/email', async (c) => {
    const { email, password } = await body(c, EmailChangeSchema);
    const me = c.get('user');
    if (attempts.blocked(me.id)) {
      return c.json({ error: 'Too many tries. Wait a quarter of an hour and try again.' }, 429);
    }
    attempts.fail(me.id);
    const ctx = await auth.$context;
    const account = (await ctx.internalAdapter.findAccounts(me.id)).find(
      (a) => a.providerId === 'credential',
    );
    const right =
      !!account?.password && (await ctx.password.verify({ hash: account.password, password }));
    if (!right) {
      return c.json({ error: 'That password isn’t right', code: 'wrong-password' }, 400);
    }
    attempts.clear(me.id);
    const next = email.trim().toLowerCase();
    const taken = () =>
      c.json({ error: 'An account already uses that email', code: 'email-taken' }, 409);
    if (next !== me.email && emailTaken(db, next)) return taken();
    try {
      await ctx.internalAdapter.updateUser(me.id, { email: next, emailVerified: false });
    } catch (error) {
      // Someone took it between the check and the change: the unique index refused it.
      if (emailTaken(db, next)) return taken();
      throw error;
    }
    return c.json({ ...me, email: next });
  });

  // How someone signs in besides their password (M31), for the account screen and for adding a
  // second step when this Daymark asks for one.
  api.get('/account/sign-in', (c) => {
    const me = c.get('user');
    return c.json({
      app: secondStepOf(db, me.id).app,
      recoveryCodesLeft: recoveryCodesLeft(db, me.id),
      passkeys: listPasskeys(db, me.id),
    });
  });

  return api;
}
