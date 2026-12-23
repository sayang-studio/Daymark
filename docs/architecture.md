# Architecture

How Daymark's pieces fit together. The decisions behind them are in [`brief.md`](brief.md); what
Daymark must do is in [`spec.md`](spec.md). Parts marked _(planned)_ don't exist yet: their
milestone is in [`roadmap.md`](roadmap.md).

## Shape

```
              browser
                 â
   âââââââââââââââ´âââââââââââââââââââââââââââââââââââââââââââââââ
   â apps/server (Hono, one container)                          â
   â   /            landing page          (server-rendered)     â
   â   /countdown/*, /self-hosting  content pages (M13)         â
   â   /d/<slug>    public decks          (server-rendered,     â
   â                                       packages/presentation)â
   â   /d/<slug>/calendar.ics and /calendar/<id>.ics  (M17)     â
   â   /d/<slug>/<moment>, /d/<slug>[/<moment>]/card.jpg  (M15)  â
   â   /d/<slug>/manifest.webmanifest, icons, /deck-sw.js (M19) â
   â   /e/<slug>/<moment>, /embed.js  embedded countdowns (M14) â
   â   /app/*       management app        (apps/admin build)    â
   â   /api/*       JSON API + auth       (Better Auth)         â
   â   /robots.txt, /sitemap.xml, /llms.txt, icons, manifest    â
   ââââââââ¬âââââââââââââââââââââ¬âââââââââââââââââââââââââââââââââ
          â                    â
   packages/db            packages/storage
   SQLite (Drizzle)       a folder, or S3-compatible (RustFS, R2, S3)
```

## Packages and apps

