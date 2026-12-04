import { join, resolve } from 'node:path';

import { z } from 'zod';

const EnvSchema = z.object({
  /** The public origin visitors and links use, e.g. https://daymark.example.com. */
  DAYMARK_BASE_URL: z
    .url({ protocol: /^https?$/, error: 'DAYMARK_BASE_URL must be an http(s) URL' })
    .default('http://localhost:3000'),
  /** Where the database and the generated secret live. */
  DAYMARK_DATA_DIR: z.string().min(1).default('./data'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().min(1).default('0.0.0.0'),
  /** `single-owner`: one account, no sign-up. `multi-user`: admins decide on registration. */
  DAYMARK_MODE: z.enum(['multi-user', 'single-owner']).default('multi-user'),
  /** Signs sessions. Without it, Daymark makes one and keeps it in the data folder. */
  DAYMARK_SECRET: z
    .string()
    .min(32, { error: 'DAYMARK_SECRET must be at least 32 characters' })
    .optional(),
  /** Set when Daymark runs behind a reverse proxy that sets `X-Forwarded-For`. */
  DAYMARK_TRUST_PROXY: z.stringbool().default(false),
  /** The first owner, created on start when there is no account yet. */
  DAYMARK_OWNER_EMAIL: z
    .email({ error: 'DAYMARK_OWNER_EMAIL must be an email address' })
    .optional(),
  DAYMARK_OWNER_PASSWORD: z
    .string()
    .min(10, { error: 'DAYMARK_OWNER_PASSWORD must be at least 10 characters' })
    .optional(),
  DAYMARK_OWNER_NAME: z.string().min(1).default('Owner'),
});

export type Mode = 'multi-user' | 'single-owner';

export type Config = {
  baseUrl: URL;
  dataDir: string;
  databasePath: string;
  mode: Mode;
  secret: string | undefined;
  trustProxy: boolean;
  owner: { email: string; password: string; name: string } | undefined;
  port: number;
  host: string;
};

/** Reads and checks the environment once, at start-up; a mistake stops the server with a reason. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Daymark can't start, the configuration has problems:\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  const baseUrl = new URL(e.DAYMARK_BASE_URL);
  if (baseUrl.pathname !== '/' || baseUrl.search || baseUrl.hash) {
    throw new Error('Daymark can’t start: DAYMARK_BASE_URL must be an origin without a path.');
  }
  if (!e.DAYMARK_OWNER_EMAIL !== !e.DAYMARK_OWNER_PASSWORD) {
    throw new Error(
      'Daymark can’t start: set both DAYMARK_OWNER_EMAIL and DAYMARK_OWNER_PASSWORD, or neither.',
    );
  }
  const dataDir = resolve(e.DAYMARK_DATA_DIR);
  return {
    baseUrl,
    dataDir,
    databasePath: join(dataDir, 'daymark.db'),
    mode: e.DAYMARK_MODE,
    secret: e.DAYMARK_SECRET,
    trustProxy: e.DAYMARK_TRUST_PROXY,
    owner:
      e.DAYMARK_OWNER_EMAIL && e.DAYMARK_OWNER_PASSWORD
        ? {
            email: e.DAYMARK_OWNER_EMAIL,
            password: e.DAYMARK_OWNER_PASSWORD,
            name: e.DAYMARK_OWNER_NAME,
          }
        : undefined,
    port: e.PORT,
    host: e.HOST,
  };
}
