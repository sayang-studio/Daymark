# Daymark: agent guidelines

Applies to every agent and contributor working in this repository. Nested `AGENTS.md` files add
rules for their own folder.

Studio-wide rules, the portfolio and a map of every repo live in the hub,
[sayang-studio/studio](https://github.com/sayang-studio/studio) (`~/Documents/GitHub/Sayang.Studio`):
start there for work that spans several projects or for a new one.

**Google Play:** an agent uploads a signed bundle to the internal test with the hub's
`scripts/play-upload.mts`, on the owner's yes for that version ([how](https://github.com/sayang-studio/studio/blob/main/playbooks/store-release.md#uploading-to-the-internal-test)).
Production is the owner's, in Play Console.

## What this is

Daymark is a self-hosted platform for beautiful countdowns. Owners gather the things they look
forward to (trips, birthdays, weddings, reunions) into **decks**; each **event** in a deck is a
full-screen moment with its own photographs, words and a live countdown, presented as a vertical,
cinematic slideshow and shared by link or QR code. It replaces the static page in `legacy/`,
which is a visual reference only.

Read before making choices:

- [`docs/spec.md`](docs/spec.md): what Daymark must do, the owner's product specification.
- [`docs/brief.md`](docs/brief.md): every decision at a glance, with the reason.
- [`docs/architecture.md`](docs/architecture.md): how the pieces fit, the boundaries, the data
  model.
- [`docs/design.md`](docs/design.md): the approved design canvas and its tokens. UI work follows
  the canvas; a screen that isn't on it gets designed there first.
- [`docs/proposals.md`](docs/proposals.md): ideas waiting for the owner's yes, and those turned
  down.

Milestones are in [`docs/milestones/`](docs/milestones/), one file per milestone: status, summary
and pull requests in front matter, then the plan or a short record, then its open checks tagged
`(agent)` or `(you)`. The table in [`docs/roadmap.md`](docs/roadmap.md) is generated from those
files: when you start or finish a milestone, change its front matter and run `pnpm roadmap`; never
edit the table by hand. `pnpm checks` lists every open check and `pnpm later` every open Later item, whatever the
milestone's status. Follow-ups (work left out, a known
limit, a decision for the owner) go into the milestone's `## Later`, tagged the same way, in a
pull request before the session ends: never only in chat. Ideas that change what Daymark does and
need the owner's yes go into [`docs/proposals.md`](docs/proposals.md), in the studio's shared format;
a yes turns one into a planned milestone.

## Skills

Project skills in [`.claude/skills/`](.claude/skills/):

- `milestone`: starting, building and finishing a milestone, and writing its open checks.
- `roadmap-status`: where the project stands and what to do next.
- `record-decision`: putting a decision into `docs/brief.md` and fixing what it contradicts.
- `docs-audit`: finding docs that drifted from the code or from each other.
- `library-images`: suggesting, drawing and uploading pictures for the image library.
- `video`: videos of Daymark drawn in code, with composed music, rendered to MP4.
- `deploy`: build, deploy to the live Worker, verify with `scripts/smoke.mts`, roll back on
  failure.

Project agents in [`.claude/agents/`](.claude/agents/): `reviewer` reviews a branch's diff
before its pull request (on a smaller model; it changes nothing).

`.claude/settings.json` runs `.claude/hooks/guard.mjs` before every shell command: it blocks the
few that can't be undone (force-pushing or deleting main, `rm -rf` of a home or the whole folder,
deleting a live Worker, bucket or secret, any `cf` delete, purge or invalidate, deleting a
repository, dropping tables) and lets the rest through. Its tests: `node --test '.claude/hooks/*.test.mjs'`.

## Hard rules

- **Owners never lose access.** Visibility, passwords, disabling and hiding a deck apply to
  visitors only; the owner always reaches and edits their deck through the management app.
- **People see the decks they are members of.** Every query for decks, events and images checks
  the signed-in user's membership and role on the deck (`packages/db/src/members.ts`), unless that
  user is an admin acting through an admin screen; someone who isn't a member gets 404.
- **Time is local plus a zone.** Store an event's moment as `localDateTime` and an IANA `timeZone`,
  never a fixed offset or a bare `Date`. Countdown math lives in `packages/core` and takes `now`
  as an argument.
- **No outside service required.** A fresh `docker compose up` must work offline. External
  services (image providers, mail) are optional integrations behind configuration.
- **No hard-coded hosts.** The public origin comes from `DAYMARK_BASE_URL`; storage endpoints and
  buckets from configuration.
- **Secrets stay out of the repo.** `.env*` (except `.env.example`) is ignored; deck passwords are
  stored hashed, never in plain text and never in logs.
- **Sample data is fictional.** Tests, seeds, fixtures and screenshots use made-up names, dates and
  photos; `legacy/` is the only exception and is never copied from.
- **Never break stored data.** Every schema change is a Drizzle migration; export files carry a
  version and older versions keep importing.
- **English everywhere:** UI copy, docs, commits and pull requests.

## Repository map

```
apps/server            Hono: configuration, the JSON API and /mcp, auth, public decks, the landing page;
                       main.ts runs it on Node, worker.ts on Cloudflare Workers
apps/mobile            Android app, Expo and React Native, with the home screen widgets (Kotlin)
apps/admin             management app, React and Vite, served at /app → its AGENTS.md
packages/core          domain types, zod schemas (also the API's input), countdown math, export
packages/db            Drizzle schema, migrations (drizzle/) and member-scoped queries on SQLite
                       (better-sqlite3 through /sqlite, a Durable Object through /durable)
packages/storage       image storage (a folder, S3-compatible or R2), resizing (sharp in /sharp) and
                       video sizes (ffmpeg in /ffmpeg)
packages/presentation  the deck renderer, framework-free TypeScript → its AGENTS.md
docker/                Dockerfile, compose.yml with RustFS, .env.example, the image smoke test
e2e/                   Playwright end-to-end tests against the built server → its AGENTS.md
legacy/                the old static page, a visual reference only → legacy/AGENTS.md
scripts/               repository helpers (Node, type stripping): the roadmap table, open checks
                       and Later items, the migration check
docs/                  spec, brief, architecture, design, self-hosting, roadmap (generated), proposals,
                       milestones/, plans/
```

