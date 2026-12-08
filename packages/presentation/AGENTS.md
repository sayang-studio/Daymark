# packages/presentation

Rules for agents working here. What it is, its public surface and how to test it are in
[`README.md`](README.md).

- Framework-free TypeScript. `render.ts` turns a `PresentedDeck` into HTML on the server (pure:
  it takes `now`, escapes every value); `browser.ts` enhances that HTML in the browser.
- Import from `@daymark/core/time` in browser code, not `@daymark/core`, so zod stays out of the
  visitor's bundle.
- Colours, type and motion follow the presentation tokens in `docs/design.md`; the styles live
  once, in `styles.ts`, and each theme's values once, in `packages/core/src/themes.ts`, set as
  `--dm-*` custom properties by `themeStyle` in `render.ts`. Every animation stops under `prefers-reduced-motion`, the slideshow included.
- Interactive elements are real buttons with labels and at least 44 px targets.
- The offline service worker (`sw.ts`, rules in `offline.ts`, built to `/deck-sw.js` by the
  server) keeps a page only when the server sends `X-Daymark-Offline: keep`. Never let it cache
  `/app`, `/api` or a page the server didn't mark; the decision is in `docs/brief.md`.
- TV and kiosk mode (`kiosk.ts`, M36) runs for weeks unattended: anything it adds must stop under
  `prefers-reduced-motion` (only the cut between moments stays), need no pointer, and leave access
  to the server (`kiosk.json` answering 404 is what closes a screen).
