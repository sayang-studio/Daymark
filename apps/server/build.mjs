// Builds the server into dist/: the bundled server (main.js) with the database migrations beside
// it, and public/ with the browser files it serves: the deck script, the self-hosted fonts and the
// management app.
// better-sqlite3 and sharp are native modules, so they are the only dependencies installed next to
// the bundle; everything else is bundled and listed as a dev dependency.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';

import { build } from 'esbuild';

// Plain TypeScript with no imports, which Node reads by stripping its types.
import { BASE_FONTS, FONTS } from '../../packages/core/src/fonts.ts';

rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/main.js',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: true,
  external: ['better-sqlite3', 'sharp'],
  // Some bundled CommonJS calls require(); give the ESM bundle one.
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: 'warning',
});
cpSync('../../packages/db/drizzle', 'dist/drizzle', { recursive: true });
// The landing page's pictures, drawn with the library-images skill.
cpSync('landing', 'dist/public/assets/landing', { recursive: true });
// Icons, the web app manifest and the social card, at the site root where browsers look for them
// (drawn by icons/draw.mjs). Keep the list in step with SITE_FILES in src/seo.ts.
for (const file of [
  'favicon.ico',
  'icon.svg',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
  'manifest.webmanifest',
  'social-card.png',
]) {
  cpSync(join('icons', file), join('dist/public', file));
}

// The management app, built by Vite in its own package (a dev dependency, so pnpm builds it first).
if (!existsSync('../admin/dist/index.html')) throw new Error('Build @daymark/admin first.');
cpSync('../admin/dist', 'dist/public/app', { recursive: true });

// The deck script, named by its content so browsers may keep it for good.
const client = await build({
  entryPoints: { deck: '../../packages/presentation/src/client.ts' },
  outdir: 'dist/public/assets',
  entryNames: '[name]-[hash]',
  bundle: true,
  minify: true,
  sourcemap: true,
  format: 'esm',
  target: ['es2022', 'safari16'],
  metafile: true,
  logLevel: 'warning',
});
const deckScript = Object.keys(client.metafile.outputs).find((f) => f.endsWith('.js'));
writeFileSync(
  'dist/public/assets/manifest.json',
  `${JSON.stringify({ deckScript: `/assets/${basename(deckScript)}` }, null, 2)}\n`,
);

// The offline worker for decks (M19), at the site root under a fixed name: browsers find it
// there and check it for changes themselves. Scoped to /d/ when a deck page registers it.
await build({
  entryPoints: ['../../packages/presentation/src/sw.ts'],
  outfile: 'dist/public/deck-sw.js',
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022', 'safari16'],
  logLevel: 'warning',
});

// Fonts, self-hosted from @fontsource: one stylesheet per font (`fonts/<id>.css`) for the pages
// whose deck uses it, and fonts.css with the default theme's two, which every page links.
const require = createRequire(import.meta.url);
const RANGES = {
  latin:
    'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
  'latin-ext':
    'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
};
mkdirSync('dist/public/fonts', { recursive: true });
const sheets = {};
for (const [id, font] of Object.entries(FONTS)) {
  const files = join(dirname(require.resolve(`@fontsource/${id}/package.json`)), 'files');
  const css = [];
  for (const [weight, style] of font.faces) {
    for (const [subset, range] of Object.entries(RANGES)) {
      const file = `${id}-${subset}-${weight}-${style}.woff2`;
      cpSync(join(files, file), join('dist/public/fonts', file));
      // The WOFF beside it is what the server reads to set link preview cards (M15).
      cpSync(join(files, file.slice(0, -1)), join('dist/public/fonts', file.slice(0, -1)));
      css.push(
        `@font-face{font-family:'${font.family}';font-style:${style};font-weight:${weight};font-display:swap;src:url(./${file}) format('woff2');unicode-range:${range}}`,
      );
    }
  }
  sheets[id] = css.join('\n');
  writeFileSync(`dist/public/fonts/${id}.css`, `${sheets[id]}\n`);
}
// Fallbacks shaped like the default fonts: Georgia and Arial scaled to Cormorant's and Jost's
// widths and line metrics, so a page set in `'Cormorant Garamond','Cormorant Fallback'` doesn't
// reflow when the web font swaps in. Measured in Chrome on macOS from the same sentence in both.
const FALLBACKS = [
  ['Cormorant Fallback', 'normal', 500, 'Georgia', '89.36%', '102.95%', '32.45%'],
  ['Cormorant Fallback', 'italic', 500, 'Georgia Italic', '79.4%', '115.87%', '36.52%'],
  ['Jost Fallback', 'normal', 400, 'Arial', '96.04%', '111.41%', '39.57%'],
  ['Jost Fallback', 'normal', 500, 'Arial', '100.06%', '106.94%', '37.98%'],
].map(
  ([family, style, weight, local, size, ascent, descent]) =>
    `@font-face{font-family:'${family}';font-style:${style};font-weight:${weight};src:local('${local}');size-adjust:${size};ascent-override:${ascent};descent-override:${descent};line-gap-override:0%}`,
);
writeFileSync(
  'dist/public/fonts/fonts.css',
  `${[...BASE_FONTS.map((id) => sheets[id]), ...FALLBACKS].join('\n')}\n`,
);
