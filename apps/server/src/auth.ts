// Sign-in with Better Auth: passwords, providers, sign-in links, second steps and invitations.
import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  domainAllowed,
  makeRecoveryCodes,
  normalizeRecoveryCode,
  secondStepRequired,
} from '@daymark/core';
import {
  authSchema,
  countAdmins,
  countUsers,
  emailConfirmed,
  emailTaken,
  endAppSignIns,
  findUserIdByEmail,
  getUser,
  getSettings,
  hasPassword,
  joinStateOf,
  markSecondStep,
  markSignedIn,
  secondStepOf,
  upgradeAccountPassword,
  type Db,
  type User,
} from '@daymark/db';
import { passkey } from '@better-auth/passkey';
import { APIError, betterAuth, type BetterAuthPlugin } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { deleteSessionCookie } from 'better-auth/cookies';
import { generateRandomString, verifyPassword as verifyLegacyPassword } from 'better-auth/crypto';
import { admin } from 'better-auth/plugins/admin';
import { magicLink } from 'better-auth/plugins/magic-link';
import { twoFactor } from 'better-auth/plugins/two-factor';

import { attemptLimiters, hashPassword, upgradedHash, verifyPassword } from './access';
import { PROVIDERS, type Mode, type ProviderKeys } from './config';
import {
  accountExistsMail,
  changeEmailMail,
  confirmEmailMail,
  magicLinkMail,
  passwordResetMail,
  type Mailer,
} from './mail';
import { logError } from './log';
import { tokenHasher } from './secrets';

export type AuthOptions = {
  db: Db;
  baseUrl: URL;
  secret: string;
  mode: Mode;
  /** Off in tests, which sign in many times from one address. */
  rateLimit?: boolean;
  /** Sends password links people ask for themselves; without it only admins make them. */
  mailer?: Mailer | null;
  /** Google, Facebook and GitHub keys (M35); a provider without them is off. */
  providers?: ProviderKeys;
};

/** How long a link that confirms an email works (M35). */
export const CONFIRM_LINK_HOURS = 24;
/** How long a sign-in link works (M35). */
export const MAGIC_LINK_MINUTES = 15;

/** Where a confirmed email, a sign-in link and a provider send people back to (M35). */
export const SIGN_IN_PAGE = '/app/sign-in';
/** The sign-in page's own state for “enter the code from your app”, after a provider or a link. */
export const CODE_STEP = `${SIGN_IN_PAGE}?step=code`;

/** Why an account can't sign in yet, as Better Auth's errors carry it to the sign-in screen. */
export const JOIN_ERRORS = {
  closed: 'REGISTRATION_CLOSED',
  domain: 'DOMAIN_NOT_ALLOWED',
  confirm: 'EMAIL_NOT_CONFIRMED',
  approval: 'AWAITING_APPROVAL',
} as const;

/** Where the link sent to a new address leads (M46); `error` is added when it didn't apply. */
export const EMAIL_CHANGED_PAGE = '/app/account?email=changed';

/** The paths Better Auth makes accounts on for people who join on their own (M35). */
const ADMIN_CREATE = '/admin/create-user';

/** How long a session lasts unused (M46); see docs/brief.md. */
export const SESSION_IDLE_SECONDS = 3 * 24 * 3600;

/** How long a password link works, whether an admin made it or it came by mail. */
export const PASSWORD_LINK_HOURS = 24;

/** Where a password link opens: the management app's page for choosing a new password. */
export const passwordLink = (baseUrl: URL, token: string) =>
  new URL(`/app/reset-password?token=${encodeURIComponent(token)}`, baseUrl).href;

const RECOVERY_PREFIX = 'h1:';

/**
 * Recovery codes are kept as HMAC-SHA-256 hashes keyed from the server's secret (M31), so neither
 * the database alone nor a backup holds a usable code. Web Crypto, so Node and Workers agree.
 */
