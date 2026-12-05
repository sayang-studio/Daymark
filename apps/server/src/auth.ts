import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { makeRecoveryCodes, normalizeRecoveryCode, secondStepRequired } from '@daymark/core';
import {
  authSchema,
  countAdmins,
  countUsers,
  getUser,
  getSettings,
  markSecondStep,
  markSignedIn,
  secondStepOf,
  type Db,
  type User,
} from '@daymark/db';
import { passkey } from '@better-auth/passkey';
import { APIError, betterAuth, type BetterAuthPlugin } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { admin } from 'better-auth/plugins/admin';
import { twoFactor } from 'better-auth/plugins/two-factor';

import type { Mode } from './config';
import { passwordResetMail, type Mailer } from './mail';

export type AuthOptions = {
  db: Db;
  baseUrl: URL;
  secret: string;
  mode: Mode;
  /** Off in tests, which sign in many times from one address. */
  rateLimit?: boolean;
  /** Sends password links people ask for themselves; without it only admins make them. */
  mailer?: Mailer | null;
};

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
function secondStepPlugin(db: Db, hash: (code: string) => Promise<string | null>) {
  return {
    id: 'daymark-second-step',
    hooks: {
      before: [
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

/** Better Auth under `/api/auth`, with email and password and the admin plugin. */
export function createAuth({
  db,
  baseUrl,
  secret,
  mode,
  rateLimit = true,
  mailer = null,
}: AuthOptions) {
  const hashRecoveryCode = recoveryCodeHasher(secret);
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
      resetPasswordTokenExpiresIn: PASSWORD_LINK_HOURS * 3600,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        if (!mailer) return;
        const link = passwordLink(baseUrl, token);
        // A failure is logged, never answered: the answer must not say whether the address exists.
        await mailer
          .send(passwordResetMail(user.email, user.name, link, baseUrl.host))
          .catch((error: unknown) => console.error(`Mail failed: ${String(error)}`));
      },
    },
    // Password links and other one-time tokens are kept as hashes, never as they are sent.
    verification: { storeIdentifier: 'hashed' },
    session: {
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
      secondStepPlugin(db, hashRecoveryCode),
    ],
    rateLimit: { enabled: rateLimit },
    telemetry: { enabled: false },
    advanced: {
      cookiePrefix: 'daymark',
      database: { generateId: () => randomUUID() },
    },
    databaseHooks: {
      session: {
        create: {
          // A passkey is a second step in itself.
          before: (session, ctx) =>
            Promise.resolve({
              data: {
                ...session,
                secondStep: ctx?.path === '/passkey/verify-authentication',
              },
            }),
          after: (session) => {
            markSignedIn(db, session.userId, new Date());
            return Promise.resolve();
          },
        },
      },
      user: {
        create: {
          // The first account is the instance's admin; in single-owner mode it is the only one.
          before: (user) => {
            const existing = countUsers(db);
            if (existing > 0 && mode === 'single-owner') {
              throw new APIError('FORBIDDEN', { message: 'This Daymark has one owner' });
            }
            return Promise.resolve({
              data: { ...user, role: existing === 0 ? 'admin' : (user.role ?? 'user') },
            });
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

/** Who may create an account through sign-up right now. */
export function signUpState(db: Db, mode: Mode): 'setup' | 'open' | 'closed' {
  if (countUsers(db) === 0) return 'setup';
  if (mode === 'single-owner') return 'closed';
  return getSettings(db).registration;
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

/** Creates the owner from the environment when the instance has no account yet. */
export async function ensureOwner(
  auth: Auth,
  db: Db,
  owner: { email: string; password: string; name: string } | undefined,
): Promise<boolean> {
  if (!owner || countUsers(db) > 0) return false;
  await auth.api.createUser({
    body: { email: owner.email, password: owner.password, name: owner.name, role: 'admin' },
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
  return user?.role === 'admin' && !user.disabled && countAdmins(db) <= 1;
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
