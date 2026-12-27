// Starts the built server (`apps/server/dist/main.js`) on a free port with its own temporary data
// folder, so every run begins from nothing and leaves nothing behind.
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MAIN = join(dirname(fileURLToPath(import.meta.url)), '../../apps/server/dist/main.js');

/** The fictional owner the seeded servers make on start. */
export const OWNER = {
  name: 'Ada Lindqvist',
  email: 'ada@example.test',
  password: 'correct horse staple',
} as const;

export type Daymark = {
  /** The server's origin, which is also its `DAYMARK_BASE_URL`. */
  url: string;
  dataDir: string;
  stop: () => Promise<void>;
};

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() =>
        typeof address === 'object' && address ? resolve(address.port) : reject(new Error('port')),
      );
    });
  });

async function waitUntilHealthy(url: string, child: ChildProcess, log: () => string) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`The server stopped on start:\n${log()}`);
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`The server did not answer /api/health within 20 s:\n${log()}`);
}

/**
 * A fresh Daymark. With `owner`, the first account is made on start from the environment, as
 * `DAYMARK_OWNER_EMAIL` does in production; without it the instance waits for its first sign-up.
 */
export async function startDaymark({
  owner = true,
  hostname = '127.0.0.1',
  smtpPort,
  appLinks = false,
}: {
  owner?: boolean;
  /** Mail through a local sink on this port (`support/smtp.ts`, M35); none without it. */
  smtpPort?: number;
  /** Vouches for an Android app, as `/.well-known/assetlinks.json` does (M49). */
  appLinks?: boolean;
  /** `localhost` for passkeys (M31), which a bare IP address can't hold. */
  hostname?: '127.0.0.1' | 'localhost';
} = {}): Promise<Daymark> {
  if (!existsSync(MAIN)) throw new Error('Build the server first: pnpm build');
  const dataDir = await mkdtemp(join(tmpdir(), 'daymark-e2e-'));
  const port = await freePort();
  const url = `http://${hostname}:${String(port)}`;
  const child = spawn(process.execPath, [MAIN], {
    env: {
      PATH: process.env.PATH ?? '',
      NODE_ENV: 'production',
      TZ: 'UTC',
      PORT: String(port),
      HOST: '127.0.0.1',
      DAYMARK_BASE_URL: url,
      DAYMARK_DATA_DIR: dataDir,
      ...(owner
        ? {
            DAYMARK_OWNER_EMAIL: OWNER.email,
            DAYMARK_OWNER_PASSWORD: OWNER.password,
            DAYMARK_OWNER_NAME: OWNER.name,
          }
        : {}),
      ...(smtpPort
        ? {
            DAYMARK_SMTP_HOST: '127.0.0.1',
            DAYMARK_SMTP_PORT: String(smtpPort),
            DAYMARK_SMTP_SECURE: 'false',
            DAYMARK_SMTP_FROM: 'Daymark <daymark@example.test>',
          }
        : {}),
      ...(appLinks
        ? {
            DAYMARK_PLAY_PACKAGE: 'com.example.daymark',
            DAYMARK_PLAY_CERTIFICATE: Array(32).fill('AB').join(':'),
          }
        : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr?.on('data', (chunk: Buffer) => (output += chunk.toString()));
  try {
    await waitUntilHealthy(url, child, () => output);
  } catch (error) {
    child.kill('SIGKILL');
    await rm(dataDir, { recursive: true, force: true });
    throw error;
  }
  return {
    url,
    dataDir,
    stop: async () => {
      if (child.exitCode === null) {
        const exited = new Promise((resolve) => child.once('exit', resolve));
        child.kill('SIGTERM');
        await exited;
      }
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}
