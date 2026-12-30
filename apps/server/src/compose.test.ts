// What docs/self-hosting.md and docker/.env.example tell people to set has to reach the container:
// Compose passes on only the variables compose.yml names.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '../../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

/** Not for `.env`: compose.yml sets these itself, or they belong to another way of running it. */
const NOT_FROM_ENV = new Set([
  ...['HOST', 'PORT', 'DAYMARK_DATA_DIR', 'DAYMARK_RELEASE', 'DAYMARK_MAIL_FROM'],
  ...['DAYMARK_STORAGE', 'DAYMARK_S3_ENDPOINT', 'DAYMARK_S3_ACCESS_KEY_ID'],
  ...['DAYMARK_S3_SECRET_ACCESS_KEY', 'DAYMARK_S3_REGION', 'DAYMARK_S3_VIRTUAL_HOSTED'],
]);

describe('docker/compose.yml', () => {
  const passed = new Set(
    [...read('docker/compose.yml').matchAll(/\$\{([A-Z0-9_]+)/g)].map((m) => m[1]),
  );

  it('passes on every variable of .env.example', () => {
    const named = [...read('docker/.env.example').matchAll(/^#? ?([A-Z][A-Z0-9_]+)=/gm)];
    expect(named.length).toBeGreaterThan(10);
    expect(named.map((m) => m[1]).filter((name) => !passed.has(name))).toEqual([]);
  });

  it('passes on every variable the configuration table documents', () => {
    const rows = [...read('docs/self-hosting.md').matchAll(/^\| `([A-Z][A-Z0-9_]+)`/gm)];
    expect(rows.length).toBeGreaterThan(20);
    expect(
      rows.map((m) => m[1] ?? '').filter((name) => !passed.has(name) && !NOT_FROM_ENV.has(name)),
    ).toEqual([]);
  });
});
