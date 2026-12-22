# @daymark/e2e

Daymark's end-to-end tests: Playwright in Chromium, Firefox and WebKit against the built server,
each worker on its own port with a temporary data folder. They cover sign-up, the first deck,
decks and moments, uploads, sharing, embeds, guest books, reminders, accessibility (axe) and how
the deck looks (visual snapshots).

## Running them

```sh
pnpm exec playwright install chromium firefox webkit   # once, from e2e/
pnpm e2e                                             # from the root: builds, then runs everything
pnpm --filter @daymark/e2e e2e                       # the tests alone, on the last build
pnpm --filter @daymark/e2e e2e --project=chromium -g upload
```

`tests/` holds the specs and `support/` the helpers (the server, the API, mouse drags, images, another site that frames Daymark,
axe). Visual snapshots are kept per platform; CI compares the `-linux` ones, which
`linux-snapshots.sh` updates in Docker.
