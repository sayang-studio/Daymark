// Daymark on Cloudflare Workers, for Cloudflare's `cf` CLI (docs/self-hosting.md#cloudflare-workers).
// Build first (`pnpm build`), then `DAYMARK_BASE_URL=https://… pnpm --filter @daymark/server run
// deploy:worker`. The plain settings below come from the environment when building, as cf has no
// `--var` and keeps no variables set in the dashboard; secrets are set with `wrangler secret put`
// and stay across deploys. The account comes from `cf auth login` and is never committed.
import { bindings, defineConfig, exports } from 'cf/config';

/**
 * The variables a Worker reads that aren't secrets, taken from the environment when building.
 * Never add a secret here: it would be stored as plain text.
 */
const PLAIN = [
  'DAYMARK_BASE_URL',
  'DAYMARK_MODE',
  'DAYMARK_OWNER_EMAIL',
  'DAYMARK_OWNER_NAME',
  'DAYMARK_MAIL_FROM',
  'DAYMARK_CONTACT_EMAIL',
  'DAYMARK_PROVIDERS_OFF',
  'DAYMARK_PUSH_CONTACT',
  'DAYMARK_PLAY_PACKAGE',
  'DAYMARK_PLAY_PRODUCT',
  'DAYMARK_PLAY_CERTIFICATE',
  'DAYMARK_RELEASE',
] as const;

export default defineConfig(({ mode }) => {
  const deploying = mode === 'production';
  const set = (name: string) => process.env[name]?.trim() || undefined;
  // Without it Daymark would fall back to localhost, and cookies and links would be wrong.
  if (deploying && !set('DAYMARK_BASE_URL')) {
    throw new Error('Set DAYMARK_BASE_URL to the address the Worker answers on.');
  }
  const base = set('DAYMARK_BASE_URL') ?? 'http://localhost:8787';
  const host = new URL(base).hostname;
  // One address only: Daymark builds links and cookies for DAYMARK_BASE_URL, so the Worker answers
  // on your own domain, or on its workers.dev address when that is the base URL.
  const onWorkersDev = host.endsWith('.workers.dev');
  const vars = Object.fromEntries(
    PLAIN.flatMap((name) => {
      const value = name === 'DAYMARK_BASE_URL' ? base : set(name);
      return value ? [[name, bindings.text(value)]] : [];
    }),
  );

  return {
    worker: {
      name: 'daymark',
      entrypoint: './src/worker.ts',
      compatibilityDate: '2026-11-20',
      compatibilityFlags: ['nodejs_compat'],
      assets: {
        // The management app's page comes from the Worker, with its security headers (CSP,
        // framing); served as a static file at /app/ it would have none. The landing video too,
        // which needs `Range`.
        runWorkerFirst: ['/assets/landing/video/*', '/app', '/app/', '/app/index.html'],
      },
      workersDev: onWorkersDev,
      previewUrls: onWorkersDev,
      domains: deploying && !onWorkersDev ? [host] : [],
      observability: { enabled: true },
      env: {
        ASSETS: bindings.assets(),
        // One Durable Object keeps the whole database (SQLite) and runs the app.
        DAYMARK: bindings.durableObject({ worker: 'daymark', exportName: 'Daymark' }),
        MEDIA: bindings.r2({ name: 'daymark-media' }),
        // BACKUP (M54) holds a nightly copy of the database and every photograph, kept for 30 days;
        // make it once with `npx wrangler r2 bucket create daymark-backups`.
        BACKUP: bindings.r2({ name: 'daymark-backups' }),
        IMAGES: bindings.images(),
        // Video backgrounds (M27) need the Media Transformations binding, in open beta: add
        // `VIDEO: bindings.media()` once your account has it. Without it, video uploads stay off.
        // Mail (M38) through Cloudflare Email Sending: it sends only once DAYMARK_MAIL_FROM names
        // an address on a domain set up in Email Sending; until then the Worker sends nothing.
        EMAIL: bindings.sendEmail(),
        ...vars,
      },
      // The Daymark class, declared here instead of Wrangler's `v1` migration (new_sqlite_classes);
      // Cloudflare keeps its namespace and data. After the first deploy with cf, a Wrangler config
      // without this `exports` is refused, and no rollback reaches a version from before it.
      exports: {
        Daymark: exports.durableObject({ storage: 'sqlite' }),
      },
    },
  };
});
