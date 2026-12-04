# Roadmap

What Daymark must do is in the [product specification](spec.md); the decisions at a glance are in
[`brief.md`](brief.md), and how the pieces fit in [`architecture.md`](architecture.md). Each
milestone ships on its own and in order, unless its file says otherwise.

Each milestone has its own file in [`milestones/`](milestones/): its title, status, summary and
pull requests in front matter, what is planned or what shipped, and its open checks at the end.
The table below is generated from those files: change a milestone's file and run `pnpm roadmap`;
never edit the table by hand. `pnpm checks` lists every open check (`--agent` for the ones an
agent can run, `--you` for the ones that need the owner).

## Milestones

<!-- milestones:start -->

<!-- prettier-ignore -->
| Milestone | Status | Open checks | In short |
| --- | --- | --: | --- |
| [M0 Repository and agent setup](milestones/m0.md) | Done | 1 | pnpm monorepo, TypeScript strict, ESLint, Prettier, Vitest, CI, agent guides, skills, docs; countdown math in packages/core |
| [M1 Core model](milestones/m1.md) | Done |  | Types and zod schemas for users, decks, events, routes, images and settings; the export format |
| [M2 Server and database](milestones/m2.md) | Done |  | apps/server on Hono and Node, packages/db with Drizzle and SQLite, migrations, configuration from the environment, deck and event API |
| [M3 Authentication and users](milestones/m3.md) | Done | 1 | Better Auth with email and password, single-owner mode, open or closed registration, admin role |
| [M4 Presentation engine](milestones/m4.md) | Done | 2 | packages/presentation and public deck pages at /d/<slug>: full-screen sections, slideshow, live countdown, route arc, arrival state, navigation |
| [M5 Management app](milestones/m5.md) | Done | 6 | apps/admin in React and Vite: dashboard, deck editor with drag-and-drop, live preview, deck settings |
| [M6 Images and storage](milestones/m6.md) | Done | 5 | packages/storage with uploads to S3-compatible storage, an admin library and external URLs; resizing, ordering, focal points |
| [M7 Sharing and access](milestones/m7.md) | Done | 4 | Private, link and password access, short links, QR codes, dashboard visibility and disabling a deck |
| [M8 Self-hosting](milestones/m8.md) | Done | 7 | Docker image, compose.yml with RustFS, persistent volumes, configuration reference, install, upgrade and backup docs |
| [M9 Landing page and export](milestones/m9.md) | Done | 3 | The public landing page, deck export and import with images, admin settings screen |
| [M10 Cloudflare target](milestones/m10.md) | Done | 5 | Optional second deployment on Cloudflare Workers with a Durable Object, R2 and Images |
| [M11 Countdown layouts](milestones/m11.md) | In progress | 2 | Five ways to show the time left, chosen per moment with a deck and instance default |

<!-- milestones:end -->
