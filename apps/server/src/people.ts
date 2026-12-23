// People (M21): the admins' users list, one-time invitations, disabling, roles, deleting and
// password links, and the parts of everyone's account Better Auth doesn't answer by itself.

import { randomBytes } from 'node:crypto';

import { domainAllowed } from '@daymark/core';
import {
  forgetLostSubscribers,
  forgetUnconfirmed,
  addOrRaise,
  approveUser,
  claimInvite,
  hasPassword,
  joinStateOf,
  signInAccounts,
  unlinkProvider,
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
  guestPhotoKeys,
  getSettings,
} from '@daymark/db';
import type { ObjectStore } from '@daymark/storage';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

import type { AttemptLimiters } from './access';
import {
  EMAIL_CHANGED_PAGE,
  JOIN_ERRORS,
  PASSWORD_LINK_HOURS,
  SIGN_IN_PAGE,
  isLastAdmin,
  makePasswordLink,
  signUpState,
  type Auth,
} from './auth';
import type { Mode } from './config';
import type { Mailer } from './mail';
import { removeFiles, uploadFolder } from './media';
import type { TokenHasher } from './secrets';

type Env = { Variables: { user: User } };

/**
 * How many people a day may ask for a confirmation mail through one person's deck links. An admin's
 * have no limit: they pick whom to let in.
 */
export const LINK_MAILS_A_DAY = 30;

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
const AccountDeleteSchema = z.object({ password: z.string().max(256).optional() }).strict();
/** How new a sign-in must be to delete an account that has no password to ask for. */
const FRESH_MINUTES = 15;
const EmailChangeSchema = z.object({ email: Email, password: z.string().min(1).max(256) }).strict();

/**
 * Finds what a one-time link's token opens. Only a hash of it is stored, peppered since M42; a
 * link stored before then (a plain SHA-256) or under an older secret is found too, until it runs
 * out.
 */
export async function byToken<T>(
  hashToken: TokenHasher,
  token: string,
  find: (hash: string) => T | null,
): Promise<T | null> {
  const hash = await hashToken(token);
  for (const candidate of [hash.current, ...hash.earlier]) {
    const found = find(candidate);
    if (found !== null) return found;
  }
  return null;
}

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
  /**
   * Runs changes that could remove an admin one at a time, so two admins demoting, disabling or
   * deleting each other or themselves at once can't both pass the last-admin check.
   */
  adminsOneAtATime: <T>(task: () => Promise<T>) => Promise<T>;
  /** Confirms new addresses (M35); without it they stay unconfirmed. */
  mailer: Mailer | null;
  /** Hashes one-time links' tokens (M42). */
  hashToken: TokenHasher;
  /** Limits on tries and mails, counted in the database (M51). */
  limits: AttemptLimiters;
};

/**
 * Mails a link that confirms someone's address (M35). It never blocks them: it only lets password
 * links reach the address. A failure is logged inside Better Auth, never answered.
 */
async function confirmAddress(auth: Auth, mailer: Mailer | null, email: string): Promise<void> {
  if (!mailer) return;
  await auth.api
    .sendVerificationEmail({ body: { email, callbackURL: `${SIGN_IN_PAGE}?confirmed=1` } })
    .catch(() => undefined);
}

/**
 * `/api/invites/:token`: open to visitors, since the token is the permission. Answers 404 for a
 * token that is unknown, used, withdrawn or too old, all alike. A deck's invitation (M23) also
 * names the deck and the role, and makes the new account a member of it. Anyone with a deck can
 * make such a link, so unlike an admin's invitation it vouches for nobody: with mail set up the
 * account works and joins the deck only once its address is confirmed, and unless an admin made the link it keeps to the
 * instance's email domains and approval.
 */