| Folder                  | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Runs in                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `packages/core`         | Domain types and zod schemas (decks, events, images, themes, settings), display order, the visitor snapshot, the export format, time-zone-aware countdown math, iCalendar and calendar links (`calendar.ts`), deck templates (`templates.ts`), shared addresses and the words of a link preview (`share.ts`), what search engines are told of a deck its owner opened to them (`discover.ts`)                                                                                                                                                                                                                                                                                                           | everywhere             |
| `packages/db`           | Drizzle schema, migrations in `drizzle/`, member-scoped queries; SQLite through `better-sqlite3` (`/sqlite`) or a Durable Object (`/durable`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | server                 |
| `packages/storage`      | object stores (a folder, S3-compatible over signed `fetch`, or an R2 binding), resizing uploads with `sharp` (`/sharp`), video sizes and posters with `ffmpeg` (`/ffmpeg`) and the MP4 header reader (`video.ts`), and link preview cards: text as outlines from WOFF fonts (`font.ts`), the card's layout (`card.ts`), its backdrop as a PNG for Workers (`backdrop.ts`) and sharp's painter; the print kit's pages (`print.ts`) and PDF writer (`pdf.ts`)                                                                                                                                                                                                                                             | server                 |
| `packages/presentation` | the deck renderer (`renderDeck` on the server, `mountDeck` in the browser): full-screen sections, scroll snapping, Ken Burns slideshow, countdown in five layouts, route arc, arrival state, navigation, âAdd to calendarâ (`calendar.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                              | browser (and SSR)      |
| `apps/server`           | Hono app on Node: configuration from the environment, the JSON API, auth with Better Auth, public deck pages at `/d/<id or short link>` and their moments at `/d/<deck>/<moment>` with the deck script, their link preview cards (`cards.ts`), their calendar feed and `.ics` files and self-hosted fonts, the admin build, the landing page (its pictures in `landing/`), the content pages and their demo decks (`site.ts`, `content.ts`, `content-pages.ts`, `demos.ts`), its schema.org `Event`s for search engines (`discover.ts`), robots.txt, the sitemap and llms.txt, the icons, manifest and social card (in `icons/`), deck export and import, the MCP endpoint for AI assistants (`mcp.ts`) | Node (Docker), Workers |
| `apps/admin`            | the management app: React and Vite; sign-in, the guided first deck and templates, dashboard, deck editor with a live preview, share and access, the image library, instance settings with the people on the instance, invitations, password links, everyone's own account, export and import                                                                                                                                                                                                                                                                                                                                                                                                            | browser                |
| `apps/mobile`           | the Android app: Expo and React Native; decks kept on the phone without an account (M53), sign-in through the server's web page, decks and moments over the JSON API, a copy kept for reading offline, and two home screen widgets in Kotlin (`modules/widget`)                                                                                                                                                                                                                                                                                                                                                                                                                                         | Android                |
| `docker/`               | the Dockerfile, `compose.yml` (Daymark + RustFS), `.env.example` and the smoke test CI runs against the image; install, upgrade and backup are in [`self-hosting.md`](self-hosting.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | â                      |
| `e2e/`                  | Playwright tests in Chromium, Firefox and WebKit against the built server on a fresh data folder: sign-up, the first deck and templates, decks, real mouse drags, uploads, sharing and the gate, embeds on another origin, export and import, settings, axe, phone viewports and snapshots of the countdown layouts                                                                                                                                                                                                                                                                                                                                                                                     | CI, locally            |
| `legacy/`               | the old static page, a visual reference only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | â                      |

## Boundaries

- `packages/core` has no I/O: no database, network, DOM or `Date.now()` of its own; callers pass
  the current time in. Everything that must agree on server and browser (countdowns, the opening
  event, validation) lives here.
- `packages/presentation` imports `packages/core` and nothing from the admin app or server. It
  renders a deck from a plain JSON snapshot, so the same code serves public pages, previews in the
  editor and embeds (`embed.ts`, one moment as a small card for other websites).
- `apps/admin` and `apps/mobile` talk to the server only through `/api`; they never import
  `packages/db`.
- Storage keys, not URLs, are stored. Uploads live under `uploads/<owner id>/<random id>`, library
  images under `library/<random id>`, each as `<key>/<width>.webp`; the server serves them at
  `/media/<key>?w=<width>` from whichever store is configured. An upload that is a video's poster
  (M27) has the clip beside it as `<key>/<960|1920>.<mp4|webm>` (the longest side), served at
  `/media/<key>?f=<mp4|webm>&w=<size>` with byte ranges; the image row's `video` says which.
- A daily sweep (`sweepUploads`, M46; a timer on Node, the Durable Object's alarm on Workers)
  deletes an upload no image row, deck photograph or guest's photo points at once all its files
  are a week old; a disabled account's uploads answer 404 at `/media/`.

## Data model

The schemas live in `packages/core/src/schema.ts`; `packages/db` stores the same shapes. A deck holds its events in the order its editors chose, and each event its images in order.

- **User**: id, name, email, role (`admin` | `user`), disabled (Better Auth's `banned`), whether
  the email is confirmed, still to confirm or waiting for an admin's approval (M35), last
  sign-in. Better Auth keeps its sessions, password hashes (`accounts`) and verification tokens
  (password links, as hashes) in tables of its own beside it. The first account is the admin;
  single-owner mode never allows another.
- **Second step** (M31): `users.two_factor_enabled`; `two_factors` holds a person's
  authenticator-app secret (encrypted by Better Auth with a key from `DAYMARK_SECRET`) and their
  recovery codes (HMAC-SHA-256 hashes); `passkeys` holds each passkey's public key, credential id,
  name and counter; `sessions.second_step` marks a session that signed in with a passkey or was
  open when an admin started requiring a second step.
- **Invite**: a one-time link an admin made: the peppered hash of its token (M42), an optional email, the
  role it gives, who made it, when it runs out (seven days) and when it was used. A deck's
  owner makes one too (M23): then it also names the deck and the deck role it gives.
- **Deck member** (`deck_members`, M23): deck, user, role (`owner` | `editor` | `viewer`), the
  deck's place on that person's dashboard, and when they joined. People see the decks they are
  members of; `packages/db/src/members.ts` answers a user's role on a deck, and every deck, event,
  image and view query goes through it.
- **Deck**: id, owner (the person who made it: always one of its owner members, never removed),
  name, description, `slug` (short link or `null`), `enabled`,
  `showOnDashboard`, `access` (`private` | `link` | `password`), `hasPassword`, `discoverable`
  (M30, search engines may find it), `order` (`chronological` | `manual`), `afterDay` (`keep` | `hide` |
  `memories`, M26), `archived` (when, and whether its link still opens it, M26), `kioskSeconds`
  (how long a TV shows each moment, M36), theme choices, its own photographs (M44), `version`
  (M45, raised by every change to the deck itself; a change that names an older one is refused
  with 409 `stale` and the newer deck), events. The password hash lives only in the database, never in the shared schema.
- **Event**: id, `localDateTime` (`YYYY-MM-DDTHH:mm[:ss]`, its first time), `timeZone` (IANA),
  optional `repeat` (`every`: `year` | `month`, `startYear?`), optional `reveal`
  (`localDateTime` and `timeZone` of the time a covered moment opens, M25), eyebrow, headline, arrival text,
  optional route (`from`, `via?`, `to`), `visible`, theme choices, images, and `version`, raised
  by every save: a save based on an older version is refused (409 `stale`) with the newer one.
  Once its day is over a moment that happens once may have a `memory` (M26): a note and an album
  of up to 40 images, stored as `events.memory` (the note) and `images` rows marked `album`.
  Optional `programme` (M34, `events.programme`): `from` (`HH:mm`, the start of the day by
  default) and up to 30 items, each `id`, `time` (`HH:mm` on the moment's day, in its zone),
  `title`, optional `place`, `text` and `remind`.
- **Image**: id, source (`upload` or `library` with a storage key, or `url` with an https
  address), focus point (0â1 each way, centred by default), alt text, and for a photograph found
  through Unsplash or Pexels the photographer's credit (`credit`: provider, name, links).
- **Library collection** (M43): id, name (unique whatever its letter case), an optional short
  description, position in the library and an optional cover (one of its own images; without one
  the first stands in). Made before its images; renaming it renames it for all of them at once.
- **Library image**: id, storage key, its collection (`collection_id`, a foreign key that keeps a
  collection holding images from being deleted), position in it, alt text, focus point, width
  and height. Admins fill the library; every owner picks from it while that source is on. Moments
  point at an image's storage key, never at its collection.
- **Deck views**: per deck and UTC day (`YYYY-MM-DD`), how many times visitors opened it; one
  number and nothing about who (`deck_views`, M22). `/d/<ref>` adds one when the viewer isn't the
  member, got past any gate and doesn't name itself a crawler or link preview; the views go with a
  deleted deck and a copy starts at none.
- **Access token** (`api_tokens`, M29): owner, name, scope (`read` | `write`), the peppered hash
  of the token (M42), its first characters to recognise it by, when it runs out and when it was last used.
- **Webhook** (`webhooks`, M29): one per deck: its address, signing secret (sealed, M42), the time up to which
  arrived moments were sent (`checkedAt`), who set it (`setBy`: its calls keep that person's
  admin rights only while they are an owner of the deck) and the last call's time, status and error.
- **Reminder** (`reminders`, M24): a deck, optionally one moment, and either a member (`userId`:
  their choice for the deck, or for one moment, overriding it) or a visitor (an email address, or a
  push address with its two keys, the auth secret sealed (M42), and whether a mailed one is confirmed); the offsets, the local time
  and, for members, mail and push; and the time up to which reminders were sent (`checkedAt`). What a mail or push service couldn't
  take waits in `retry` for one more try.
- **Guest post** (`guest_posts`, M32): something a signed-in guest left on a moment (`kind`:
  `greeting`, or `photo` from M33 with its stored `photo` key and size), its deck, moment and
  writer, the text (a photo's line), its `status` (`pending` | `approved` | `hidden`) and who
  decided when. Deleting the deck, the moment or the writer's account deletes it (and a photo's
  files, unless approved for a deck that stays). **Reaction** (`reactions`, M32): one per person per moment (the
  moment and the person are its key), with its deck and when. The deck's own `guest_book` holds
  its switch and âShow greetings at onceâ; its `guest_photos` (M33) whether guests may add photos
  and on which moments (all when `moments` is null).
- **Report** (`reports`, M38): what is reported (`kind`: `deck`, `greeting` (M32), later `photo`) and
  its id, the deck it belongs to, who reported it, the reason and an optional note, when, and its
  status (`open` | `dismissed` | `actioned`, with who resolved it). One per person per item.
  A deck an admin acted on carries `moderation` (`unlisted` | `disabled`, when and the reasons);
  an admin's `report_summary_at` is null without the daily summary, or how far it has mailed.
- **Push device** (`push_devices`, M24): a member's browser that takes notifications: its push
  address and keys, the auth secret sealed (M42).
- **Instance settings**: registration (`open` | `approval` | `closed`) and the email domains that
  may join (M35), which image sources are on, default
  theme choices, whether `/` shows the landing page, whether search engines may index it, and
  whether admins see the update notice, the quotas (M38) and whether owners may open guest books
  (M32) and take photos from guests (M33). Deployment configuration stays in the environment.

**Themes** layer field by field: an event's choices over its deck's, over the instance's defaults,
over `DEFAULT_THEME` (the design canvas's look). A layer that picks one of the curated themes
(`preset`, from `packages/core/src/themes.ts`) first puts that theme's whole look in place, then
its own fields apply; the countdown layout, slide length and Ken Burns switch are not part of a
theme's look and fall through. The fonts themes may use are listed in
`packages/core/src/fonts.ts`; the build writes a stylesheet for each (`/fonts/<id>.css`), every
page links `fonts.css` (the default two) and a deck page links only the others its moments use.
The presentation sets a moment's theme as `--dm-*` custom properties on its section, and the
deck's header and controls take those of the moment on screen. **Presenting** a deck (`presentDeck`) leaves out
hidden events, sorts chronological decks by the time each event shows at `now`, picks the opening
event, resolves themes and drops images from sources an admin switched off; it carries nothing
about access. **After the day** (`packages/core/src/after.ts`, M26): a one-off moment's day is
over at the next midnight in its zone; then the deck's `afterDay` hides it, keeps it, or shows it
as a memory (â40 days agoâ, its note, its album's photographs first), and chronological decks put
such moments after the upcoming ones, newest first. A moment with a memory shows as one unless the
deck hides past moments. An archived deck whose link is closed answers visitors like a disabled
one (`opensToVisitors`). **Repeating** events (`packages/core/src/recurrence.ts`, free of zod for the
browser) show each time until the end of that day in their zone, then the next; a day a month
lacks falls on its last day, and a start year fills `{years}` in the event's text. **Reveals**
(`packages/core/src/reveal.ts`, M25): until its reveal a moment is presented covered, with only its
id, theme and the reveal's time under the placeholder âA surpriseâ, and it sorts by the reveal;
everything a visitor reaches (pages, cards, embeds, calendars, manifests, `/api/v1/next`) is built
from that, and the management API gives viewer-role members the same (`coverDeck`). Owners and
editors get the moment whole; the editor's preview uncovers it. **The day itself**
(`packages/core/src/programme.ts`, M34, free of zod): a moment's programme laid on the day it shows
at `now` (`eventProgramme`), on from its `from` time until the midnight after; the presented event
carries it with each item's instant (never for a covered moment or a memory), `renderDeck` and the
embed draw it as `data-state="day"`, and `browser.ts` moves ânowâ and ânextâ on by the clock,
laying the items on a repeating moment's next day when it rolls over. **Decks in search results**
(`packages/core/src/discover.ts`, M30): `isDiscoverable` needs the instance setting, the owner's
choice, a deck that isn't archived and an enabled deck shared by link; `indexedDeck` takes what the
sitemap and a deck's schema.org `Event`s show from the presented deck, leaving covered moments
out. There is no gallery listing decks together. `discoverableDecks` in `packages/db` is the one deck query without a membership check: it
returns only decks any visitor opens by their link anyway.

**Export** (`packages/core/src/export.ts`): a `deck.json` document with `format: "daymark.deck"`
and a `version`, beside an `images/` folder for uploaded and library images; external images stay
URLs. Ids and passwords are never exported. Every older version keeps importing (version 2 added
the countdown layout to themes, version 3 an event's repeat rule, version 4 a theme's preset and
tokens, version 5 memories, the deck's `afterDay`, a moment's reveal and photographs' credits,
version 6 a photograph's video with its stored sizes as files and the deck's `kioskSeconds`, version 7
a moment's `programme`, version 8 the deck's own photographs; archiving isn't exported). The file is a ZIP
(`packages/core/src/zip.ts`, written stored, read stored or deflated); `apps/server/src/transfer.ts`
exports the largest stored size of each photograph and imports them as the importer's uploads;
a video's files go back in as they are, so importing one needs no ffmpeg. An
imported deck keeps its short link only when it is free, and a password deck arrives private.

**Import (M39).** `packages/core/src/import.ts` reads an iCalendar file, a CSV of birthdays or
vCards into moments to choose from (`readImport`) and marks those a deck already holds
(`markDuplicates`); it caps the text and the entries and never follows a reference in the file.
`apps/server/src/import.ts` answers `POST /api/import/read` with that preview, keeping nothing, and
`POST /api/import` adds the ticked moments to a deck (`createEvents`, all or none) or makes a new
one. A calendar link is read once through the webhooks' fetcher (`webhook-node.ts` on Node), with
no local addresses, every redirect checked again, ten seconds and 2 MB at most. Tokens can't reach
`/api/import`.

## Configuration

Deployment configuration comes from environment variables, validated with zod at start-up in
`apps/server`; runtime settings live in the database and are edited in the management app. Hosts
are never hard-coded: `DAYMARK_BASE_URL` names the public origin. The variables are in
`apps/server/src/config.ts`: `DAYMARK_BASE_URL`, `DAYMARK_DATA_DIR`, `PORT`, `HOST`,
`DAYMARK_MODE`, `DAYMARK_SECRET` (and `DAYMARK_OLD_SECRETS`, M42), `DAYMARK_TRUST_PROXY`, the optional first owner
(`DAYMARK_OWNER_EMAIL`, `DAYMARK_OWNER_PASSWORD`, `DAYMARK_OWNER_NAME`) and image storage:
`DAYMARK_STORAGE` (`folder`, the default, keeps images in `<data dir>/media`; `s3` uses a bucket)
with `DAYMARK_S3_ENDPOINT`, `DAYMARK_S3_BUCKET`, `DAYMARK_S3_REGION`, `DAYMARK_S3_ACCESS_KEY_ID`,
`DAYMARK_S3_SECRET_ACCESS_KEY` and `DAYMARK_S3_VIRTUAL_HOSTED`; and optional mail:
`DAYMARK_SMTP_HOST`, `DAYMARK_SMTP_PORT`, `DAYMARK_SMTP_SECURE`, `DAYMARK_SMTP_USER`,
`DAYMARK_SMTP_PASSWORD` and `DAYMARK_SMTP_FROM`; optional nightly backups: `DAYMARK_BACKUP_BUCKET`
with `DAYMARK_BACKUP_ENDPOINT`, `DAYMARK_BACKUP_ACCESS_KEY_ID`, `DAYMARK_BACKUP_SECRET_ACCESS_KEY`,
`DAYMARK_BACKUP_REGION`, `DAYMARK_BACKUP_VIRTUAL_HOSTED`, `DAYMARK_BACKUP_PREFIX`,
`DAYMARK_BACKUP_KEEP` and `DAYMARK_BACKUP_HOUR`; optional photo search: `DAYMARK_UNSPLASH_KEY`
and `DAYMARK_PEXELS_KEY`; `DAYMARK_FFMPEG`, the `ffmpeg` for video backgrounds or `off`; and
`DAYMARK_RELEASE`, the running release the
image sets. Each is described in
[`self-hosting.md`](self-hosting.md#configuration); an empty value counts as unset.

**Insights and operations (M22).** `/api/health` pings the database and reads a probe key from
storage (503 only when the database fails). Backups (`apps/server/src/backup.ts`) take a snapshot
handed to them (better-sqlite3's `serialize`, from `@daymark/db/sqlite`, so Node only), copy the
stored images through `ObjectStore`, and are scheduled from `main.ts`. The Worker (M54) backs up
from its alarm once a day with `cf-backup.ts`: an SQL dump of the Durable Object's database and an
incremental copy of the photographs into the `BACKUP` bucket, kept 30 days; a restore to an earlier
time uses the object's point-in-time recovery (`getBookmarkForTime`). `backup-api.ts` gives admins
both, under `/api/admin/backups`. The update notice (`update.ts`) reads GitHub's tags for Daymark only while the
`updateCheck` setting is on, at most daily, cached in memory.

**The one-time unlock (M52).** Limits come from `quotasFor` in `packages/core`, which gives an
unlocked account the unlock's room; `members.ts` refuses invitations to edit from someone who
isn't unlocked. `play.ts` asks Google Play whether a purchase token was paid, with a service
account's signed JWT and only `fetch` and WebCrypto, and lists refunds; `unlock-api.ts` records a
purchase once in the `purchases` table and locks an account again on a refund. Everything stays
off until the `unlock` setting is on and `DAYMARK_PLAY_*` is configured.

**API and integrations (M29).** `/api/v1` (`next.ts`) is the public, versioned API: what is next
in a deck as JSON, text or an e-ink PNG painted by `packages/storage/src/eink.ts`; `openapi.ts`
writes the OpenAPI document from the zod schemas and the `/api/docs` page. Webhooks (`webhooks.ts`)
are sent by `sendDueWebhooks`, which `main.ts` runs every 30 seconds and the Worker's Durable
Object runs from its alarm (set for the next moment due, `nextWebhookAt`); on Node the calls go through `webhook-node.ts`, which resolves the name and connects only to an address it checked; both find arrivals with
`arrivedBetween` from `packages/core/src/next.ts`.

**Home Assistant (M50).** The integration is Python, in a public repository of its own,
[`sayang-studio/daymark-home-assistant`](https://github.com/sayang-studio/daymark-home-assistant), over the same API with a read-only token: one coordinator reads `/api/decks` and `/api/v1/next` for all entities. Its
`moments.py` repeats the rules of `recurrence.ts`, `reveal.ts` and `calendar.ts` for the calendar,
so a change to those belongs there too. Its tests answer from recorded JSON, so a change to the API needs new recordings there.

**MCP endpoint (M41).** `/mcp` (`mcp.ts`) is a hand-written JSON-RPC handler for the Model
Context Protocol's Streamable HTTP transport: `initialize`, `ping`, `tools/list` and `tools/call`,
answered as plain JSON, with no session and no server-to-client stream, so it runs unchanged on Node
and in the Durable Object. It is off until the `mcp` instance setting is on, takes only an access
token (`tokens.ts`), allows one person 120 calls a minute (in memory), and offers a read token only
the read tools. Each tool sends a request into the app itself (`app.fetch`) with the caller's
token, so membership, roles, covered moments, quotas and scopes are the API's own; the share tool
draws its QR code with `uqr` into `grayPng`.

**Reminders (M24).** `packages/core/src/reminders.ts` works out which reminders fall between two
instants (`remindersBetween`, `nextReminder`) from each moment's `localDateTime`, `timeZone` and
repeat, and words them. `apps/server/src/reminders.ts` has the members' and visitors' routes, the
signed `/r/<id>.<mac>` pages and `sendDueReminders`, which runs right after the webhooks on the same
30-second timer and Durable Object alarm (`nextReminderAt` joins `nextWebhookAt`). Push is
encrypted and signed in `push.ts` with Web Crypto and sent only to the browsers' push services; the
VAPID keys live in `<data dir>/vapid.json` (`vapid-node.ts`) or the Durable Object's storage. In
the browser the bell and its sheet are `packages/presentation/src/remind.ts` and
`remind-browser.ts`, and `/deck-sw.js` shows the notifications; the management app subscribes
through the same worker (`apps/admin/src/push.ts`).

Photo search (`photos.ts`) calls Unsplash and
Pexels only when their keys are set, and is offered to the editor through `/api/instance`.

## Authentication

Better Auth answers `/api/auth/*` (sign-up, sign-in, sign-out, sessions, password changes and
password links); its admin plugin's own endpoints (`/api/auth/admin/*`) stay closed. Sessions are
`daymark.*` cookies on the one origin, so the API refuses unsafe requests whose `Origin` is another
site, and takes only JSON bodies. Every other `/api` route reads the session and passes the
user's id to the queries. A request may instead carry a personal access token
(`Authorization: Bearer dmk_â¦`, `tokens.ts`): it acts as its user, with their deck memberships and the role `user`, a
read token only GETs, it skips the Origin check (browsers never send it on their own), and it can't
reach the account, tokens, webhooks or a deck's members and invitations.

The Android app (`apps/server/src/app-sign-in.ts`, M49) signs in through the web: it opens
`/app/connect?challenge=…&state=…` in a Custom Tab, the signed-in person allows it, and
`POST /api/app/authorize` (a browser session only) answers a code for the app's S256 PKCE
challenge. The page sends the phone to `daymark://auth` (which another app could also register: the
verifier and the page's question are the guard), a constant and never an address from the
request, and `POST /api/app/token` swaps the code and verifier, once and within 5 minutes, for a
token. Codes (`app_codes`) and tokens (`api_tokens`, kind `app`) are stored hashed; a token acts
as a read-and-write access token, ends after 90 days without use, with a password reset, with a password change or sign-out that
ends other sessions, or by
`DELETE /api/app/session`, and shows under Access tokens. `/api/instance` says `appSignIn`, so the
app can tell a server too old for it. A server on the local network needs Android 17's own
permission (`ACCESS_LOCAL_NETWORK`, shown as “Nearby devices”) since the app targets SDK 37:
`apps/mobile/src/platform/network.ts` asks for it only then, never for a public
address. Without it, a server of one's own that doesn't answer brings up a note about that setting
(`src/screens/NetworkHint.tsx`).

Without an account (M53) the app keeps decks of its own in `phone/decks.json` and their
photographs in `phone/photos/` in its files, checked by the core schemas, as images with an
`upload` source whose key starts `phone/photos/` (drawn from `file://` there, never from a
server). `apps/mobile/src/state/phone.ts` answers the same deck calls as the API client, so the
store (`src/state/daymark.ts`) hands a change to one or the other by the deck. Moving a deck to an
account sends it as an export to `POST /api/decks/import`, which checks the account's quota and
undoes itself on failure; the phone deletes its copy only once the answer holds every moment and
photograph. Android's backup keeps `phone/` and never the sign-in key.

Shared decks (`apps/server/src/members.ts`, M23): `requireRole` answers 404 to someone who isn't
on the deck and 403 (`code: 'role'`) to a member whose role is too low. `/api/decks/<id>/members`
lists, invites by email (a one-time link bound to the address and mailed there, or without mail
returned to the owner; never a member straight away, and the same answer whoever has an account),
changes and removes members (anyone may remove themself, except the maker). One person has at most
30 invitations mailed in 24 hours, from all their decks (429, `code: 'inviter-mails'`; counted in
`invite_mails`: who and when, never to whom), an admin any number, and one address gets three (`code: 'invite-mails'`);
`/api/decks/<id>/invites` makes and withdraws one-time links; `/api/join/<token>` adds a signed-in
person, and `/api/invites/<token>` lets someone without an account make one for the deck. With mail
set up that account carries `mustConfirmEmail`, and `awaitingApproval` where registration asks for
approval and no admin made the link: the answer is then 202 with `confirm`, without a session.
A link that was mailed to the address leaves only the approval: 202 with `approval`. One person's
links send at most 30 confirmation mails a day (429, `code: 'link-mails'`); an admin's have no limit.
The account joins the deck when its address is confirmed (`emailConfirmed`); until then the link
stays on the deck's list, where an owner may withdraw it.

People (`apps/server/src/people.ts`): admins list, invite, disable, promote and delete people
through `/api/admin/*`, which answers 404 to anyone else and calls the admin plugin underneath;
`/api/invites/<token>` lets an invited visitor make their account; `/api/account/email` changes
one's own email with the current password. Password links are Better Auth's reset tokens, stored
hashed: an admin makes one for someone, or, with mail configured, people ask for one themselves.
An admin's link for someone else also clears their second step (`clearSecondStep`).

Passkeys and two-step sign-in (`auth.ts`, M31): Better Auth's `passkey` plugin (relying party: the
hostname of `DAYMARK_BASE_URL`) and `twoFactor` plugin answer `/api/auth/passkey/*` and
`/api/auth/two-factor/*`; Daymark's own `daymark-second-step` plugin hashes recovery codes and
marks passkey sessions. When the `secondStep` setting requires one and a person has neither an app
nor a passkey session, their session is pending: `/api` answers 403 (`code: 'second-step'`) to
everything but `/api/me` and `/api/account/sign-in` until they add one, and `/api/auth/*` to
everything but signing out, adding a first step and what acts on no session
(`SECOND_STEP_AUTH_OPEN` in `app.ts`).

Joining and other ways in (`auth.ts`, `join.ts`, `packages/db/src/sign-up.ts`, M35): Better Auth's
social providers (Google, Facebook, GitHub, from `config.providers`) and, with mail, its
`magicLink` plugin and email verification. Daymark's own routes in `app.ts` stand in front of
`/api/auth/sign-up/email`, `sign-in/social`, `link-social`, `sign-in/magic-link` and
`send-verification-email`: they check the bot guard and the email domains and fix where every
callback leads; `unlink-account` answers 404, and `/api/account/providers/<id>` unlinks instead.
A user carries `mustConfirmEmail` (joined by themselves or by a deck's link and not confirmed yet) and
`awaitingApproval`; the session-create hook refuses a session to either, so no way in skips them.
The account hooks drop a provider's tokens before they are stored. A provider or a link that
signs in an account with an authenticator app gets the same challenge as a password: the session
is taken back and the browser goes to `/app/sign-in?step=code`.
Callbacks come back to `${DAYMARK_BASE_URL}/api/auth/callback/<provider>`.
Mail goes through a `Mailer` (`mail.ts`); on Node it is SMTP through nodemailer (`smtp.ts`), on
Workers Cloudflare Email Sending through the `send_email` binding (`cf-mail.ts`).

**Guest book (M32).** `packages/core/src/guestbook.ts` has the reactions, the greeting's length
and the shapes the page and the editor read; `packages/db/src/guestbook.ts` the queue, reactions
and what the deck page shows a viewer. `apps/server/src/guestbook.ts` answers
`/d/<ref>/guestbook.json` behind the deck's own access, the session-only writes under
`/api/guestbook/<ref>/â¦` and the editor's queue under `/api/decks/<deck>/guestbook`.
`packages/presentation/src/guestbook.ts` draws the button and an empty sheet;
`guestbook-browser.ts` fills it, setting what people wrote as text. A reported greeting goes
through M38's queue (`/api/admin/reports/greeting/<id>`: dismiss, hide, or disable its writer).

**Photos from guests (M33).** `apps/server/src/guestphotos.ts` answers the upload page under
`/api/guest-photos/<ref>/<moment>` (session only, behind the deck's own access): it saves through
`imageSaver` into the deck maker's `uploads/` folder, checked against the maker's quota, and adds
a pending `photo` post. The editor's queue routes in `guestbook.ts` approve one into the moment's
images (`addGuestImage`, the memory's album once the day is over) and delete one with its files
(`removeFiles` in `media.ts`). `packages/presentation` draws âAdd photosâ in the header, pointed
at the moment in view by `guestbook-browser.ts`; the page itself is `apps/admin/src/pages/GuestPhotos.tsx`.

**Moderation and quotas (M38).** `packages/core/src/moderation.ts` has the report reasons, the
admins' actions and the quota check; `packages/db/src/moderation.ts` the reports, holds and the
summary marks. `apps/server/src/moderation.ts` has the signed-in report routes (`/api/reports`,
never a token), the admins' queue under `/api/admin/reports`, `quotaGuard` (usage from the
store's `sizes` of `uploads/<user>/` and the decks a person made, checked before a deck, upload or
import) and `sendReportSummaries`, which runs after the reminders on the same timer and alarm.
`quotaGuard` asks the account itself whether it is an admin's, since a token acts as an ordinary
person; a token, the Android app's included, may read `/api/account/usage` and nothing else under
the account.

## Security

The rules every milestone keeps (M42). How to report a vulnerability is in
[`SECURITY.md`](../SECURITY.md).

**Kept as a hash: what Daymark only compares.** It can't be turned back, even with the server's
key.

| What                                | How                                                                      | Where                        |
| ----------------------------------- | ------------------------------------------------------------------------ | ---------------------------- |
| Account passwords                   | scrypt (Better Auth's default)                                           | `accounts.password`          |
| Deck passwords                      | scrypt, 16-byte salt, compared in constant time                          | `access.ts`                  |
| Access tokens, invitation links     | HMAC-SHA-256 with a pepper derived from `DAYMARK_SECRET`, `h1:` in front | `secrets.ts` (`tokenHasher`) |
| Recovery codes (M31)                | HMAC-SHA-256 with a key derived from `DAYMARK_SECRET`                    | `auth.ts`                    |
| Password, sign-in and confirm links | SHA-256 (Better Auth's `storeIdentifier: 'hashed'`)                      | `verifications.identifier`   |

The tokens are 192 bits or more of randomness, so a fast keyed hash is enough; the pepper means a
copy of the database alone can't even test a guess. Hashes stored before M42 (plain SHA-256) and
under an older secret still match, and a token found by one is stored under the current pepper.

**Sealed: what Daymark must read back.** AES-256-GCM, a random 96-bit nonce per value, a key per
purpose derived from `DAYMARK_SECRET` with HKDF-SHA-256 (the purpose is also the associated data,
so a value can't be opened as another), stored as `dmk1.<key id>.<nonce>.<ciphertext>`. The key id
is eight hex characters derived from the secret. `secrets.ts` does it with WebCrypto, the same on
Node and Workers; `packages/db` only stores the strings.

| What                                | Purpose          | Where                                    |
| ----------------------------------- | ---------------- | ---------------------------------------- |
| A webhook's signing secret          | `webhook-secret` | `webhooks.secret`                        |
| A browser's push auth secret        | `push-auth`      | `push_devices.auth`, `reminders.auth`    |
| An authenticator app's secret (M31) | Better Auth's    | `two_factors.secret`, XChaCha20-Poly1305 |

Every start (`main.ts`, and `start()` in `worker.ts`) runs `sealStoredSecrets` after the
migrations: it seals values stored as they are (from before M42) and seals again those under an
older key; a value no key opens is counted and left alone. The columns stay text, so no SQL
migration was needed. A new secret goes into `DAYMARK_SECRET` with the old one in
`DAYMARK_OLD_SECRETS` (comma-separated, newest first) until the next start has sealed everything
again. On Workers, a secret the Durable Object made before `DAYMARK_SECRET` was set counts as an
older one by itself. Not sealed: a push address (a capability URL with a unique index, useless
without the keys) and the p256dh public key. Export files carry none of these.

**Sessions and cookies.** Better Auth's session cookie (`daymark.session_token`) is HTTP-only,
`SameSite=Lax`, `Secure` with a `__Secure-` prefix over HTTPS, and signed with `DAYMARK_SECRET`;
sessions last seven days, are refreshed daily and end on a password reset (and on a change, when
the person asks). A deck's unlock cookie is HTTP-only, `Lax`, `Secure` over HTTPS and scoped to
the deck's path.

**Headers.** Every answer has `X-Content-Type-Options`, `Referrer-Policy: same-origin`, HSTS,
`X-Frame-Options: SAMEORIGIN` (not on an embed, nor on the kiosk of a deck shared by link) and a `Permissions-Policy` turning off the camera,
microphone, location, payment and device access. Every HTML page has a content policy: the
public pages' `PAGE_CSP` (own scripts only, `frame-ancestors 'self'`), the embed's `EMBED_CSP`
(framed by any site; also sent by the kiosk of an enabled deck shared by link), the management app's `ADMIN_CSP` (also `blob:` previews and the push
worker) and for JSON `default-src 'none'; frame-ancestors 'none'`. No route sends CORS headers.
Changes through `/api` with a cookie must come from Daymark's own origin.

**Rate limits.** Better Auth limits sign-in, sign-up, password links, magic links, confirmation
mail and the second step per address. `limits.ts` limits `/api` per address before sign-in (all
requests; invitation links tighter) and per person or token after (all requests; uploads and
imports, webhook tests, photo search, reports, invitations, joining and new tokens tighter).
Routes keep their own narrower limits: a deck's password, greetings, guests' photos, visitors'
reminders, the MCP endpoint. An IPv6 visitor counts by their /64 (`addressKey` in `access.ts`), as
in Better Auth. Invitations, reminder
confirmations, password links, sign-in links and repeated confirmation links are also capped per
address they go to; a changed address per account; the mail a sign-up sends only per visitor. All are fixed windows.
What `attemptLimiters` (`access.ts`) counts is in the database, table `attempts`, so a restart or a
Durable Object that slept gives none back: tries at a deck's or an account's password, visitors'
reminders, and every cap on mail. A row is a count and when its window ends, under an HMAC-SHA-256 of
what is counted (the tokens' pepper), never the address itself; one statement checks and raises it,
and rows whose window has ended go when the next one is counted. The deck invitations one person has
mailed are in `invite_mails`. The rest, `limits.ts` and Better Auth's, stays in memory: one server's,
or the one Durable Object's on Workers, where Cloudflare may drop it when nobody has used the site
for a minute or two. A stranger can still use up an address's password links for the hour, but each
one was sent there and works for a day.

**Fetching addresses.** The server fetches an address someone gave only for a webhook and a
calendar link: `http(s)` only, no credentials, no names or addresses on a private network
(checked again on each redirect, at most three for a calendar, none for a webhook), and on Node
`webhook-node.ts` connects to the address it checked. Push goes only to known push services,
photo search only to Unsplash's and Pexels' APIs, the update check only to GitHub; cards and
prints never fetch.

**Logs and errors.** An unexpected error is logged as its kind, message and stack, without a
failed query's parameters (`log.ts`); a mail failure as its kind only, as the error may hold the
address. Visitors are told only that something went wrong. Secrets, tokens and passwords are
never logged or answered after they are first shown.

**Post-quantum, said plainly.** Everything Daymark does itself is symmetric with 256-bit keys:
AES-256-GCM, HMAC-SHA-256, HKDF-SHA-256, SHA-256 and scrypt, which a quantum computer weakens
(Grover) but doesn't break. Nothing weaker is used: no MD5, SHA-1 or short keys. Two exceptions
are fixed by their protocols: Web Push encrypts with `aes128gcm` and an ECDH P-256 key (RFC 8291),
and signs with ES256 (VAPID, RFC 8292); those change when the browsers' push services do.
Public-key cryptography otherwise sits outside Daymark: TLS belongs to the reverse proxy or
Cloudflare, which can negotiate hybrid X25519 with ML-KEM (see the self-hosting guide), and
passkeys use the signature algorithms browsers and authenticators support (ES256, RS256), which
aren't post-quantum yet; Daymark accepts what Better Auth's passkey plugin accepts and will take
ML-DSA when WebAuthn does.

## Deployment targets

- **Docker** (first): one image, `ghcr.io/sayang-studio/daymark`, published from version tags;
  `docker/compose.yml` with RustFS, volumes for the data folder and the images. See
  [`self-hosting.md`](self-hosting.md).
  **Link previews** (`apps/server/src/cards.ts`): a deck page and a moment page carry `og:title`,
  `og:description` and `og:image` saying what and when (âFado night, in 42 daysâ). The image is
  `/d/<deck>/card.jpg` (the opening moment) or `/d/<deck>/<moment>/card.jpg`, addressed with
  `?v=<version>`, a hash of everything on the card. `cardInput` decides what a card shows (a neutral
  card for a password deck), a `CardRenderer` paints it (`sharpCardRenderer` on Node,
  `imagesCardRenderer` in `cf-images.ts` on Workers), and the server keeps the latest 48 painted
  cards by version. Visitors' caches keep a card for at most an hour, never past the moment's
  midnight.
  **On the Home Screen and offline** (M19, `apps/server/src/install.ts`,
  `packages/presentation/src/offline.ts`): each deck page links `/d/<deck>/manifest.webmanifest`
  and icons cut from its first photograph by an `IconRenderer` (`sharpIconRenderer`,
  `imagesIconRenderer`), kept as the latest 64. The service worker `/deck-sw.js` (scope `/d/`,
  built from `packages/presentation/src/sw.ts`) asks the server first and keeps a page only when it
  answers `X-Daymark-Offline: keep`; the rules are in `docs/brief.md`.
  **On a TV or a wall** (M36): `/d/<deck>?kiosk` is the deck page drawn with `renderDeck`'s
  `kiosk` option (no controls, larger type inside a 5% safe area) and enhanced by
  `packages/presentation/src/kiosk.ts` (the pace, a remote's keys, the wake lock, a few pixels of
  drift, the Offline and Paused notes). It asks `/d/<deck>/kiosk.json` (`apps/server/src/kiosk.ts`,
  a hash of the deck and the instance settings) every three minutes and reloads when the answer
  changes or is a 404, and once a day. Access is `deckAccess`, as for the deck page.
  **Print** (M37, `apps/server/src/print.ts`): `GET /api/decks/<id>/print.pdf` (and `print.svg`,
  the first page for the preview) with `kind=poster|cards|advent`, `size=a4|a3`, `moment` and
  `days=1`, for owners and editors. `printInput` builds what is printed from `presentDeck`, so a
  covered moment prints as its cover; `layoutPrint` (`packages/storage/src/print.ts`) lays the
  pages out with words as outlines and QR codes from `uqr`, and `pdfDocument` (`pdf.ts`) writes
  them. A poster's photograph is cut to its box by a `PhotoCutter` (`sharpPhotoCutter`,
  `imagesPhotoCutter`); without one it prints the theme's gradient.

  **Embeds** (M14): `/e/<deck>/<moment>?size=card|banner|square&style=dark|light` renders one
  moment with `renderEmbed` (`packages/presentation/src/embed.ts`) into a page made for an iframe;
  the deck script (`mountAll`) keeps its countdown running. `/embed.js` (`embed-script.ts`) turns
  `<div data-daymark="<deck>/<moment>">` placeholders into those iframes, sized by aspect ratio.
  Both, and the kiosk of an enabled deck shared by link, are the only addresses other sites may
  frame or load (the header middleware in `app.ts`, which the deck route tells about a kiosk);
  an embed answers every request as a visitor's, so it is cached publicly for five minutes.

- **Cloudflare Workers** (optional): `apps/server/src/worker.ts` with `cloudflare.config.ts`, deployed with Cloudflare's `cf` CLI. Static
  files come from the assets binding; every other request goes to one Durable Object, which opens
  its own SQLite through `@daymark/db/durable` (migrations bundled into
  `packages/db/src/bundled-migrations.ts`) and runs the same Hono app. Photographs are in R2
  (`r2Store`) and resized by the Images binding (`cf-images.ts`); videos, when the optional Media
  Transformations binding is added, are made by it (`cf-media.ts`, MP4 only). See
  [`self-hosting.md`](self-hosting.md#cloudflare-workers).
