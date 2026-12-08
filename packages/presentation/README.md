# @daymark/presentation

The deck as visitors see it: full-screen moments with their photographs, words and a live
countdown. The same code serves public deck pages, the editor's preview and embeds (one moment as a
small card for other websites). Framework-free TypeScript.

## Public surface

- `@daymark/presentation`: server side, from `src/index.ts`. `renderDeck` turns a presented deck
  (a plain JSON snapshot from `@daymark/core`) into HTML; it is pure, takes `now` and escapes every
  value. Also `renderEmbed`, the deck's CSS and tokens, and date formatting.
- `@daymark/presentation/browser`: `mountDeck` and the rest that enhance that HTML in the browser
  (`src/browser.ts`), plus the offline service worker (`src/sw.ts`), built by the server.

Styles live once, in `src/styles.ts`; each theme's values come from `@daymark/core/themes`.

## Testing

```sh
pnpm --filter @daymark/presentation test    # Vitest, in the machine's zone and in Kuala Lumpur
pnpm --filter @daymark/presentation check   # tsc
```

How the deck looks in real browsers is covered by `e2e/` (`tests/visual.spec.ts`).
