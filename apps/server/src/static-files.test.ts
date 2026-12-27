// Tests for how long browsers keep the built files.
import { describe, expect, it } from 'vitest';

import { headersFile, staticCaching } from './static-files';

const SCRIPT = '/assets/deck-AB12CD34.js';
const KEPT = [
  SCRIPT,
  '/app/assets/index-Bx3_k9aZ.js',
  '/app/assets/index-C1d2E3f4.css',
  '/fonts/jost-latin-400-normal.woff2',
];
const ASKED_AGAIN = [
  '/assets/manifest.json',
  '/assets/landing/hero.webp',
  '/assets/deck-AB12CD34.js.map',
  '/fonts/fonts.css',
  '/fonts/jost-latin-400-normal.woff',
  '/deck-sw.js',
  '/app/index.html',
];

/** The rules a path matches, read as Cloudflare does: `*` is anything. */
const rules = headersFile(SCRIPT)
  .split('\n\n')
  .map((rule) => {
    const [path = '', header = ''] = rule.trim().split('\n');
    const pattern = path.split('*').map((s) => s.replace(/[.\\/]/g, '\\$&'));
    return { path: new RegExp(`^${pattern.join('.*')}$`), header: header.trim() };
  });
const onWorkers = (path: string) => rules.filter((r) => r.path.test(path)).map((r) => r.header);

describe('static files', () => {
  it('are kept for good when their name changes with them, on Node and on Workers', () => {
    for (const path of KEPT) {
      expect(staticCaching(path), path).toBe('public, max-age=31536000, immutable');
      expect(onWorkers(path), path).toEqual(['Cache-Control: public, max-age=31536000, immutable']);
    }
  });

  it('are asked for again when a new version has the same name', () => {
    for (const path of ASKED_AGAIN) {
      expect(staticCaching(path), path).toBe('public, max-age=300');
      expect(onWorkers(path), path).toEqual([]);
    }
  });
});