export function inviteApi({
  db,
  mode,
  body,
  signIn,
  oneAtATime,
  auth,
  mailer,
  hashToken,
  limits,
}: PeopleOptions) {
  const api = new Hono();
  const deckOf = (token: string) =>
    byToken(hashToken, token, (hash) => findDeckInvite(db, hash, new Date()));
  // Links are free to make, so an address gets only so many confirmation mails from them, and one
  // person's links send only so many, however many addresses they are opened with.
  const confirmMails = limits('join-mail', 3, 3600_000);
  const makerMails = limits('join-mail-from', LINK_MAILS_A_DAY, 24 * 3600_000);
  const open = (token: string) =>
    mode === 'single-owner'
      ? null
      : byToken(hashToken, token, (hash) => findOpenInvite(db, hash, new Date()));

  api.get('/invites/:token', async (c) => {
    const invite = await open(c.req.param('token'));
    if (!invite) throw notFound();
    const deck = invite.deckId ? await deckOf(c.req.param('token')) : null;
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
      const found = await open(token);
      if (!found) throw notFound();
      // An invitation that named an address went to it (M35): the account uses that address,
      // which counts as confirmed. An admin's that named none is confirmed by mail, without
      // waiting; a deck's waits for it.
      const email = input.email.trim().toLowerCase();
      if (found.email && found.email !== email) {
        return c.json(
          { error: 'Use the email this invitation was sent to', code: 'invite-email' },
          400,
        );
      }
      const deck = found.deckId ? await deckOf(token) : null;
      if (found.deckId && !deck) throw notFound();
      const vouched = !deck || deck.byAdmin;
      if (!vouched && !domainAllowed(email, getSettings(db).signUpDomains)) {
        return c.json(
          {
            error: 'This Daymark takes new people only from some email domains.',
            code: JOIN_ERRORS.domain,
          },
          403,
        );
      }
      // A deck's invitation mailed to the address (M23, adding by email) proved it already.
      const mustConfirmEmail = !!deck && !!mailer && !found.email;
      const awaitingApproval = !vouched && signUpState(db, mode, !!mailer) === 'approval';
      if (mustConfirmEmail && (await confirmMails.blocked(email))) {
        return c.json({ error: 'Too many tries. Wait an hour and try again.' }, 429);
      }
      const maker = mustConfirmEmail && !deck.byAdmin ? (deck.makerId ?? deck.deckId) : null;
      if (maker && (await makerMails.blocked(maker))) {
        return c.json(
          {
            error:
              'Many people joined through this person’s links today. Try again tomorrow, or ask them to add you by email.',
            code: 'link-mails',
          },
          429,
        );
      }
      // An address someone took and never confirmed is free again, as when signing up (M35): its
      // owner proves it now, by the mail to come or by the invitation that came by mail.
      if (mustConfirmEmail || found.email) forgetUnconfirmed(db, email);
      if (emailTaken(db, email)) {
        return c.json({ error: 'An account already uses that email', code: 'email-taken' }, 409);
      }
      const invite = await byToken(hashToken, token, (hash) => claimInvite(db, hash, new Date()));
      if (!invite) throw notFound();
      let userId: string;
      try {
        const { user } = await auth.api.createUser({
          body: {
            email,
            password: input.password,
            name: input.name,
            role: invite.role,
            data: { emailVerified: !!invite.email, mustConfirmEmail, awaitingApproval },
          },
        });
        userId = user.id;
      } catch (error) {
        releaseInvite(db, invite.id);
        throw error;
      }
      finishInvite(db, invite.id, userId);
      // Once confirmed it joins the deck (`emailConfirmed`), not before: until then it is nobody's.
      if (invite.deckId && !mustConfirmEmail)
        addOrRaise(db, invite.deckId, userId, invite.deckRole ?? 'viewer');
      if (mustConfirmEmail) await confirmMails.take(email);
      if (maker) await makerMails.take(maker);
      if (!invite.email) await confirmAddress(auth, mailer, email);
      if (mustConfirmEmail) return c.json({ confirm: email, approval: awaitingApproval }, 202);
      // The account is made, and signing in to it is refused until an admin lets them in.
      if (awaitingApproval) return c.json({ approval: true }, 202);
      return signIn(c, email, input.password);
    });
  });
  return api;
}

