// Node only: this Daymark's web push keys (M24), made on first start and kept beside the session
// secret in the data folder, readable by the server alone. The Worker keeps its own in the
// Durable Object's storage.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { makeVapidKeys, validVapidKeys, type VapidKeys } from './push';

export async function loadVapidKeys(dataDir: string): Promise<VapidKeys> {
  const path = join(dataDir, 'vapid.json');
  if (existsSync(path)) {
    const stored: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (validVapidKeys(stored)) return stored;
    throw new Error(
      `Daymark can’t start: ${path} holds no usable push keys. Delete it to make new ones; browsers subscribed to reminders then need to subscribe again.`,
    );
  }
  mkdirSync(dataDir, { recursive: true });
  const keys = await makeVapidKeys();
  try {
    // `wx`: if another process made the file first, keep and read theirs.
    writeFileSync(path, `${JSON.stringify(keys)}\n`, { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return loadVapidKeys(dataDir);
  }
  chmodSync(path, 0o600);
  return keys;
}