A folder marked with a milestone doesn't exist yet. When you add one, update this map, the table
in `docs/architecture.md` and `README.md`.

## Commands

Node 24 (`.nvmrc`) and pnpm via Corepack (`corepack enable`). Run from the root:

| Task       | Command                                        |
| ---------- | ---------------------------------------------- |
| Install    | `pnpm install`                                 |
| Type-check | `pnpm check`                                   |
| Test       | `pnpm test`                                    |
| End-to-end | `pnpm e2e` (builds, then Playwright)           |
| Lint       | `pnpm lint`                                    |
| Format     | `pnpm format`                                  |
| Build      | `pnpm build`                                   |
| Roadmap    | `pnpm roadmap` (`--check` in CI)               |
| Migrations | `pnpm db:check` (fails on a missing migration) |
| Checks     | `pnpm checks` (`--agent`, `--you`)             |
| Later      | `pnpm later` (`--agent`, `--you`)              |
| Smoke      | `node scripts/smoke.mts <base url>`            |
| Legacy     | open `legacy/index.html` in a browser          |

Before opening a pull request run `pnpm format:check`, `pnpm roadmap --check`, `pnpm lint`,
`pnpm check`, `pnpm db:check`, `pnpm test`, `pnpm build` and `pnpm e2e`, and say in the pull request that they passed. CI runs
the same, but nothing for docs alone. Verify locally, push a branch once it's ready, and gather
small changes into one pull request rather than many.

**Supply chain.** `pnpm-workspace.yaml` only lets in package versions published at least 7 days
ago (`minimumReleaseAge`), rejects versions with weaker provenance than earlier ones
(`trustPolicy: no-downgrade`) and keeps transitive dependencies on the registry
(`blockExoticSubdeps`). When `pnpm add` stops on a version that is too new, pick an older one or
wait. For an urgent security fix, add the exact `name@version` to `minimumReleaseAgeExclude` with
a comment saying why. Never weaken these settings to make an install pass. pnpm only runs
dependency build scripts listed under `allowBuilds`.

## Stack decisions

Don't swap these without recording the decision in `docs/brief.md` in the same pull request.

- **Server:** Hono on Node, in one Docker container; Cloudflare Workers is an optional second
  target (`apps/server/src/worker.ts`), so keep Node-only code (better-sqlite3, sharp, ffmpeg, the
  file system) behind the adapters: `@daymark/db/sqlite`, `@daymark/storage/sharp`,
  `@daymark/storage/ffmpeg`, `main.ts`.
- **Data:** SQLite through Drizzle ORM; zod for validation and configuration.
- **Auth:** Better Auth, email and password, plus optional Google, Facebook and GitHub sign-in
  (keys from the environment) and sign-in links by mail; single-owner and registration are
  settings.
- **Images:** S3-compatible storage (RustFS in Compose) or a data folder, R2 on Cloudflare;
  `sharp` for resizing on Node, the Images binding on Workers; video backgrounds with `ffmpeg` on
  Node (in the Docker image) and the Media Transformations binding on Workers.
- **Management app:** React and Vite.
- **Android app:** Expo and React Native (`apps/mobile`), Google Play only, over the JSON API with
  its own sign-in; the native project is made by `expo prebuild` and never committed.
- **Presentation:** framework-free TypeScript in `packages/presentation`, rendered on the server
  and enhanced in the browser.
- **Monorepo:** pnpm workspaces, TypeScript strict, Vitest, ESLint, Prettier.

## Code conventions

- TypeScript strict, no `any`. Named exports. Shared compiler options live in
  `tsconfig.base.json`.
- Comment the why, only where a reader would otherwise be surprised. One or two lines.
- Each source file opens with a one- or two-line comment saying what it is for. Each package or
  app has a `README.md` for people (what it does, its public surface, how to test it); a nested
  `AGENTS.md` holds only rules for agents working in that folder.
- Specs and plans, the superpowers skills' included, go in `docs/plans/`, named
  `YYYY-MM-DD-<topic>-design.md` and `YYYY-MM-DD-<topic>.md`. Dated reviews, playtests and test
  rounds go in `docs/reviews/`, named `YYYY-MM-DD-<topic>.md`.
- Keep dependencies few; prefer the platform (`Intl`, `crypto`, `fetch`).
- Colours, type, radii and spacing come from the design tokens in `docs/design.md`, defined once
  per app, never as hex values in a component.
- Accessible by default: real buttons and links, labels on inputs, `aria-label` on icon buttons,
  4.5:1 contrast, 44 px hit targets, and every animation stops under `prefers-reduced-motion`.
- Commits: imperative subject line, one logical change per commit.

## CI

- Pin every third-party action to a full commit SHA with the version in a comment.
- Default `permissions: contents: read`; widen per job only when needed.
- Never use `pull_request_target` together with a checkout of pull request code; check out with
  `persist-credentials: false`.
- Jobs that hold secrets (releases, deploys) restore no caches, run only from `main` (checked in
  the job: no GitHub environments on the Free plan) and get their own narrowly scoped token.