/** Refuses, with a 409, what would leave the instance without an admin. */
function keepAnAdmin(db: Db, id: string): void {
  if (!isLastAdmin(db, id)) return;
  const res = Response.json(
    { error: 'Daymark needs at least one admin', code: 'last-admin' },
    { status: 409 },
  );
  throw new HTTPException(409, { res });
}

type Kept = Pick<PeopleOptions, 'db' | 'store'>;

/** The files that go with an account: its uploads, but none a deck shared with others still shows. */
async function uploadsOf({ db, store }: Kept, id: string): Promise<string[]> {
  const kept = uploadsInUse(db, uploadFolder(id), { leaving: id });
  const files = store ? await store.list(uploadFolder(id)) : [];
  return files.filter((key) => !kept.has(key.split('/').slice(0, 3).join('/')));
}

/**
 * Deletes an account for good. Decks with another owner pass to them (M23); the rest, their
 * moments and invitations go with the account (foreign keys). `run` wraps the change itself.
 */
async function removeAccount(
  { db, auth, store }: Kept & Pick<PeopleOptions, 'auth'>,
  id: string,
  run: (remove: () => Promise<void>) => Promise<void>,
): Promise<void> {
  // Photos they added to others' decks (M33) and that wait there go too; approved ones stay.
  const guestFiles = guestPhotoKeys(db, { userId: id });
  const { internalAdapter } = await auth.$context;
  await run(async () => {
    handOverDecks(db, id);
    await internalAdapter.deleteUserSessions(id);
    await internalAdapter.deleteUser(id);
  });
  // Files after, except the pictures decks it shared with others still show.
  const files = await uploadsOf({ db, store }, id).catch(() => []);
  await store?.delete(files).catch((error: unknown) => {
    console.error(
      `Couldn’t delete the uploads of a deleted account: ${error instanceof Error ? error.message : 'error'}`,
    );
  });
  await removeFiles(db, store, guestFiles);
}

/** `/api/admin/*`: admins only. Everyone else gets 404, as if there were nothing here. */
export function adminApi({
  db,
  auth,
  baseUrl,
  mode,
  store,
  body,
  hashToken,
  adminsOneAtATime,
}: PeopleOptions) {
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
  const summary = (c: Context<Env>, id: string) => {
    const row = getUserSummary(db, id);
    if (!row) throw notFound();
    return c.json(row);
  };
  const headers = (c: Context) => c.req.raw.headers;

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
      tokenHash: (await hashToken(token)).current,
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
    await adminsOneAtATime(async () => {
      keepAnAdmin(db, user.id);
      await auth.api.banUser({ headers: headers(c), body: { userId: user.id } });
    });
    forgetLostSubscribers(db);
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
    await adminsOneAtATime(async () => {
      if (role !== 'admin') keepAnAdmin(db, user.id);
      await auth.api.setRole({ headers: headers(c), body: { userId: user.id, role } });
    });
    return summary(c, user.id);
  });

  // Someone who signed up while registration asked for approval (M35) gets in once an admin
  // approves them; turning them away is deleting the account.
  api.post('/users/:id/approve', (c) => {
    const user = target(c);
    if (!approveUser(db, user.id)) {
      throw new HTTPException(409, { message: 'This person isn’t waiting for approval' });
    }
    return summary(c, user.id);
  });

  // The way back in for someone who lost their password, phone or passkeys (M31): the link also
  // turns off their second step, which the admin's confirmation says. Not for the admin themself,
  // who turns theirs off in their account, with their password.
  api.post('/users/:id/password-link', async (c) => {
    const user = target(c);
    // An account made through a provider or a sign-in link has no password, and gets none (M35).
    if (!hasPassword(db, user.id)) {
      const res = Response.json(
        { error: 'This account signs in without a password', code: 'no-password' },
        { status: 409 },
      );
      throw new HTTPException(409, { res });
    }
    const link = await makePasswordLink(auth, baseUrl, user.id);
    const cleared = user.id === c.get('user').id ? null : clearSecondStep(db, user.id);
    const expiresAt = new Date(Date.now() + PASSWORD_LINK_HOURS * 3600 * 1000);
    return c.json({ link, expiresAt, cleared }, 201);
  });

  // What deleting someone takes with it, for the confirmation to name.
  // Decks with another owner pass to them (M23), so only the rest go with the account.
  api.get('/users/:id/removal', async (c) => {
    const user = target(c);
    const decks = handOverDecks(db, user.id, { dryRun: true });
    return c.json({ decks, uploads: countUploads(await uploadsOf({ db, store }, user.id)) });
  });
  api.delete('/users/:id', async (c) => {
    const user = target(c, { notSelf: true });
    await removeAccount({ db, auth, store }, user.id, (remove) =>
      adminsOneAtATime(async () => {
        keepAnAdmin(db, user.id);
        await remove();
      }),
    );
    return c.body(null, 204);
  });

  return api;
}

