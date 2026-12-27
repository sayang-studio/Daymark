// How long browsers may keep the built files, on Node and on Workers. No imports: build.mjs reads
// this file as it is.

/** For a file whose name changes with its content, or (the fonts) whose content doesn't change. */
const FOR_GOOD = 'public, max-age=31536000, immutable';

/** The `Cache-Control` of a static file on Node. */
export function staticCaching(path: string): string {
  // Hashed scripts and the management app's Vite assets never change; fonts rarely do.
  const immutable =
    /-[A-Z0-9]{8}\.js$/.test(path) || path.includes('/app/assets/') || path.endsWith('.woff2');
  return immutable ? FOR_GOOD : 'public, max-age=300';
}

/**
 * The same for Workers, as the `_headers` file of its static assets; the rest keeps Cloudflare's
 * own caching, which asks again each time. No file may match two rules: their values are joined.
 */
export function headersFile(deckScript: string): string {
  return [deckScript, '/app/assets/*', '/fonts/*.woff2']
    .map((path) => `${path}\n  Cache-Control: ${FOR_GOOD}\n`)
    .join('\n');
}
