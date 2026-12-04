import { join, resolve } from 'node:path';

import { z } from 'zod';

const EnvSchema = z.object({
  /** The public origin visitors and links use, e.g. https://daymark.example.com. */
  DAYMARK_BASE_URL: z
    .url({ protocol: /^https?$/, error: 'DAYMARK_BASE_URL must be an http(s) URL' })
    .default('http://localhost:3000'),
  /** Where the database (and, without object storage, nothing else yet) lives. */
  DAYMARK_DATA_DIR: z.string().min(1).default('./data'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: z.string().min(1).default('0.0.0.0'),
});

export type Config = {
  baseUrl: URL;
  databasePath: string;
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
  return {
    baseUrl,
    databasePath: join(resolve(e.DAYMARK_DATA_DIR), 'daymark.db'),
    port: e.PORT,
    host: e.HOST,
  };
}
