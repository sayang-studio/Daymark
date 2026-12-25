# Roadmap

What Daymark must do is in the [product specification](spec.md); the decisions at a glance are in
[`brief.md`](brief.md), and how the pieces fit in [`architecture.md`](architecture.md). Each
milestone ships on its own and in order, unless its file says otherwise.

Each milestone has its own file in [`milestones/`](milestones/): its title, status, summary and
pull requests in front matter, what is planned or what shipped, then its open checks and its
`## Later` follow-ups at the end. Status is `planned`, `in progress`, `blocked` or `done`. The table
below is generated from those files: change a milestone's file and run `pnpm roadmap`; never edit
the table by hand. `pnpm checks` lists every open check (`--agent` for the ones an agent can run,
`--you` for the ones that need the owner), and `pnpm later` every open Later item, newest
milestone first, with the same tags.

## Milestones

<!-- milestones:start -->

<!-- prettier-ignore -->
| Milestone | Status | Open checks | In short |
| --- | --- | --: | --- |
| [M0 Repository and agent setup](milestones/m0.md) | Done |  | pnpm monorepo, TypeScript strict, ESLint, Prettier, Vitest, CI, agent guides, skills, docs; countdown math in packages/core |
| [M1 Core model](milestones/m1.md) | Done |  | Types and zod schemas for users, decks, events, routes, images and settings; the export format |
| [M2 Server and database](milestones/m2.md) | Done |  | apps/server on Hono and Node, packages/db with Drizzle and SQLite, migrations, configuration from the environment, deck and event API |
| [M3 Authentication and users](milestones/m3.md) | Done | 1 | Better Auth with email and password, single-owner mode, open or closed registration, admin role |
| [M4 Presentation engine](milestones/m4.md) | Done | 1 | packages/presentation and public deck pages at /d/<slug>: full-screen sections, slideshow, live countdown, route arc, arrival state, navigation |
| [M5 Management app](milestones/m5.md) | Done | 1 | apps/admin in React and Vite: dashboard, deck editor with drag-and-drop, live preview, deck settings |
| [M6 Images and storage](milestones/m6.md) | Done | 1 | packages/storage with uploads to S3-compatible storage, an admin library and external URLs; resizing, ordering, focal points |
| [M7 Sharing and access](milestones/m7.md) | Done |  | Private, link and password access, short links, QR codes, dashboard visibility and disabling a deck |
| [M8 Self-hosting](milestones/m8.md) | Done | 3 | Docker image, compose.yml with RustFS, persistent volumes, configuration reference, install, upgrade and backup docs |
| [M9 Landing page and export](milestones/m9.md) | Done |  | The public landing page, deck export and import with images, admin settings screen |
| [M10 Cloudflare target](milestones/m10.md) | Done |  | Optional second deployment on Cloudflare Workers with a Durable Object, R2 and Images |
| [M11 Countdown layouts](milestones/m11.md) | Done |  | Five ways to show the time left, chosen per moment with a deck and instance default |
| [M12 SEO foundation](milestones/m12.md) | Done |  | robots.txt, sitemap, canonical URLs, icons and manifest, a social card and structured data for the landing page, with indexing an admin setting |
| [M13 GEO and content](milestones/m13.md) | Done |  | llms.txt, an FAQ with direct answers, a page per use case with a live demo deck, and a self-hosting page, so search engines and AI answers can cite Daymark |
| [M14 Embeddable countdown](milestones/m14.md) | Done |  | A countdown widget for one moment that anyone can put on another website with an iframe or a script tag |
| [M15 Share one moment](milestones/m15.md) | Done | 2 | A link to a single moment and a generated preview image with its countdown, so links look good in messages and on social media |
| [M16 Recurring moments](milestones/m16.md) | Done |  | Birthdays, anniversaries and other moments that come back every year (or month) and count down to the next time |
| [M17 Calendar](milestones/m17.md) | Done | 1 | Add to calendar for visitors (.ics, Google, Outlook) and a calendar feed for a deck |
| [M18 First deck and templates](milestones/m18.md) | Done | 1 | A guided first deck, ready-made templates (trip, birthday, wedding, holidays) and better empty states in the management app |
| [M19 Phone and app feel](milestones/m19.md) | Done | 2 | Install a deck on the home screen as a full-screen app, a smoother editor on phones, and a lighter management app |
| [M20 End-to-end tests](milestones/m20.md) | Done | 1 | Playwright tests in CI with real mouse drags, real file choosers, an axe audit and visual snapshots of the deck layouts |
| [M21 User management](milestones/m21.md) | Done | 2 | Admins invite, disable and delete users and reset passwords; password reset by mail as an optional integration |
| [M22 Owner insights and backups](milestones/m22.md) | Done | 1 | View counts per deck without tracking, scheduled backups to S3, and a notice in the app when a new version is out |
| [M23 Shared decks](milestones/m23.md) | Done |  | Invite a co-owner or an editor to a deck, so couples, families and friends build it together |
| [M24 Reminders](milestones/m24.md) | Done | 3 | Optional reminders such as “one week to go” by web push or mail, for owners and for visitors who subscribe to a deck |
| [M25 Reveals](milestones/m25.md) | Done | 2 | Moments that stay hidden until a chosen date, for advent calendars and surprise trips |
| [M26 After the day](milestones/m26.md) | Done |  | A moment that has arrived can become a memory with its own album and “40 days ago”; past decks can be archived |
| [M27 Video and live backgrounds](milestones/m27.md) | Done | 2 | Short video loops and Live Photos as moment backgrounds, with a still fallback and nothing moving under reduced motion |
| [M28 Themes and fonts](milestones/m28.md) | Done | 1 | Six curated themes (colours, type pair, numerals, transitions) chosen per deck and per moment, fonts loaded only where used |
| [M29 API and integrations](milestones/m29.md) | Done | 2 | Personal access tokens, a documented API, webhooks and optional image providers, for home dashboards, e-ink frames and scripts |
| [M30 Decks in search results](milestones/m30.md) | Done | 2 | Owners may let search engines find a deck shared by link when the instance allows it; no public gallery |
| [M31 Passkeys and two-step sign-in](milestones/m31.md) | Done | 1 | Sign in with a passkey or a one-time code from an authenticator app, and let admins require a second step |
| [M32 Guest book and reactions](milestones/m32.md) | Done | 1 | Signed-in people may leave a reaction or a short greeting on a moment, when the instance and the deck allow it; owners approve before anything shows |
| [M33 Photos from guests](milestones/m33.md) | Done | 1 | Signed-in people may add photographs to a moment through an upload page, when the instance and the deck allow it; owners approve before they show |
| [M34 The day itself](milestones/m34.md) | Done | 1 | On the day, a moment can turn from a countdown into its programme: what happens when, with “now” and “next” |
| [M35 Social sign-in and verified sign-up](milestones/m35.md) | Done | 2 | Optional Google, Facebook and GitHub sign-in, magic links, required email verification for self sign-up, and safer open sign-up |
| [M36 TV and kiosk mode](milestones/m36.md) | Done | 2 | A full-screen mode for a TV or a tablet on the wall that moves through a deck's moments by itself and stays readable for weeks |
| [M37 Print kit](milestones/m37.md) | Done | 2 | Printable posters, place cards and advent sheets as PDF with a QR code, drawn by the server itself |
| [M38 Moderation and quotas](milestones/m38.md) | Done | 1 | Reports of shared decks by signed-in people, an admin queue that holds decks or disables accounts, quotas per person, a daily summary by mail, and mail on Workers through Email Sending |
| [M39 Import](milestones/m39.md) | Done | 1 | Make moments from a calendar file, a Google Calendar export or a list of birthdays, choosing what to bring in |
| [M40 Landing page refresh](milestones/m40.md) | Done | 1 | The landing page, use-case pages and screenshots show Daymark as it is after M12 to M43, promising only what the instance offers |
| [M41 MCP endpoint](milestones/m41.md) | Done | 1 | An optional /mcp endpoint so Claude Code, Claude Desktop and other MCP clients can read and edit decks with a personal access token |
| [M42 Security and docs audit](milestones/m42.md) | Done | 2 | A production-grade audit: secrets encrypted or hashed at rest, post-quantum-ready choices, hardened headers and limits, and docs that match the code |
| [M43 Image library overhaul](milestones/m43.md) | Done | 2 | Collections become real records that are made first, renamed, ordered and given a cover, with images that belong to them by key and a searchable picker instead of a text field |
| [M44 Deck photographs](milestones/m44.md) | Done | 1 | One set of photographs for the whole deck, shown as a slideshow that keeps running behind every moment without photographs of its own |
| [M45 MCP tools, round two](milestones/m45.md) | Done |  | MCP tools to finish a deck from an assistant — remove, order and edit photographs, the library, edit_deck and moment order |
| [M46 1.0 polish](milestones/m46.md) | Done | 1 | The bugs, gaps and security findings an owner or visitor would notice, gathered from every milestone's Later before the first release |
| [M47 After 1.0](milestones/m47.md) | Planned |  | Ideas and scale work for after the first release, gathered from every milestone's Later |
| [M48 Sayang touches](milestones/m48.md) | Done | 1 | Mochi on the missing-deck page and in the site footer, and a softer, rounder app icon |
| [M49 Daymark for Android](milestones/m49.md) | In progress | 9 | An Android app for Google Play to see, make and edit decks, with home screen widgets, for any Daymark server |
| [M50 Home Assistant integration](milestones/m50.md) | Done | 1 | A Home Assistant integration with each deck's next moment, days left, calendar and picture in Home Assistant |
| [M51 Open sign-up](milestones/m51.md) | Done | 3 | Anyone may make an account on daymark.fobr.dk, with 30 MB for photographs and a way to delete it themselves |
| [M52 A one-time unlock](milestones/m52.md) | Done | 2 | A one-time purchase in the Android app unlocks 1 GB and inviting others to edit a deck |
| [M53 The Android app without an account](milestones/m53.md) | Done | 4 | Make decks and moments that live on the phone alone, with photographs and widgets, and bring them along when you sign in later |
| [M54 Backups on Cloudflare](milestones/m54.md) | Done | 1 | A daily copy of the live Worker's database and photographs in a second bucket, and going back to an earlier time |
| [M55 Open source](milestones/m55.md) | In progress | 3 | The server and the web in a public repository with a clean history, the Android app and our own setup in a private one |

<!-- milestones:end -->
