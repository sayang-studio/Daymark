# Contributing

Thank you for helping. Daymark is a small project, so a short issue before a larger change saves us
both time; ideas that change what Daymark does are decided by its owner
([proposals](docs/proposals.md)).

## Set up

You need Node 24 (`.nvmrc`) and pnpm through Corepack.

```bash
corepack enable
pnpm install
pnpm test
```

[`AGENTS.md`](AGENTS.md) holds the rules for people and agents alike, the map of the repository and
every command. [`docs/architecture.md`](docs/architecture.md) says how the pieces fit.

## Send a change

1. Branch from `main` and keep the pull request to one thing.
2. Add or change a test that fails without your change.
3. Run what CI runs: `pnpm format:check`, `pnpm roadmap --check`, `pnpm lint`, `pnpm check`,
   `pnpm db:check`, `pnpm test`, `pnpm build` and, for anything on a page, `pnpm e2e`.
4. Say what changed and why in the pull request. The owner reviews it, and merges when CI is green.

Use made-up names, dates and photographs in tests and screenshots, never real ones. Contributions
come under the [MIT license](LICENSE); Daymark's name and logo, and Mochi, don't
([README](README.md#license)).

Found a security problem? Don't open an issue: see [`SECURITY.md`](SECURITY.md).
