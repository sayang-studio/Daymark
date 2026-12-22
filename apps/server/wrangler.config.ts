// Build settings for Wrangler, which bundles src/worker.ts for Cloudflare's `cf` CLI (`cf build`
// delegates to it). The Worker's own settings are in cloudflare.config.ts.
import { defineWranglerConfig } from 'wrangler/experimental-config';

export default defineWranglerConfig({
  // Written by `pnpm build` (build.mjs): the deck script, fonts, icons and the management app.
  assetsDirectory: './dist/public',
});
