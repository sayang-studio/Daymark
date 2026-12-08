# e2e

Rules for agents working here. What it is, its public surface and how to test it are in
[`README.md`](README.md).

- `pnpm e2e` from the root builds, then runs everything; `pnpm --filter @daymark/e2e e2e`
  runs the tests alone on the last build, and takes Playwright's own arguments
  (`--project=chromium`, `-g upload`, `--ui`). Browsers: `pnpm --filter @daymark/e2e exec
playwright install chromium firefox webkit`.
- Each worker starts `apps/server/dist/main.js` on a free port with a temporary data folder and
  an owner made from the environment (`support/server.ts`); tests share that server, so every
  test makes its own decks with `unique()` names and puts back any setting it changes. A test that
  needs an empty instance starts its own (`tests/signup.spec.ts`).
- Drive the UI as a person would: roles and labels, the real file chooser, `mouseDrag` from
  `support/mouse.ts` for drag and drop (never dispatched drag events). Seed what a test isn't
  about through the API (`support/api.ts`).
- Sample data is fictional, and pictures are made in the test with sharp (`support/images.ts`).
- `support/axe.ts` fails on serious and critical findings; fix the page, don't widen the rules.
- Snapshots (`tests/visual.spec.ts`) freeze the browser's clock with `page.clock` and carry
  the platform in their name: CI compares the `-linux` files. After a deliberate change to the
  deck's look, commit it, then update both: `--update-snapshots` for `-darwin`, and
  `e2e/linux-snapshots.sh` (Docker) for `-linux`. Look at the new pictures before committing them.
- A new user-visible flow gets its test here in the same pull request.
