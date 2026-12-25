# Daymark

A self-hosted platform for beautiful countdowns. Gather the things you look forward to (trips,
birthdays, weddings, reunions) into a deck; each one becomes a full-screen moment with its own
photographs, words and a live countdown, ready to share with a link or a QR code.

Version 1.0 is out, and the [roadmap](docs/roadmap.md) shows what is left to check. To run it, see
[self-hosting](docs/self-hosting.md): `docker compose up` in `docker/`.

## Documentation

- [Product specification](docs/spec.md): what Daymark does.
- [Brief](docs/brief.md): the decisions behind it.
- [Architecture](docs/architecture.md): how the pieces fit together.
- [Self-hosting](docs/self-hosting.md): install, configuration, upgrade and backup.
- [Design](docs/design.md): the approved look and its tokens.
- [Roadmap](docs/roadmap.md) and [milestones](docs/milestones/).
- [Proposals](docs/proposals.md): ideas waiting for the owner's yes.
- [Security](SECURITY.md): reporting a vulnerability, and how Daymark keeps secrets.
- [`AGENTS.md`](AGENTS.md): rules for agents and contributors.

## Development

You need Node 24 (`.nvmrc`) and pnpm through Corepack.

```bash
corepack enable
pnpm install
pnpm test
```

`pnpm install` also installs a pre-commit hook that runs ESLint and Prettier on staged files. The
commands are listed in [`AGENTS.md`](AGENTS.md#commands).

## Layout

```
apps/server     the server: Hono on Node (or Cloudflare Workers), the JSON API and /mcp, sign-in, public
                decks, the landing page
apps/admin      the management app: first deck, dashboard and deck editor (React, Vite)
apps/mobile     the Android app and its home screen widgets (Expo, React Native)
packages/core   domain types, schemas and countdown math
packages/db     database schema, migrations and queries (SQLite)
packages/storage  image storage (a folder, S3-compatible or R2) and resizing
packages/presentation  the deck itself: rendered on the server, enhanced in the browser
docker/         the Dockerfile, compose.yml and the image smoke test
e2e/            end-to-end tests: Playwright against the built server
docs/           specification, brief, architecture, design, self-hosting, roadmap, proposals
scripts/        repository helpers
```

## License

[MIT](LICENSE): use, change, share, host and sell Daymark as you like; keep the copyright notice.

The pictures on the landing page (`apps/server/landing/*.webp`) were drawn with AI for Daymark and come
under the same license. The fonts are open source, from [Fontsource](https://fontsource.org).

**Not covered by the MIT license:** the name Daymark, its logo (the sunrise photograph on a card, in
`apps/server/icons/` and `apps/mobile/assets/`) and Mochi, Sayang Studio's mascot
(`apps/server/landing/sayang*.svg`). You may run and share Daymark with them in place. If you publish
a version of your own, give it another name and logo and leave Mochi out.
