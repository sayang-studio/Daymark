# Daymark brief

The decisions behind Daymark, one line each. What Daymark must do is in the
[product specification](spec.md); how the pieces fit together is in
[`architecture.md`](architecture.md); what gets built when is in [`roadmap.md`](roadmap.md); the
look is in [`design.md`](design.md). Change this file in the same pull request as any change that
makes it untrue; the `record-decision` skill says how.

## Principles

- **The presentation is the product.** A deck should feel like a cinematic collection of things to
  look forward to, never like a countdown widget.
- **Self-hosted first.** A fresh `docker compose up` gives a working installation with no outside
  service.
- **Configured, not forked.** Users, registration, image sources, storage and hosts come from
  configuration; nobody edits source to deploy.
- **Owners never lose access.** Visibility, passwords and disabling a deck affect visitors only.
- **Small and plain.** Few dependencies, one container, one database file.

## Decisions

One line each, oldest first: the decision, why, and the date.

- The name is **Daymark**: a daymark is the marker sailors steer by in daylight. _Why:_ Each event is a mark worth steering towards. (2026-12-04)
- `legacy/index.html` is a visual reference only; the application is written anew. _Why:_ The spec asks for a maintainable application, not an extension of the static page. (2026-12-04)
- Stack: TypeScript strict and zod everywhere; a pnpm monorepo with Vitest; Hono for the server; React with Vite for the management app; the presentation as a framework-free TypeScript package. _Why:_ One language, the toolchain of the owner's other projects, and a presentation small enough to embed later. (2026-12-04)
- Data lives in SQLite through Drizzle ORM, on `better-sqlite3` in Node. _Why:_ One file to back up, no database server to run, and the same SQL dialect as Cloudflare D1; Drizzle's driver for Node's built-in `node:sqlite` is only in its 1.0 release candidate. (2026-12-04)
- Authentication uses Better Auth with email and password; single-owner mode and open or closed registration are settings. _Why:_ It has a Drizzle adapter, admin roles and a sign-up switch, so the deployment models are configuration, not code. (2026-12-04)
- Images live in object storage, an S3-compatible bucket (RustFS in Compose) or, by default, a folder in the data directory; the database stores only object keys. _Why:_ The spec asks for S3 storage, keeping files out of the database keeps backups and the core logic simple, and the folder keeps a bare `node` install working with no other service. (2026-12-04)
- Docker is the first deployment target; Cloudflare Workers is an optional second target behind thin adapters, never Cloudflare Containers. _Why:_ Self-hosting comes first; Hono, Drizzle and the S3 API already run on both, so only the entry file, database driver and image resizing differ. (2026-12-04)
- One container on one origin serves the landing page, the management app (`/app`), public decks (`/d/<slug>`) and the API (`/api`); the base URL is configuration. _Why:_ One origin means simple cookies, no CORS and one thing to deploy. (2026-12-04)
- An event's moment is stored as a local date and time plus an IANA time zone, never as a fixed offset. _Why:_ “Midnight in Copenhagen” must stay midnight across daylight saving changes and when the owner edits it. (2026-12-04)
- Public decks are rendered on the server and then enhanced by the presentation package. _Why:_ They must open without a session, fast, with link previews. (2026-12-04)
- The first account on an instance is always allowed and becomes its admin; `single-owner` mode then closes sign-up for good, `multi-user` mode leaves it to the admin's registration setting (closed by default). The owner may instead come from `DAYMARK_OWNER_EMAIL` and `DAYMARK_OWNER_PASSWORD`. _Why:_ A fresh install works from the browser with no extra setup, and the same code serves one owner or many. (2026-12-04)
- Without `DAYMARK_SECRET`, Daymark makes a session secret on first start and keeps it in the data folder. _Why:_ `docker compose up` must work without configuration, and sessions must survive restarts. (2026-12-04)
- A public deck lives at `/d/<deck id or short link>`; a short link can't look like an id. Visitors who may not see a deck get the same page as for a missing one. _Why:_ Decks without a short link can still be presented, and a stranger learns nothing from guessing. (2026-12-04)
- Fonts are self-hosted from `@fontsource` and served by Daymark. _Why:_ Decks must work offline and without telling a font service who opened them. (2026-12-04)
- The look follows the [design canvas](design.md): Cormorant Garamond and Jost; a dark, photographic presentation with gold as its one accent; a light, warm management app with one rose accent. _Why:_ The owner approved it on 2026-12-04; it keeps `legacy/index.html`'s feel. (2026-12-04)
- Uploads are turned upright, stripped of metadata and stored as WebP at 640, 1280 and 2048 pixels wide with `sharp`; S3 requests are signed with `aws4fetch`. _Why:_ Photos often carry where they were taken; a few fixed sizes let the browser pick one, and `aws4fetch` is a small `fetch`-based signer that also runs on Workers. (2026-12-04)
- `/media/<key>` serves uploaded and library images to anyone with the link; keys are random, and an event may only point at its owner's uploads or at the library. _Why:_ Images load like any other in public decks and link previews, can be cached for good, and can't be guessed; access rules guard the deck pages, not each file. (2026-12-04)
- A deck password is hashed with scrypt; a visitor who enters it gets an HTTP-only cookie for that deck alone, signed with the instance secret over the deck, its password hash and an expiry 30 days out. Tries are limited to ten per visitor and deck every 15 minutes, counted before they are checked. The gate shows the deck's name and how many moments it has, nothing else. _Why:_ Visitors have no accounts, a new password must lock everyone out again, the name tells a visitor they followed the right link, and scrypt needs no extra dependency. (2026-12-04)
- QR codes are made in the browser with `uqr` (no dependencies) and downloaded as SVG or PNG. _Why:_ The server stays out of it, and the code always matches the link the owner sees. (2026-12-04)
- Work is planned in milestone files and recorded in this brief, with skills for agents. _Why:_ Daymark is built mainly by agents; the same system works in the owner's other projects. (2026-12-04)
- Compose runs RustFS (`rustfs/rustfs`) for images instead of MinIO, and Daymark creates its bucket on start. _Why:_ MinIO's images are gone from Docker Hub and it stopped publishing builds; RustFS is an S3-compatible, Apache-licensed store with released images, and creating the bucket ourselves saves a setup container. (2026-12-04)
- The Docker image is published to GitHub's registry (`ghcr.io/kristofferk/daymark`) for amd64 and arm64 from version tags; the server's package lists only its two native modules as dependencies, everything else is bundled. _Why:_ No extra account or secret is needed to publish, small servers are often ARM, and the image carries 57 MB of `node_modules` rather than the workspace. (2026-12-04)
- A deck export is a ZIP Daymark writes and reads itself (`packages/core/src/zip.ts`); photographs travel as their largest stored WebP and become the importer's uploads. _Why:_ ZIP opens anywhere, the format needs no dependency and `DecompressionStream` reads it on Node, in browsers and on Workers; the originals aren't kept, and re-storing makes the imported deck independent of the library it came from. (2026-12-04)
- The landing page is rendered by the server without script, and admins switch it off in settings (then `/` opens the management app). Its sign-up call to action follows registration. _Why:_ It must be fast and work without the app, and a private installation shouldn't advertise sign-up it doesn't offer. (2026-12-04)
- On Cloudflare, the database is the SQLite of one Durable Object, not D1, and every dynamic request goes to that object. _Why:_ Its SQLite is synchronous like better-sqlite3, so the same queries and transactions run unchanged (D1 is asynchronous and has no transactions); one object also keeps the in-memory sign-in and password-attempt limits counting in one place (they reset when the object is evicted, as on a Node restart). A deployment is one owner's or one group's, well within one object. (2026-12-04)
- On Cloudflare, photographs live in an R2 bucket through its binding and are resized by the Cloudflare Images binding. _Why:_ A binding needs no keys or endpoint, and Images makes the same WebP sizes sharp makes on Node, so the API and the admin app don't change. (2026-12-04)
- Each moment chooses how its countdown looks (full clock, days only, days then the clock, in words, or a quiet corner), as a theme field that falls back to the deck's and then the instance's choice; the full clock stays the default. Days-only and quiet layouts count hours, then minutes, on the last day. _Why:_ A countdown months away reads calmer as days, the spec's days-hours-minutes-seconds remains the default, and the last day should still feel alive. (2026-12-04)
- A deck is publicly discoverable (listed and indexable by search engines) only when its owner turns that on in the deck's settings and the instance's admin hasn't switched discovery off; every other deck stays `noindex` and unlisted. _Why:_ Some owners want strangers to find a deck, but a family's countdowns must never surface without two explicit choices. (2026-12-05)
- The management app, the presentation and the landing page stay in English for now, including dates and units on public decks; translations wait for a later decision. _Why:_ One language keeps copy, design and tests simple while the product is still changing. (2026-12-05)
- Search engines may index an instance's landing page only when its admin turns on “Let search engines index the landing page”, off by default; then `/robots.txt` allows the public pages and `/sitemap.xml` lists them, built from `DAYMARK_BASE_URL`. Otherwise robots.txt disallows everything, there is no sitemap and the landing page says `noindex`. Public decks stay `noindex` either way until an owner makes one discoverable (M30). _Why:_ Most instances are a family's own, which should stay out of search results unless someone chooses otherwise; the project's own instance turns it on to be found. (2026-12-05)
