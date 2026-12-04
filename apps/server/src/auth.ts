import { randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  authSchema,
  countAdmins,
  countUsers,
  getUser,
  getSettings,
  type Db,
  type User,
} from '@daymark/db';
import { APIError, betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { admin } from 'better-auth/plugins/admin';

import type { Mode } from './config';

export type AuthOptions = {
  db: Db;
  baseUrl: URL;
  secret: string;
  mode: Mode;
  /** Off in tests, which sign in many times from one address. */
  rateLimit?: boolean;
};

/** Better Auth under `/api/auth`, with email and password and the admin plugin. */
export function createAuth({ db, baseUrl, secret, mode, rateLimit = true }: AuthOptions) {
  return betterAuth({
    appName: 'Daymark',
    baseURL: baseUrl.origin,
    basePath: '/api/auth',
    secret,
    trustedOrigins: [baseUrl.origin],
    database: drizzleAdapter(db, { provider: 'sqlite', schema: authSchema }),
    emailAndPassword: { enabled: true, minPasswordLength: 10, maxPasswordLength: 256 },
    plugins: [admin({ defaultRole: 'user', adminRoles: ['admin'] })],
    rateLimit: { enabled: rateLimit },
    telemetry: { enabled: false },
    advanced: {
      cookiePrefix: 'daymark',
      database: { generateId: () => randomUUID() },
    },
    databaseHooks: {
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

/** Admin endpoints Daymark offers; impersonation is not among them, so owners' decks stay theirs. */
export const ADMIN_ENDPOINTS = new Set([
  'list-users',
  'create-user',
  'update-user',
  'set-role',
  'ban-user',
  'unban-user',
  'set-user-password',
  'remove-user',
  'revoke-user-sessions',
  'list-user-sessions',
]);

/**
 * Why an admin request would leave the instance without an admin, or `null` when it wouldn't:
 * removing, banning or demoting the last admin.
 */
export function lastAdminProblem(db: Db, endpoint: string, body: unknown): string | null {
  const input = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const userId = typeof input.userId === 'string' ? input.userId : null;
  if (!userId || getUser(db, userId)?.role !== 'admin' || countAdmins(db) > 1) return null;
  const roleOf = (value: unknown) => (Array.isArray(value) ? value.join(',') : value);
  const data = (input.data ?? {}) as Record<string, unknown>;
  const demotes =
    (endpoint === 'set-role' && roleOf(input.role) !== 'admin') ||
    (endpoint === 'update-user' && 'role' in data && roleOf(data.role) !== 'admin');
  if (endpoint === 'remove-user' || endpoint === 'ban-user' || demotes) {
    return 'Daymark needs at least one admin';
  }
  return null;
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
