# apps/admin

Rules for agents working here. What it is, its public surface and how to test it are in
[`README.md`](README.md).

- It talks to the server only through `/api` (`src/api.ts`); it never imports `@daymark/db`.
  Validation uses the same zod schemas as the server, from `@daymark/core`.
- Management tokens (paper, surface, line, ink, muted, rose, brass) are defined once, in
  `src/styles.css`; components use the classes and custom properties there, never hex values.
- Screens follow the design canvas (`docs/design.md`). A screen that isn't there gets designed
  there first.
- Real buttons and links, a label on every input, `aria-label` on icon buttons, 44 px targets.
  Drag and drop always has a keyboard way too (Alt + arrow keys on a row).
- `pnpm --filter @daymark/admin dev` runs Vite on port 5173 and proxies `/api`, `/d`, `/fonts` and
  `/media`, and the embeds (`/e`, `/embed.js`) to a server on port 3000.
- Keep the first load small: pages, the preview, deck settings and the share dialog load lazily
  (`src/App.tsx`, `src/lazy.tsx`). Import a heavy screen through those, not directly. Below 720 px
  (`PHONE` in `src/ui.tsx`) the editor is one column with a bottom bar; check both widths.
