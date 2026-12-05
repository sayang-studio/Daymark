import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  authSchema,
  countAdmins,
  countUsers,
  getUser,
  getSettings,
  markSignedIn,
  type Db,
  type User,
} from '@daymark/db';
import { APIError, betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { admin } from 'better-auth/plugins/admin';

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

// Admin-made password links: Better Auth hands each new token to `sendResetPassword`, which
// passes it here instead of mailing it while an admin's request for that person is waiting.
const waitingForLink = new Map<string, (link: string) => void>();

/** Better Auth under `/api/auth`, with email and password and the admin plugin. */
export function createAuth({
  db,
  baseUrl,
  secret,
  mode,
  rateLimit = true,
  mailer = null,
}: AuthOptions) {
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
        const link = passwordLink(baseUrl, token);
        const give = waitingForLink.get(user.id);
        if (give) return give(link);
        if (!mailer) return;
        // A failure is logged, never answered: the answer must not say whether the address exists.
        await mailer
          .send(passwordResetMail(user.email, user.name, link, baseUrl.host))
          .catch((error: unknown) => console.error(`Mail failed: ${String(error)}`));
      },
    },
    // Password links and other one-time tokens are kept as hashes, never as they are sent.
    verification: { storeIdentifier: 'hashed' },
    plugins: [
      admin({
        defaultRole: 'user',
        adminRoles: ['admin'],
        bannedUserMessage: 'This account is disabled. Ask an admin of this Daymark.',
      }),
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

/** The signed-in user behind a request, or `null` for a visitor. */
export async function sessionUser(auth: Auth, request: Request): Promise<User | null> {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  const { id, email, name, role } = session.user;
  return { id, email, name, role: role === 'admin' ? 'admin' : 'user' };
}

/**
 * A one-time link for an admin to pass on, with which someone chooses a new password. Made by
 * Better Auth's own reset flow, so the token is stored hashed and used up like a mailed one.
 */
export async function makePasswordLink(auth: Auth, user: { id: string; email: string }) {
  let link: string | null = null;
  waitingForLink.set(user.id, (made) => {
    link = made;
  });
  try {
    await auth.api.requestPasswordReset({ body: { email: user.email } });
  } finally {
    waitingForLink.delete(user.id);
  }
  if (!link) throw new Error('Better Auth made no password link');
  return link as string;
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