/** `/api/account/*`: what everyone signed in may change about themselves beyond Better Auth's. */
export function accountApi({
  db,
  auth,
  body,
  mailer,
  store,
  adminsOneAtATime,
  limits,
}: PeopleOptions) {
  const api = new Hono<Env>();
  // Ten wrong passwords per account every quarter of an hour, as for deck passwords.
  const attempts = limits('account-password');
  // Each right-password change mails a link to the address typed: three an hour at most (M46).
  const changeMails = limits('change-mail', 3, 3600_000);
  // Asking for another confirmation link mails the account's address: as few an hour.
  const confirmMails = limits('confirm-mail', 3, 3600_000);

  /** Refuses anything but the account's own password, with a limit on wrong ones. */
  const checkPassword = async (id: string, password: string): Promise<void> => {
    const refuse = (status: 400 | 429, answer: { error: string; code?: string }) => {
      throw new HTTPException(status, { res: Response.json(answer, { status }) });
    };
    if (!(await attempts.take(id))) {
      refuse(429, { error: 'Too many tries. Wait a quarter of an hour and try again.' });
    }
    const ctx = await auth.$context;
    const account = (await ctx.internalAdapter.findAccounts(id)).find(
      (a) => a.providerId === 'credential',
    );
    const right =
      !!account?.password && (await ctx.password.verify({ hash: account.password, password }));
    if (!right) refuse(400, { error: 'That password isn’t right', code: 'wrong-password' });
    await attempts.clear(id);
  };

  // Deleting one's own account (M51): what goes with it, then the deletion itself, which asks for
  // the password, or without one for a sign-in from just now.
  api.get('/account/removal', async (c) => {
    const { id } = c.get('user');
    return c.json({
      decks: handOverDecks(db, id, { dryRun: true }),
      uploads: countUploads(await uploadsOf({ db, store }, id)),
      lastAdmin: isLastAdmin(db, id),
    });
  });
  api.post('/account/delete', async (c) => {
    const { password } = await body(c, AccountDeleteSchema);
    const { id } = c.get('user');
    keepAnAdmin(db, id);
    if (hasPassword(db, id)) {
      await checkPassword(id, password ?? '');
    } else {
      const session = await auth.api.getSession({ headers: c.req.raw.headers });
      const age = Date.now() - new Date(session?.session.createdAt ?? 0).getTime();
      if (age > FRESH_MINUTES * 60_000) {
        return c.json(
          {
            error: 'For your safety, sign out and in again, then delete your account.',
            code: 'not-fresh',
          },
          403,
        );
      }
    }
    await removeAccount({ db, auth, store }, id, (remove) =>
      adminsOneAtATime(async () => {
        keepAnAdmin(db, id);
        await remove();
      }),
    );
    forgetLostSubscribers(db);
    return c.body(null, 204);
  });

  // A new email needs the current password: it is what signs in, and what a reset link goes to.
  api.put('/account/email', async (c) => {
    const { email, password } = await body(c, EmailChangeSchema);
    const me = c.get('user');
    // Someone without a password signs in with their provider or a link to this address, so it
    // stays as it is (M35).
    if (!hasPassword(db, me.id)) {
      return c.json(
        { error: 'This account signs in without a password', code: 'no-password' },
        409,
      );
    }
    await checkPassword(me.id, password);
    const ctx = await auth.$context;
    const next = email.trim().toLowerCase();
    const taken = () =>
      c.json({ error: 'An account already uses that email', code: 'email-taken' }, 409);
    // Admins pick whom to let in, so the instance's email domains bind everyone else (M46).
    if (next !== me.email && me.role !== 'admin') {
      if (!domainAllowed(next, getSettings(db).signUpDomains)) {
        return c.json(
          { error: 'This Daymark takes email addresses only from some domains', code: 'domain' },
          400,
        );
      }
    }
    // Counted before looking, so nobody can go through addresses to see which have an account.
    if (mailer && next !== me.email) {
      if (!(await changeMails.take(me.id))) {
        return c.json({ error: 'Too many changes. Wait an hour and try again.' }, 429);
      }
    }
    if (next !== me.email && emailTaken(db, next)) return taken();
    // With mail, the address changes only once a link sent to it is opened (M46).
    if (mailer && next !== me.email) {
      await auth.api.changeEmail({
        headers: c.req.raw.headers,
        body: { newEmail: next, callbackURL: EMAIL_CHANGED_PAGE },
      });
      return c.json({ ...me, pendingEmail: next }, 202);
    }
    try {
      await ctx.internalAdapter.updateUser(me.id, { email: next, emailVerified: false });
    } catch (error) {
      // Someone took it between the check and the change: the unique index refused it.
      if (emailTaken(db, next)) return taken();
      throw error;
    }
    // Password links stop until the new address is confirmed (M35).
    if (next !== me.email) await confirmAddress(auth, mailer, next);
    return c.json({ ...me, email: next });
  });

  // Unlinking a provider (M35): never the password, never the last way in.
  api.delete('/account/providers/:id', (c) => {
    const result = unlinkProvider(db, c.get('user').id, c.req.param('id'));
    if (result === 'not-found') throw notFound();
    if (result === 'last-way-in') {
      return c.json({ error: 'This is the only way into your account', code: 'last-way-in' }, 409);
    }
    return c.body(null, 204);
  });

  // Another link to confirm one's own address (M35), from the account screen.
  api.post('/account/confirm-email', async (c) => {
    const me = c.get('user');
    if (!mailer) throw notFound();
    if (joinStateOf(db, me.id)?.emailConfirmed) return c.body(null, 204);
    if (!(await confirmMails.take(me.id))) {
      return c.json({ error: 'Too many links. Wait an hour and try again.' }, 429);
    }
    await confirmAddress(auth, mailer, me.email);
    return c.body(null, 204);
  });

  // How someone signs in besides their password (M31), for the account screen and for adding a
  // second step when this Daymark asks for one.
  api.get('/account/sign-in', (c) => {
    const me = c.get('user');
    const ways = signInAccounts(db, me.id);
    return c.json({
      // Whether the account has a password, and the providers it signs in with (M35).
      password: ways.password,
      providers: ways.providers,
      emailConfirmed: joinStateOf(db, me.id)?.emailConfirmed ?? false,
      app: secondStepOf(db, me.id).app,
      recoveryCodesLeft: recoveryCodesLeft(db, me.id),
      passkeys: listPasskeys(db, me.id),
    });
  });

  return api;
}
