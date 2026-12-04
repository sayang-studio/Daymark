import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { openDatabase } from '@daymark/db';
import { serve } from '@hono/node-server';

import { createApp } from './app';
import { loadConfig } from './config';

const config = loadConfig(process.env);
// The build copies the migrations next to the bundle.
const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), 'drizzle');
const { db, close } = openDatabase({ path: config.databasePath, migrationsFolder });

// Nobody can sign in until M3 adds authentication: the API answers 401 to every request.
const app = createApp({ db, authenticate: () => null });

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