export function recoveryCodeHasher(secret: string) {
  const key = (async () => {
    const material = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      'HKDF',
      false,
      ['deriveKey'],
    );
    return crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: new Uint8Array(),
        info: new TextEncoder().encode('daymark recovery codes'),
      },
      material,
      { name: 'HMAC', hash: 'SHA-256', length: 256 },
      false,
      ['sign'],
    );
  })();
  /** A code as typed, as stored: `null` when it can't be one of ours. */
  return async (code: string): Promise<string | null> => {
    const normal = normalizeRecoveryCode(code);
    if (normal === null) return null;
    const mac = await crypto.subtle.sign('HMAC', await key, new TextEncoder().encode(normal));
    return RECOVERY_PREFIX + btoa(String.fromCharCode(...new Uint8Array(mac)));
  };
}

/**
 * Daymark's part of two-step sign-in (M31): recovery codes are compared as hashes, and adding a
 * passkey counts the session it was added in as more than a password.
 */
function secondStepPlugin(db: Db, hash: (code: string) => Promise<string | null>, baseUrl: URL) {
  return {
    id: 'daymark-second-step',
    hooks: {
      before: [
        {
          // Linking a provider (M35) needs a confirmed address here as well as there, so nobody
          // joins their provider to an address they never proved was theirs.
          matcher: (ctx) => ctx.path === '/link-social',
          handler: createAuthMiddleware(async (ctx) => {
            const found = await getSessionFromCtx(ctx);
            if (found && !found.user.emailVerified) {
              throw new APIError('FORBIDDEN', {
                message: 'Confirm your email first.',
                code: JOIN_ERRORS.confirm,
              });
            }
          }),
        },
        {
          // A session that owes a second step may add one, unless the account already has a
          // passkey: then the password alone must not enrol a new factor; sign in with the passkey.
          matcher: (ctx) =>
            ctx.path === '/passkey/generate-register-options' || ctx.path === '/two-factor/enable',
          handler: createAuthMiddleware(async (ctx) => {
            const found = await getSessionFromCtx<{ twoFactorEnabled?: boolean; role?: string }>(
              ctx,
            );
            if (!found) return;
            const { user, session } = found as typeof found & {
              session: { secondStep?: boolean };
            };
            const owing =
              secondStepRequired(
                getSettings(db).secondStep,
                user.role === 'admin' ? 'admin' : 'user',
              ) &&
              !user.twoFactorEnabled &&
              !session.secondStep;
            if (owing && secondStepOf(db, user.id).passkeys > 0) {
              throw new APIError('FORBIDDEN', {
                message: 'Sign in with your passkey first.',
                code: 'PASSKEY_FIRST',
              });
            }
          }),
        },
        {
          matcher: (ctx) => ctx.path === '/two-factor/verify-backup-code',
          handler: createAuthMiddleware(async (ctx) => {
            const body = (ctx.body ?? {}) as { code?: unknown };
            const code = typeof body.code === 'string' ? await hash(body.code) : null;
            // Something that can't be a code still goes through, to fail and count as a try.
            return { context: { body: { ...body, code: code ?? '-' } } };
          }),
        },
      ],
      after: [
        {
          // Better Auth asks for the code from an authenticator app only after a password. A
          // provider or a sign-in link (M35) must not skip it: end the session it just made and
          // set the same challenge the password sign-in does, then show the code step.
          // `/sign-in/social` makes a session itself only from an ID token, which is switched off;
          // should one ever be made there, it is taken back and refused.
          matcher: (ctx) =>
            ctx.path === '/callback/:id' ||
            ctx.path === '/magic-link/verify' ||
            ctx.path === '/sign-in/social',
          handler: createAuthMiddleware(async (ctx) => {
            const made = ctx.context.newSession;
            if (!made?.user.twoFactorEnabled) return;
            deleteSessionCookie(ctx, true);
            await ctx.context.internalAdapter.deleteSession(made.session.token);
            ctx.context.setNewSession(null);
            if (ctx.path === '/sign-in/social') {
              throw new APIError('FORBIDDEN', {
                message: 'Sign in through the provider’s page.',
                code: 'REDIRECT_ONLY',
              });
            }
            const maxAge = 600;
            const cookie = ctx.context.createAuthCookie('two_factor', { maxAge });
            const identifier = `2fa-${generateRandomString(20)}`;
            const expiresAt = new Date(Date.now() + maxAge * 1000);
            await ctx.context.internalAdapter.createVerificationValue({
              value: made.user.id,
              identifier,
              expiresAt,
            });
            await ctx.context.internalAdapter.createVerificationValue({
              value: '0',
              identifier: `2fa-attempts-${identifier}`,
              expiresAt,
            });
            await ctx.setSignedCookie(
              cookie.name,
              identifier,
              ctx.context.secret,
              cookie.attributes,
            );
            throw ctx.redirect(new URL(CODE_STEP, baseUrl).href);
          }),
        },
        {
          // A password on a device that was trusted at the code step gets in without a new code.
          // Where the code is still owed, Better Auth took the session back before this.
          matcher: (ctx) => ctx.path === '/sign-in/email',
          handler: createAuthMiddleware((ctx) => {
            const made = ctx.context.newSession;
            if (made?.user.twoFactorEnabled) markSignedIn(db, made.user.id, new Date());
            return Promise.resolve();
          }),
        },
        {
          matcher: (ctx) => ctx.path === '/passkey/verify-registration',
          handler: createAuthMiddleware(async (ctx) => {
            const session = ctx.context.session?.session;
            if (session && !(ctx.context.returned instanceof Error)) markSecondStep(db, session.id);
            return Promise.resolve();
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}

/**
 * The Android app's sign-ins (M49) end with a person's other sessions: when they sign out
 * everywhere else, or change their password and ask for that.
 */
function appSignInsPlugin(db: Db) {
  return {
    id: 'daymark-app',
    hooks: {
      after: [
        {
          matcher: (ctx) =>
            ctx.path === '/revoke-other-sessions' ||
            ctx.path === '/revoke-sessions' ||
            ctx.path === '/change-password',
          handler: createAuthMiddleware((ctx) => {
            const body = (ctx.body ?? {}) as { revokeOtherSessions?: unknown };
            const userId = ctx.context.session?.user.id;
            const asked = ctx.path !== '/change-password' || body.revokeOtherSessions === true;
            if (userId && asked && !(ctx.context.returned instanceof Error)) {
              endAppSignIns(db, userId);
            }
            return Promise.resolve();
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}

/** The provider settings Better Auth takes, for the providers whose keys are set. */
function socialProviders(keys: ProviderKeys) {
  const on = (provider: (typeof PROVIDERS)[number]) => keys[provider];
  const google = on('google');
  const facebook = on('facebook');
  const github = on('github');
  // Only the redirect flow: a provider's ID token posted straight to `/sign-in/social` or
  // `/link-social` would make a session without the callback, where the second step is asked for.
  const only = { disableIdTokenSignIn: true } as const;
  return {
    ...(google ? { google: { ...google, ...only, prompt: 'select_account' as const } } : {}),
    ...(facebook ? { facebook: { ...facebook, ...only } } : {}),
    ...(github ? { github: { ...github, ...only } } : {}),
  };
}

/** Daymark keeps no provider tokens (M35): it only signs people in, it never calls the providers. */
const withoutTokens = <T extends Record<string, unknown>>(account: T): T => {
  const copy: Record<string, unknown> = { ...account };
  for (const key of ['accessToken', 'refreshToken', 'idToken'] as const) {
    if (key in copy) copy[key] = null;
  }
  return copy as T;
};

/**
 * Better Auth under `/api/auth`: email and password, the admin plugin, the second step (M31), and
 * the optional providers, sign-in links and confirmed sign-up (M35).
 */
export function createAuth({
  db,
  baseUrl,
  secret,
  mode,
  rateLimit = true,
  mailer = null,
  providers = {},
}: AuthOptions) {
  const hashRecoveryCode = recoveryCodeHasher(secret);
  // Not waited for: an answer that took as long as a mail does would tell that the address has an
  // account. A failure is logged without the message, which holds a link; the answer never says.
  const send = (mail: Parameters<Mailer['send']>[0]): void => {
    mailer?.send(mail).catch((error: unknown) => {
      console.error(`Mail failed: ${error instanceof Error ? error.name : 'error'}`);
    });
  };
  // An address gets a few of these a day, however often someone signs up with it.
  const existsMails = attemptLimiters(db, tokenHasher(secret))('exists-mail', 3, 24 * 3600_000);
  return betterAuth({
    appName: 'Daymark',
    baseURL: baseUrl.origin,
    basePath: '/api/auth',
    secret,
    trustedOrigins: [baseUrl.origin],
    database: drizzleAdapter(db, { provider: 'sqlite', schema: authSchema }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 256,
      // Hashed as deck passwords are, at OWASP's scrypt cost (M46). A hash Better Auth made
      // (N=2^14, r=16) still checks, and is hashed again at today's cost once it does.
      password: {
        hash: (password) => hashPassword(password),
        verify: async ({ hash, password }) => {
          const legacy = !hash.startsWith('scrypt$');
          const right = legacy
            ? await verifyLegacyPassword({ hash, password })
            : await verifyPassword(password, hash);
          // A failed upgrade never fails the sign-in: the next one tries again.
          if (right) {
            try {
              const upgraded = legacy
                ? await hashPassword(password)
                : await upgradedHash(password, hash);
              if (upgraded) upgradeAccountPassword(db, hash, upgraded);
            } catch (error) {
              logError('Couldn’t upgrade an account password', error);
            }
          }
          return right;
        },
      },
      resetPasswordTokenExpiresIn: PASSWORD_LINK_HOURS * 3600,
      revokeSessionsOnPasswordReset: true,
      // The Android app (M49) is signed out with them.
      onPasswordReset: ({ user }) => {
        endAppSignIns(db, user.id);
        return Promise.resolve();
      },
      // Signing up never signs in (M35): the address is confirmed first. The very first account
      // is signed in by the server's own sign-up route.
      autoSignIn: false,
      onExistingUserSignUp: async ({ user }) => {
        if (!mailer || getUser(db, user.id)?.disabled) return;
        if (!(await existsMails.take(user.email))) return;
        send(accountExistsMail(user.email, new URL(SIGN_IN_PAGE, baseUrl).href, baseUrl.host));
      },
      sendResetPassword: async ({ user, token }) => {
        // Only to an address someone confirmed, and never to an account made without a password
        // (M35), which signs in the way it was made.
        if (!mailer || !user.emailVerified || !hasPassword(db, user.id)) return;
        send(passwordResetMail(user.email, user.name, passwordLink(baseUrl, token), baseUrl.host));
      },
    },
    ...(mailer
      ? {
          emailVerification: {
            sendOnSignUp: true,
            // Opening the link confirms the address and nothing more: a leaked link signs nobody in.
            autoSignInAfterVerification: false,
            expiresIn: CONFIRM_LINK_HOURS * 3600,
            sendVerificationEmail: async ({
              user,
              url,
            }: {
              user: { id: string; email: string; name: string };
              url: string;
            }) => {
              // The same hook carries the link for a new address (M46): the account's stored one
              // still differs from where the mail goes.
              const stored = getUser(db, user.id)?.email;
              send(
                stored && stored !== user.email
                  ? changeEmailMail(user.email, user.name, url, baseUrl.host)
                  : confirmEmailMail(user.email, user.name, url, baseUrl.host),
              );
            },
          },
        }
      : {}),
    socialProviders: socialProviders(providers),
    account: {
      accountLinking: {
        enabled: true,
        // A provider joins an existing account only when both sides confirmed the same address.
        requireLocalEmailVerified: true,
        allowDifferentEmails: false,
        allowUnlinkingAll: false,
        trustedProviders: [],
      },
    },
    user: {
      // A new address takes effect only once a link sent to it is opened (M46). The change goes
      // through `/api/account/email`, which asks for the password; Better Auth's own route,
      // which wouldn't, is closed below.
      changeEmail: { enabled: !!mailer },
      additionalFields: {
        mustConfirmEmail: { type: 'boolean', required: false, defaultValue: false, input: false },
        awaitingApproval: { type: 'boolean', required: false, defaultValue: false, input: false },
      },
    },
    disabledPaths: ['/change-email'],
    // Password links and other one-time tokens are kept as hashes, never as they are sent.
    verification: { storeIdentifier: 'hashed' },
    session: {
      // Better Auth keeps session tokens as they are, so a copy of the database holds live ones
      // (M42): a session left alone ends after three days; one in use moves on twice a day.
      expiresIn: SESSION_IDLE_SECONDS,
      updateAge: 12 * 3600,
      additionalFields: {
        secondStep: { type: 'boolean', required: false, defaultValue: false, input: false },
      },
    },
    plugins: [
      admin({
        defaultRole: 'user',
        adminRoles: ['admin'],
        bannedUserMessage: 'This account is disabled. Ask an admin of this Daymark.',
      }),
      // A code from an authenticator app after the password (M31). Better Auth encrypts the app's
      // secret itself; the recovery codes are stored as our hashes, never as they are shown.
      twoFactor({
        issuer: `Daymark (${baseUrl.hostname})`,
        // An account made with a provider or a link has no password to confirm with (M35); one
        // that has a password still has to give it.
        allowPasswordless: true,
        backupCodeOptions: {
          customBackupCodesGenerate: () =>
            makeRecoveryCodes((bytes) => crypto.getRandomValues(bytes)),
          storeBackupCodes: {
            encrypt: async (json: string) => {
              const codes = JSON.parse(json) as string[];
              const hashed = await Promise.all(
                codes.map((code) =>
                  code.startsWith(RECOVERY_PREFIX) ? code : hashRecoveryCode(code),
                ),
              );
              return JSON.stringify(hashed.filter((code) => code !== null));
            },
            // The stored list is already what a typed code is compared against, once hashed.
            decrypt: (stored: string) => Promise.resolve(stored),
          },
        },
      }),
      // Passkeys (M31): the relying party is the public origin, never what a request claims.
      passkey({ rpID: baseUrl.hostname, rpName: 'Daymark', origin: baseUrl.origin }),
      // Sign-in links (M35), only with mail. Kept as hashes. A link goes to an account whose
      // address is confirmed or still waits for it (then it confirms it, and Better Auth drops any
      // password nobody proved), or to a new address where people may join; otherwise no mail.
      ...(mailer
        ? [
            magicLink({
              expiresIn: MAGIC_LINK_MINUTES * 60,
              storeToken: 'hashed',
              sendMagicLink: async ({ email, url }) => {
                const known = findUserIdByEmail(db, email);
                if (known) {
                  const join = joinStateOf(db, known);
                  if (!join || (!join.emailConfirmed && !join.mustConfirmEmail)) return;
                } else if (!mayJoin(db, mode, true, email)) {
                  return;
                }
                send(magicLinkMail(email, url, baseUrl.host, MAGIC_LINK_MINUTES));
              },
            }),
          ]
        : []),
      secondStepPlugin(db, hashRecoveryCode, baseUrl),
      appSignInsPlugin(db),
    ],
    rateLimit: {
      enabled: rateLimit,
      // Joining and mail, per address it comes from: enough for a person, not for a script.
      customRules: {
        '/sign-up/email': { window: 3600, max: 10 },
        '/sign-in/magic-link': { window: 3600, max: 10 },
        '/send-verification-email': { window: 3600, max: 5 },
      },
    },
    telemetry: { enabled: false },
    advanced: {
      cookiePrefix: 'daymark',
      database: { generateId: () => randomUUID() },
    },
    databaseHooks: {
      session: {
        create: {
          // Someone who joined on their own works once their address is confirmed and, where
          // asked, an admin approved them (M35). Every way in makes a session, so this is the gate.
          // A passkey is a second step in itself.
          before: (session, ctx) => {
            const join = joinStateOf(db, session.userId);
            if (join?.mustConfirmEmail && !join.emailConfirmed) {
              throw new APIError('FORBIDDEN', {
                message: 'Confirm your email first: open the link we sent you.',
                code: JOIN_ERRORS.confirm,
              });
            }
            if (join?.awaitingApproval) {
              throw new APIError('FORBIDDEN', {
                message: 'An admin of this Daymark hasn’t approved your account yet.',
                code: JOIN_ERRORS.approval,
              });
            }
            return Promise.resolve({
              data: {
                ...session,
                secondStep: ctx?.path === '/passkey/verify-authentication',
              },
            });
          },
          // A password, a provider or a link makes a session that Better Auth or the hook above
          // takes back until the code of someone's app (M31) is right: only then are they in. A
          // device they trust needs none; secondStepPlugin sees that.
          after: (session, ctx) => {
            const path = ctx?.path ?? '';
            const owesCode =
              secondStepOf(db, session.userId).app && !/^\/(two-factor|passkey)\//.test(path);
            if (!owesCode) markSignedIn(db, session.userId, new Date());
            return Promise.resolve();
          },
        },
      },
      user: {
        create: {
          // The first account is the instance's admin; in single-owner mode it is the only one.
          // Admins' accounts (the owner from the environment, invitations) are made through
          // `createUser`, which says itself what an account from a deck's link still waits for
          // (`people.ts`); every other way is someone joining on their own (M35): it needs open
          // registration and an allowed domain, waits for an unconfirmed address, and for an
          // admin where registration asks for approval.
          before: (user, ctx) => {
            const existing = countUsers(db);
            if (existing > 0 && mode === 'single-owner') {
              throw new APIError('FORBIDDEN', {
                message: 'This Daymark has one owner',
                code: JOIN_ERRORS.closed,
              });
            }
            const name = user.name.trim() || user.email.slice(0, user.email.lastIndexOf('@'));
            if (existing === 0 || ctx?.path === ADMIN_CREATE) {
              return Promise.resolve({
                data: {
                  ...user,
                  name,
                  role: existing === 0 ? 'admin' : (user.role ?? 'user'),
                  mustConfirmEmail: existing > 0 && user.mustConfirmEmail === true,
                  awaitingApproval: existing > 0 && user.awaitingApproval === true,
                },
              });
            }
            const state = signUpState(db, mode, !!mailer);
            if (state === 'closed') {
              throw new APIError('FORBIDDEN', {
                message: 'This Daymark takes new people by invitation only.',
                code: JOIN_ERRORS.closed,
              });
            }
            if (!domainAllowed(user.email, getSettings(db).signUpDomains)) {
              throw new APIError('FORBIDDEN', {
                message: 'This Daymark takes new people only from some email domains.',
                code: JOIN_ERRORS.domain,
              });
            }
            return Promise.resolve({
              data: {
                ...user,
                name,
                role: 'user',
                mustConfirmEmail: !user.emailVerified,
                awaitingApproval: state === 'approval',
              },
            });
          },
        },
        update: {
          // Opening the link sent to a new address proves it (M46): Better Auth would carry over
          // an unconfirmed old address's state, and password links go only to confirmed ones.
          before: (data, ctx) => {
            if (ctx?.path !== '/verify-email' || typeof data.email !== 'string') {
              return Promise.resolve({ data });
            }
            // Someone else may have taken the address since the link was sent.
            if (emailTaken(db, data.email)) {
              throw ctx.redirect(`${EMAIL_CHANGED_PAGE}&error=EMAIL_TAKEN`);
            }
            return Promise.resolve({ data: { ...data, emailVerified: true } });
          },
          // However the address got confirmed (the mailed link, a sign-in link, a provider that
          // vouches for it), the account no longer waits for it.
          after: (user) => {
            if (user.emailVerified) emailConfirmed(db, user.id);
            return Promise.resolve();
          },
        },
      },
      account: {
        create: { before: (account) => Promise.resolve({ data: withoutTokens(account) }) },
        update: { before: (account) => Promise.resolve({ data: withoutTokens(account) }) },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/**
 * Who may create an account on their own right now. Joining on one's own needs a confirmed
 * address (M35), so without mail registration is closed whatever the setting says.
 */
export function signUpState(
  db: Db,
  mode: Mode,
  mail: boolean,
): 'setup' | 'open' | 'approval' | 'closed' {
  if (countUsers(db) === 0) return 'setup';
  if (mode === 'single-owner' || !mail) return 'closed';
  return getSettings(db).registration;
}

/** Whether an address with no account may join on its own now (M35). */
export function mayJoin(db: Db, mode: Mode, mail: boolean, email: string): boolean {
  const state = signUpState(db, mode, mail);
  if (state === 'setup') return true;
  return state !== 'closed' && domainAllowed(email, getSettings(db).signUpDomains);
}

/**
 * Who is signed in on a request, and whether they still owe this Daymark a second step (M31): it
 * asks for one and they signed in with a password alone, without an authenticator app. Such a
 * session reaches only what adding a second step needs.
 */
export async function signedIn(
  auth: Auth,
  db: Db,
  request: Request,
): Promise<{ user: User; pending: boolean } | null> {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  const { id, email, name, role, twoFactorEnabled } = session.user;
  const user: User = { id, email, name, role: role === 'admin' ? 'admin' : 'user' };
  const pending =
    secondStepRequired(getSettings(db).secondStep, user.role) &&
    !twoFactorEnabled &&
    !session.session.secondStep;
  return { user, pending };
}

/** The signed-in user behind a request, or `null` for a visitor or a session owing a second step. */
export async function sessionUser(auth: Auth, db: Db, request: Request): Promise<User | null> {
  const found = await signedIn(auth, db, request);
  return found && !found.pending ? found.user : null;
}

/**
 * A one-time link for an admin to pass on, with which someone chooses a new password. It is the
 * same kind of token Better Auth's reset flow makes and checks (`reset-password:<token>`), stored
 * through its adapter, so it is hashed and used up exactly like a mailed one.
 */
export async function makePasswordLink(auth: Auth, baseUrl: URL, userId: string) {
  const ctx = await auth.$context;
  const token = randomBytes(18).toString('base64url');
  await ctx.internalAdapter.createVerificationValue({
    value: userId,
    identifier: `reset-password:${token}`,
    expiresAt: new Date(Date.now() + PASSWORD_LINK_HOURS * 3600 * 1000),
  });
  return passwordLink(baseUrl, token);
}

/** Whether a password link still works, so the screen can say so before a password is typed. */
export async function passwordLinkWorks(auth: Auth, token: string): Promise<boolean> {
  const ctx = await auth.$context;
  const found = await ctx.internalAdapter.findVerificationValue(`reset-password:${token}`);
  return !!found && found.expiresAt > new Date();
}

/** Creates the owner from the environment when the instance has no account yet. */
export async function ensureOwner(
  auth: Auth,
  db: Db,
  owner: { email: string; password: string; name: string } | undefined,
): Promise<boolean> {
  if (!owner || countUsers(db) > 0) return false;
  await auth.api.createUser({
    // The operator named this address in the environment: it counts as confirmed (M35).
    body: {
      email: owner.email,
      password: owner.password,
      name: owner.name,
      role: 'admin',
      data: { emailVerified: true },
    },
  });
  return true;
}

/**
 * The secret that signs sessions: from the environment, or made once and kept in the data folder
 * so sessions survive a restart without any setup.
 */
export function loadSecret(dataDir: string, fromEnv: string | undefined): string {
  if (fromEnv) return fromEnv;
  const path = join(dataDir, 'secret');
  if (!existsSync(path)) {
    mkdirSync(dataDir, { recursive: true });
    try {
      // `wx`: if another process made the file first, keep and read theirs.
      writeFileSync(path, `${randomBytes(32).toString('base64url')}\n`, {
        mode: 0o600,
        flag: 'wx',
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    chmodSync(path, 0o600);
  }
  const secret = readFileSync(path, 'utf8').trim();
  if (secret.length < 32) {
    throw new Error(
      `Daymark can’t start: ${path} holds no usable secret. Delete it to make a new one.`,
    );
  }
  return secret;
}

/**
 * Whether disabling, demoting or deleting this person would leave nobody who can run the instance:
 * they are its only admin who isn't disabled.
 */
export function isLastAdmin(db: Db, userId: string): boolean {
  const user = getUser(db, userId);
  const join = joinStateOf(db, userId);
  const waits = !!join?.mustConfirmEmail && !join.emailConfirmed;
  return user?.role === 'admin' && !user.disabled && !waits && countAdmins(db) <= 1;
}

/** Runs account creation one at a time, so two first sign-ups can't both become the admin. */
export function serially(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return (task) => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
}

/**
 * The secret Daymark made in the data folder, when there is one and `DAYMARK_SECRET` replaced it:
 * what it sealed (M42) still opens, as the oldest of the older secrets.
 */
export function madeSecret(dataDir: string, current: string): string | null {
  const path = join(dataDir, 'secret');
  if (!existsSync(path)) return null;
  const made = readFileSync(path, 'utf8').trim();
  return made.length >= 32 && made !== current ? made : null;
}
