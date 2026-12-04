# Daymark

A self-hosted platform for beautiful countdowns. Gather the things you look forward to (trips,
birthdays, weddings, reunions) into a deck; each one becomes a full-screen moment with its own
photographs, words and a live countdown, ready to share with a link or a QR code.

Daymark is in early development: see the [roadmap](docs/roadmap.md).

## Documentation

- [Product specification](docs/spec.md): what Daymark does.
- [Brief](docs/brief.md): the decisions behind it.
- [Architecture](docs/architecture.md): how the pieces fit together.
- [Design](docs/design.md): the approved look and its tokens.
- [Roadmap](docs/roadmap.md) and [milestones](docs/milestones/).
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
apps/server     the server: Hono on Node, the JSON API, sign-in, public decks
apps/admin      the management app: dashboard and deck editor (React, Vite)
packages/core   domain types, schemas and countdown math
packages/db     database schema, migrations and queries (SQLite)
packages/presentation  the deck itself: rendered on the server, enhanced in the browser
legacy/         the original static page, a visual reference
docs/           specification, brief, architecture, design, roadmap
scripts/        repository helpers
```

The management app and the storage package arrive with their milestones.
