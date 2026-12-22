# @daymark/server

Daymark's server, on Hono: configuration from the environment, the JSON API (`/api`) and the MCP
endpoint (`/mcp`), sign-in with Better Auth, public deck pages (`/d/…`), embeds (`/e/…`), media
(`/media/…`), the landing and content pages, and the management app's build at `/app`.

`src/app.ts` builds the app from adapters; two entry files run it:

- `src/main.ts` on Node, with `@daymark/db/sqlite`, `@daymark/storage/sharp` and
  `@daymark/storage/ffmpeg`: what the Docker image runs.
- `src/worker.ts` on Cloudflare Workers, with a Durable Object, R2 and Cloudflare's Images and
  Media bindings (`cloudflare.config.ts`, for Cloudflare's `cf` CLI).

Every setting is listed in [`docker/.env.example`](../../docker/.env.example); how to run it is in
[`docs/self-hosting.md`](../../docs/self-hosting.md), and how the pieces fit in
[`docs/architecture.md`](../../docs/architecture.md).

## Running it

```sh
pnpm --filter @daymark/server build    # dist/: main.js, the migrations and public/ (deck script, fonts, the management app)
pnpm --filter @daymark/server start    # node dist/main.js
pnpm --filter @daymark/server dev:worker          # the Worker locally (cf-wrangler dev), at :8787
DAYMARK_BASE_URL=https://… pnpm --filter @daymark/server run deploy:worker   # build and deploy with cf
```

## Testing

```sh
pnpm --filter @daymark/server test    # Vitest: requests against the Hono app
pnpm --filter @daymark/server check   # tsc
```

End-to-end tests against the built server are in [`e2e/`](../../e2e/).
