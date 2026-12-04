import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { openDatabase } from '@daymark/db';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';

import { createApp } from './app';
import { createAuth, ensureOwner, loadSecret } from './auth';
import { loadConfig } from './config';

const config = loadConfig(process.env);
// The build copies the migrations next to the bundle.
const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), 'drizzle');
const { db, close } = openDatabase({ path: config.databasePath, migrationsFolder });

const auth = createAuth({
  db,
  baseUrl: config.baseUrl,
  secret: loadSecret(config.dataDir, config.secret),
  mode: config.mode,
});
if (await ensureOwner(auth, db, config.owner)) {
  console.log(`Created the owner account for ${config.owner?.email ?? ''}.`);
}
const app = createApp({
  db,
  auth,
  baseUrl: config.baseUrl,
  mode: config.mode,
  ...(config.trustProxy ? {} : { clientIp: (c) => getConnInfo(c).remote.address }),
});

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`Daymark is listening on ${info.address}:${info.port} for ${config.baseUrl.origin}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => {
      close();
      process.exit(0);
    });
  });
}
