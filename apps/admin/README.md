# @daymark/admin

Daymark's management app: sign-in, the dashboard, the deck editor with its live preview and share
dialog, the image library and instance settings. React and Vite; the server serves its build at
`/app` (it lands in the server's `dist/public/app`).

It talks to the server only through `/api` (`src/api.ts`) and validates with the same zod schemas
as the server, from `@daymark/core`. Its design tokens are in `src/styles.css`; its screens follow
the design canvas in [`docs/design.md`](../../docs/design.md).

## Running it

```sh
pnpm --filter @daymark/admin dev     # Vite on port 5173, proxying the API, decks, media and embeds to a server on port 3000
pnpm --filter @daymark/admin build
```

## Testing

```sh
pnpm --filter @daymark/admin test    # Vitest for the logic beside the screens
pnpm --filter @daymark/admin check   # tsc
```

User-visible flows are tested end to end in [`e2e/`](../../e2e/).
