# Architecture

How Daymark's pieces fit together. The decisions behind them are in [`brief.md`](brief.md); what
Daymark must do is in [`spec.md`](spec.md). Parts marked _(planned)_ don't exist yet: their
milestone is in [`roadmap.md`](roadmap.md).

## Shape

```
              browser
                 │
   ┌─────────────┴──────────────────────────────────────────────┐
   │ apps/server (Hono, one container)                          │
   │   /            landing page          (server-rendered)     │
   │   /d/<slug>    public decks          (server-rendered,     │
   │                                       packages/presentation)│
   │   /app/*       management app        (apps/admin build)    │
   │   /api/*       JSON API + auth       (Better Auth)         │
   └──────┬────────────────────┬────────────────────────────────┘
          │                    │
   packages/db            packages/storage
   SQLite (Drizzle)       S3-compatible (MinIO, R2, S3)
```

## Packages and apps

| Folder                  | What it holds                                                                                                                                  | Runs in           |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| `packages/core`         | Domain types and zod schemas (decks, events, routes, settings, the export format), time-zone-aware countdown math, which event a deck opens on | everywhere        |
| `packages/db`           | _(planned, M2)_ Drizzle schema, migrations, queries; SQLite on Node, D1 later                                                                  | server            |
| `packages/storage`      | _(planned, M6)_ image sources behind one interface: uploads (S3 API), the admin's library, external URLs; resizing                             | server            |
| `packages/presentation` | _(planned, M4)_ the deck renderer: full-screen sections, scroll snapping, Ken Burns slideshow, countdown, route arc, arrival state, navigation | browser (and SSR) |
| `apps/server`           | _(planned, M2)_ Hono app: API, auth, public deck pages, landing page, serving the admin build; configuration from the environment              | Node (Docker)     |
| `apps/admin`            | _(planned, M5)_ the management app: React and Vite; dashboard, deck editor, share and access, settings                                         | browser           |
| `docker/`               | _(planned, M8)_ Dockerfile, `compose.yml` (Daymark + MinIO), backup and upgrade notes                                                          | —                 |
| `legacy/`               | the old static page, a visual reference only                                                                                                   | —                 |

## Boundaries

- `packages/core` has no I/O: no database, network, DOM or `Date.now()` of its own; callers pass
  the current time in. Everything that must agree on server and browser (countdowns, the opening
  event, validation) lives here.
- `packages/presentation` imports `packages/core` and nothing from the admin app or server. It
  renders a deck from a plain JSON snapshot, so the same code serves public pages, previews in the
  editor and, later, embeds.
- `apps/admin` talks to the server only through `/api`; it never imports `packages/db`.
- Storage keys, not URLs, are stored; the server turns a key into a URL for the configured
  storage.

## Data model (first cut, settled in M1)

- **User**: id, name, email, role (`owner` | `admin` | `user`).
- **Deck**: id, owner, name, description, slug (short link, optional), position, enabled,
  `showOnDashboard`, access (`private` | `link` | `password`), password hash, theme settings.
- **Event**: id, deck, position, `localDateTime` (`YYYY-MM-DDTHH:mm`), `timeZone` (IANA), eyebrow,
  headline, arrival text, optional route (`from`, `via?`, `to`), visible, presentation settings.
- **Image**: id, event, position, source (`upload` | `library` | `url`), key or URL, focal point.
- **Settings**: the instance's configuration that can change at runtime (registration, image
  sources, defaults); deployment configuration stays in the environment.

## Configuration

Deployment configuration comes from environment variables, validated with zod at start-up in
`apps/server`; runtime settings live in the database and are edited in the management app. Hosts
are never hard-coded: `DAYMARK_BASE_URL` names the public origin.

## Deployment targets

- **Docker** (first): one image, `compose.yml` with MinIO, volumes for the SQLite file and object
  storage.
- **Cloudflare Workers** (later, optional): a second entry file, the D1 driver for Drizzle and R2
  through the same S3 API; images resized in the browser or by Cloudflare Images instead of
  `sharp`.
