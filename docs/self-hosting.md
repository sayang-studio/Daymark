# Self-hosting

Daymark runs as one container. The image holds the server, the management app and the deck
renderer; it keeps its SQLite database and secret in `/data` and its images either there or in an
S3-compatible bucket. The image is `ghcr.io/sayang-studio/daymark`, published for `linux/amd64`
and `linux/arm64` from every release tag on `main`, once CI has passed on that commit and the
arm64 image has answered a smoke test. The Node base image and RustFS are pinned by tag and
digest, and Dependabot proposes their updates.

## Install with Docker Compose

[`docker/compose.yml`](../docker/compose.yml) runs Daymark beside [RustFS](https://rustfs.com),
an S3-compatible store for the images. Daymark creates its bucket on start, and RustFS is reachable
only from Daymark, not from the host.

```bash
git clone https://github.com/sayang-studio/Daymark.git
cd Daymark/docker
cp .env.example .env
```

Edit `.env`: at least `DAYMARK_BASE_URL` (the address visitors will use) and the two storage keys,
which RustFS keeps from its first start. Then:

```bash
docker compose up -d
```

Open `DAYMARK_BASE_URL` (by default <http://localhost:3000>) and create the first account; it
becomes the admin. Or set `DAYMARK_OWNER_EMAIL` and `DAYMARK_OWNER_PASSWORD` in `.env` to have
it made on start. `docker compose up` with no `.env` at all also works, on the defaults, for a
try on your own machine.

`docker compose up --build` builds the image from your checkout instead of pulling it. Until the
published image's package is made public, that is the way to run it: a plain `up` that can't pull
the image builds it.

## Without Compose

The image alone keeps images in `/data/media`, so one volume holds everything:

```bash
docker run -d --name daymark -p 3000:3000 -v daymark-data:/data \
  -e DAYMARK_BASE_URL=https://daymark.example.com ghcr.io/sayang-studio/daymark:latest
```

Outside Docker, `pnpm install && pnpm build` and `node apps/server/dist/main.js` run the same
server on Node 24, with the data folder at `./data` unless `DAYMARK_DATA_DIR` says otherwise.

## Behind a reverse proxy

Daymark speaks plain HTTP on port 3000. Put a proxy that terminates TLS in front of it (Caddy,
Traefik, nginx), set `DAYMARK_BASE_URL` to the `https://` address and `DAYMARK_TRUST_PROXY=true`,
so the password gate and the API's rate limits count per visitor rather than per proxy; without
it, every visitor shares the proxy's address and its limits. Only turn that on when
the proxy is the only way in: Daymark then trusts the last `X-Forwarded-For` entry.

```
# Caddyfile
daymark.example.com {
	reverse_proxy localhost:3000
}
```

TLS is the proxy's: Daymark's own cryptography is symmetric and 256-bit, so the key exchange is
where post-quantum protection comes from. Caddy 2.10 and later and Cloudflare offer the hybrid
X25519MLKEM768 by default; for nginx, build against OpenSSL 3.5 or later and add
`ssl_ecdh_curve X25519MLKEM768:X25519;`. Check it in Chrome or Firefox: the connection's details
in the developer tools name `X25519MLKEM768` as the key exchange.

Embedded countdowns (`/e/…` and `/embed.js`) and the kiosk of a deck shared by link are the only
pages other websites may frame, so a
proxy that adds its own `X-Frame-Options` or `frame-ancestors` to every response breaks them:
leave those headers to Daymark. Browsers also refuse to let a public website frame an address on
a private network, so embeds work only once Daymark is reachable on a public address.

## Configuration

Everything comes from environment variables, checked at start: a mistake stops Daymark with the
reason. An empty value counts as unset. In Compose, set them in `docker/.env`; the storage
variables are set by `compose.yml` itself.

| Variable                           | Default                 | What it does                                                                                                                                                                                                    |
| ---------------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DAYMARK_BASE_URL`                 | `http://localhost:3000` | The public origin, used in links, QR codes and cookies. An origin only, no path.                                                                                                                                |
| `DAYMARK_DATA_DIR`                 | `./data` (`/data`)      | Where the database (`daymark.db`), the generated secret and, with folder storage, the images live.                                                                                                              |
| `PORT`                             | `3000`                  | The port Daymark listens on.                                                                                                                                                                                    |
| `HOST`                             | `0.0.0.0`               | The address Daymark listens on.                                                                                                                                                                                 |
| `DAYMARK_MODE`                     | `multi-user`            | `multi-user`: admins decide whether others may sign up. `single-owner`: one account, never a second.                                                                                                            |
| `DAYMARK_SECRET`                   | made on first start     | Signs sessions and unlock cookies and seals stored secrets; 32 characters or more. Unset, Daymark keeps one in `<data dir>/secret`. See [Change the secret](#change-the-secret).                                |
| `DAYMARK_OLD_SECRETS`              | none                    | Secrets used before `DAYMARK_SECRET`, comma-separated, newest first, while you change it.                                                                                                                       |
| `DAYMARK_TRUST_PROXY`              | `false`                 | Read the visitor's address from `X-Forwarded-For`; see above.                                                                                                                                                   |
| `DAYMARK_OWNER_EMAIL`              | none                    | With `DAYMARK_OWNER_PASSWORD` (10 characters or more): the first account, made on start when there is none yet.                                                                                                 |
| `DAYMARK_OWNER_NAME`               | `Owner`                 | That account's name.                                                                                                                                                                                            |
| `DAYMARK_STORAGE`                  | `folder`                | `folder` keeps images in `<data dir>/media`; `s3` uses a bucket and needs the four variables below.                                                                                                             |
| `DAYMARK_S3_ENDPOINT`              | none                    | The S3 service, such as `http://storage:9000` or `https://<account>.r2.cloudflarestorage.com`.                                                                                                                  |
| `DAYMARK_S3_BUCKET`                | none                    | The bucket. Daymark creates it on start when the keys may.                                                                                                                                                      |
| `DAYMARK_S3_ACCESS_KEY_ID`         | none                    | The access key.                                                                                                                                                                                                 |
| `DAYMARK_S3_SECRET_ACCESS_KEY`     | none                    | The secret key.                                                                                                                                                                                                 |
| `DAYMARK_S3_REGION`                | `us-east-1`             | The region the requests are signed for; `auto` for R2.                                                                                                                                                          |
| `DAYMARK_S3_VIRTUAL_HOSTED`        | `false`                 | `bucket.host` addresses instead of `host/bucket`; path-style services (RustFS, MinIO) want it off.                                                                                                              |
| `DAYMARK_SMTP_HOST`                | none                    | Optional mail server. Set, people may ask for a password link, join by themselves and sign in by link; unset, nothing is mailed.                                                                                |
| `DAYMARK_SMTP_PORT`                | `587`                   | Its port.                                                                                                                                                                                                       |
| `DAYMARK_SMTP_SECURE`              | `true` on port 465      | TLS from the first byte; otherwise STARTTLS when the server offers it.                                                                                                                                          |
| `DAYMARK_SMTP_USER`                | none                    | With `DAYMARK_SMTP_PASSWORD`: the account to send with, when the server wants one.                                                                                                                              |
| `DAYMARK_SMTP_FROM`                | none                    | Needed with a host: the sender, such as `Daymark <daymark@example.com>`.                                                                                                                                        |
| `DAYMARK_MAIL_FROM`                | `DAYMARK_SMTP_FROM`     | The sender for Cloudflare Email Sending on Workers; it must be an address on a domain set up there.                                                                                                             |
| `DAYMARK_PUSH_CONTACT`             | none                    | Optional: an email address the browsers' push services may write to about your notifications. Without it they get your address, which some refuse unless it is https; then set this or `DAYMARK_CONTACT_EMAIL`. |
| `DAYMARK_CONTACT_EMAIL`            | none                    | Optional: where people write about their data. The privacy policy at `/privacy` shows it; without it, it says to ask the admin.                                                                                 |
| `DAYMARK_PLAY_PACKAGE`             | none                    | Selling the one-time unlock in the Android app (M52): the app's package name. The landing page then links to it on Google Play. Needs the service account below.                                                |
| `DAYMARK_PLAY_PRODUCT`             | `unlock`                | The one-time product's id in Play Console.                                                                                                                                                                      |
| `DAYMARK_PLAY_SERVICE_ACCOUNT`     | none                    | A Google Cloud service account's JSON key with access to the app's orders; the server asks Google whether a purchase was paid. A secret.                                                                        |
| `DAYMARK_PLAY_CERTIFICATE`         | none                    | Only for an Android app you build for your address: its signing certificate's SHA-256, so `DAYMARK_PLAY_PACKAGE` may open your links (`/.well-known/assetlinks.json`). The one on Google Play needs none.       |
| `DAYMARK_BACKUP_BUCKET`            | none                    | Optional nightly backups to this S3-compatible bucket; needs the three variables below. Unset, none are made.                                                                                                   |
| `DAYMARK_BACKUP_ENDPOINT`          | none                    | The backup bucket's S3 service. Use another place than the images' own storage.                                                                                                                                 |
| `DAYMARK_BACKUP_ACCESS_KEY_ID`     | none                    | Its access key; the key needs to list, write and delete in the bucket.                                                                                                                                          |
| `DAYMARK_BACKUP_SECRET_ACCESS_KEY` | none                    | Its secret key.                                                                                                                                                                                                 |
| `DAYMARK_BACKUP_REGION`            | `us-east-1`             | The region the requests are signed for; `auto` for R2.                                                                                                                                                          |
| `DAYMARK_BACKUP_VIRTUAL_HOSTED`    | `false`                 | `bucket.host` addresses, as for the image storage.                                                                                                                                                              |
| `DAYMARK_BACKUP_PREFIX`            | `daymark-backups`       | The folder in the bucket the backups go into.                                                                                                                                                                   |
| `DAYMARK_BACKUP_KEEP`              | `7`                     | How many backups to keep; older ones are deleted after each new one.                                                                                                                                            |
| `DAYMARK_BACKUP_HOUR`              | `3`                     | The hour, in UTC, the backup is made every night.                                                                                                                                                               |
| `DAYMARK_UNSPLASH_KEY`             | none                    | Optional: an Unsplash access key, for photo search in the editor. Unset, Unsplash is never called.                                                                                                              |
| `DAYMARK_PEXELS_KEY`               | none                    | Optional: a Pexels API key, for photo search in the editor. Unset, Pexels is never called.                                                                                                                      |
| `DAYMARK_GOOGLE_CLIENT_ID`         | none                    | With `DAYMARK_GOOGLE_CLIENT_SECRET`: “Continue with Google” on the sign-in screen. See [Sign in with Google, Facebook or GitHub](#sign-in-with-google-facebook-or-github).                                      |
| `DAYMARK_FACEBOOK_APP_ID`          | none                    | With `DAYMARK_FACEBOOK_APP_SECRET`: “Continue with Facebook”.                                                                                                                                                   |
| `DAYMARK_GITHUB_CLIENT_ID`         | none                    | With `DAYMARK_GITHUB_CLIENT_SECRET`: “Continue with GitHub”.                                                                                                                                                    |
| `DAYMARK_PROVIDERS_OFF`            | none                    | Providers to leave out though their keys are set: `facebook`, or several with commas.                                                                                                                           |
| `DAYMARK_FFMPEG`                   | `ffmpeg`                | The `ffmpeg` that prepares video backgrounds, with `ffprobe` beside it; `off` turns video uploads off. The image has it.                                                                                        |
| `DAYMARK_RELEASE`                  | set by the image        | The release this build is, such as `v1.2.0`, for the update notice. A build from source leaves it unset.                                                                                                        |

`docker/.env.example` also has `DAYMARK_PORT` (the port on the host), `DAYMARK_VERSION` (the
image tag) and `STORAGE_ACCESS_KEY` and `STORAGE_SECRET_KEY` (the keys of the storage container).

Which image sources are on, registration, the landing page, search engines and the update notice
are settings in the management app, not variables.

## People and mail

Admins manage everyone in **Settings → People**: invite someone with a one-time link (seven days,
even while sign-up is off), make them an admin, disable them (they are signed out, can't sign in,
and their shared decks look missing until you enable them again) or delete them with their decks
and uploads. **Copy a new password link** there makes a link someone uses once, within a day, to
choose a new password. With mail set up, the list also points out accounts that work although
nobody confirmed their address. Everyone changes their own name, email and password under **Your account**
in the account menu, and may delete their account there, with its decks and uploads, after giving
their password; the only admin can't.

None of this needs mail. With `DAYMARK_SMTP_HOST` and `DAYMARK_SMTP_FROM` set, the sign-in screen
also offers **Forgot it?**, which mails such a link, and reminders go by mail as well. A new email
under **Your account** then takes effect only once the person opens a link sent to it, and someone
who isn't an admin can only pick an address in the sign-up domains, when the instance sets them.
To try mail
on your machine, run a mail catcher such as Mailpit and point `DAYMARK_SMTP_HOST` at it.

### Joining by oneself

Registration (in **Settings → Joining**) is **Invitation only** at first. With mail set up, an
admin may make it **Open** (anyone may make an account) or **With approval** (anyone may ask, and
an admin approves them in People), and may limit it to some email domains. Everyone who joins by
themselves confirms their address by a link in the mail before the account works, and so does
someone who makes an account from a deck's one-time link; an admin's invitations need no
confirmation. An account nobody confirmed within a week is deleted; the address can sign up again. A deck link made by someone who isn't an admin also keeps to the email domains and
the approval you set. An owner who adds someone to a deck by email sends them an invitation
they accept, whether or not they have an account, 30 a day at most unless they are an admin;
without mail the owner gets the link to send. Without mail, people join by invitation only. With mail, the sign-in screen
also offers **Email me a sign-in link**: a link that works once, for 15 minutes.

While registration is **Open** with no list of email domains, the image library can be read without
an account (`GET /api/library`), so the Android app can use its pictures for decks kept on the
phone. Keep only pictures there that anyone may see. With **Invitation only**, **With approval** or
a list of domains, the library's list asks for a sign-in, and so it does with the library switched
off under **Settings → Photographs**. A single picture opens for anyone who has its address, as every
stored image does.

Where a provider or sign-in links are on, the password waits behind **Use a password instead**;
it works as before.

### Sign in with Google, Facebook or GitHub

Each provider shows on the sign-in screen only when both its keys are set. Make an OAuth app with
the provider and give it this callback address, with your own `DAYMARK_BASE_URL`:

- Google (Google Cloud console → Credentials → OAuth client ID, a web application):
  `https://daymark.example.com/api/auth/callback/google`
- Facebook (Meta for Developers → an app with Facebook Login, asking for `email`):
  `https://daymark.example.com/api/auth/callback/facebook`
- GitHub (Settings → Developer settings → OAuth Apps):
  `https://daymark.example.com/api/auth/callback/github`

Someone who signs in with a provider makes an account only where registration allows it, and
joins an existing account only when both have confirmed the same address; people connect and
disconnect providers under **Your account → Signing in**. An account made this way, or by a
sign-in link, has no password. Daymark keeps no tokens from the provider. A required second step
still follows.

To pause a provider without deleting its keys, for example while Meta reviews your app, name it in
`DAYMARK_PROVIDERS_OFF`. Accounts connected to it stay connected but can't sign in with it
meanwhile, so make sure those people have another way in.

Google and Meta ask for a privacy policy before an app may sign in anyone: give them
`https://daymark.example.com/privacy`, which every Daymark serves, and for Meta's data deletion
instructions `https://daymark.example.com/privacy#delete`. Set `DAYMARK_CONTACT_EMAIL` so the page
gives an address to write to.

### Passkeys and two-step sign-in

Under **Your account → Signing in** everyone may add passkeys and turn on a code from an
authenticator app, with ten recovery codes shown once. In **Settings → Second step** an admin may
require a second step for admins or for everyone; people without one are asked to add it after
their next sign-in. Someone who lost their phone signs in with a recovery code, or an admin makes
them a password link, which also turns off their app and removes their passkeys.

Passkeys belong to the hostname in `DAYMARK_BASE_URL`: they need HTTPS (or `localhost`), stop
working if you move Daymark to another hostname, and can't be used on a bare IP address. Changing
`DAYMARK_SECRET` also makes the authenticator apps and recovery codes stop working, even with the
old one in `DAYMARK_OLD_SECRETS`; people then need a password link. An admin's own password link leaves their second step alone, so on a
Daymark with one admin, keep the recovery codes somewhere safe: they are that admin's way back in.
Personal access tokens made before a second step was required keep working.

### Locked out

Without mail there is no password link, and an admin who lost both their phone and their recovery
codes has no other admin to clear it. Whoever runs the server can, with a command beside it:

```sh
docker compose exec daymark node dist/main.js reset-password ana@example.com
docker compose exec daymark node dist/main.js clear-second-step ana@example.com
```

`reset-password` prints a new password, once, and ends that person's sessions; they sign in with
it and change it under **Your account**. It also gives a password to an account made without one.
`clear-second-step` removes their authenticator app and passkeys, as an admin's password link
does. Without Docker, run the same from the server's folder (`node dist/main.js …`) with its
environment. On Cloudflare Workers there is no command line: an admin clears a second step in
**People**, and a password needs mail.

### Change the secret

`DAYMARK_SECRET` signs sessions and seals what Daymark keeps and must read back: webhook secrets
and browsers' push secrets (AES-256-GCM, with keys derived from it). Tokens and invitation links
are kept as hashes peppered with it. To change it, for example after a leak:

1. Set the new secret in `DAYMARK_SECRET` and the old one in `DAYMARK_OLD_SECRETS` (with Compose,
   in `.env`; without a `DAYMARK_SECRET` before, the old one is in `<data dir>/secret`).
2. Restart. Daymark seals every stored secret again with the new one and logs how many; webhook
   receivers keep their secret. Everyone is signed out.
3. Leave the old secret there for as long as access tokens and invitation links made before
   should keep working: each is moved to the new secret when it is next used. Then remove it.

A secret Daymark made in `<data dir>/secret` before you set `DAYMARK_SECRET` keeps working by
itself. Once a version with M42 has started, don't go back to an older one: it can't read the
sealed secrets. A secret Daymark can no longer open is logged at start (`… sealed under a secret Daymark no
longer has`); the webhook then reports that its owner should make a new secret in deck settings,
and a browser's reminders stop until it subscribes again.

## Reminders

Every member of a deck chooses their own reminders in **Deck settings** (a month, a week, a day
before or on the day, at a time in each moment's zone) and may change them for one moment in the
editor. Visitors of a deck shared by link get a bell: notifications on their device without an
account, or mail when mail is set up, which they confirm first. Every reminder has a link to stop
it, and Daymark forgets a visitor once they stop, after the last reminder, or when the deck is no
longer shared by link.

Notifications are sent by Daymark itself to the browsers' own push services (Google, Mozilla, Apple
and Microsoft), so the server needs to reach them over HTTPS; nothing else is called. The keys that
sign them are made on first start in `<data dir>/vapid.json`: keep it with the database, or
everyone's notifications stop after a restore. They need the public address on HTTPS
(`DAYMARK_BASE_URL`). On an iPhone or iPad, notifications work only once the deck is added to the
Home Screen.

## Guest books

An admin may let owners open a **guest book** on their decks (**Settings → Guests**, off by
default). Owners then switch it on in **Deck settings**: people signed in to this Daymark who can
open the deck react to a moment and leave a short greeting, and visitors who aren't signed in see
the approved greetings and a link to sign in. Greetings wait until an owner or editor approves
them in the editor, unless the deck shows them at once. Switching either off closes every guest
book at once; nothing is deleted. Visitors who aren't members may report a greeting; it joins the
Reports queue, where an admin hides it or disables its writer. Accounts come from your usual
joining rules: with registration closed, invite people or give them a deck's one-time link
(with mail set up, they confirm their address first).

## Photos from guests

An admin may also let owners ask for **photos from guests** (**Settings → Guests**, off by
default). Owners switch it on in **Deck settings**, for every moment or chosen ones; the deck then
shows **Add photos**, which leads people signed in to this Daymark to an upload page for the moment
in view. Each photo is resized like an owner's, keeps no location or camera details, counts
against the deck owner's storage and quota, and waits until an owner or editor approves it in the
editor's guest book panel, where it joins the moment (or its memory's album). Rejected and deleted
photos, and those on a deleted deck or moment, are deleted from storage.

## Search engines

A new instance keeps search engines out: `/robots.txt` disallows everything, there is no
`/sitemap.xml`, and the landing page says `noindex`. To let your landing page be found, turn on
**Settings → Front page → Search engines**; robots.txt then allows the landing page and the
content pages (the use cases under `/countdown/` and `/self-hosting`), points to the sitemap that
lists them, and `/llms.txt` describes Daymark for AI assistants, all built from
`DAYMARK_BASE_URL`. Shared decks stay out of search results either
way: they answer `noindex` whatever their access, unless their owner lets search engines find them.

**Settings → Front page → Decks in search results** (off by default) lets owners open a deck
shared by link to search engines, from **Share and access → Let search engines find this deck**.
Such a deck drops `noindex` and gets schema.org `Event`s for its moments to come, and robots.txt
and the sitemap open for those decks only, whatever the landing page's setting. Covered surprises
never show there. Daymark has no public gallery: it never lists strangers' decks together. Turning
the setting off takes every deck out of search results at once.

## Health, views and updates

`/api/health` answers without signing in, for uptime monitors and the image's own health check:

```json
{ "status": "ok", "database": "ok", "storage": "ok" }
```

`storage` is `error` when the images' folder or bucket doesn't answer within three seconds; then
`status` is `degraded` and the answer is still 200, since Daymark keeps serving decks. Only a
database that fails gives `"status": "error"` and HTTP 503. Point a monitor at the JSON if you want
to hear about storage too.

Each deck counts its views: one per page load by someone other than its owner, kept as a total per
day (UTC) and nothing else. No address, cookie or browser is stored, and link previews and
crawlers that say who they are don't count. Owners see the last 30 days on their dashboard cards
and per day in a deck's settings.

Admins can turn on **Settings → Updates → Tell me about new versions**. Then, at most once a day
and only when an admin opens the settings, Daymark asks GitHub's API for Daymark's release tags
(sending nothing about the instance) and says when one is newer than `DAYMARK_RELEASE`. It is off
by default, so a fresh install calls no outside service.

## API, dashboards and webhooks

Daymark's API is described at `/api/docs` on your instance, with the OpenAPI document at
`/api/openapi.json`. Scripts sign in with a **personal access token** made under **Your account →
Access tokens**: give it a name, read-only or read-and-write access and an expiry, copy it (it is
shown once) and send it as `Authorization: Bearer dmk_…`. A token sees the decks you are a member of, with
your role on each, and can be revoked there at any time.

`/api/v1/next?deck=<id>` says what is next in a deck and how long until it, as JSON, plain text
(`next.txt`) or a greyscale picture for e-ink frames (`next.png?width=800&height=480`). A deck
shared by link answers without a token; any other deck needs a member's token. Without `deck`, it
answers with the next moment across every deck the token's person is a member of. `/api/v1` only grows; a
breaking change would come as `/api/v2` beside it. `/api/docs` has a REST sensor for
Home Assistant and the code to check a webhook's signature.

**Home Assistant** has an integration of its own, in
[github.com/sayang-studio/daymark-home-assistant](https://github.com/sayang-studio/daymark-home-assistant): add that address in the
Marketplace (HACS before Home Assistant 2026.11) as a custom repository of type Integration, download Daymark, restart Home Assistant, and add Daymark with your server's address and a read-only token. Each deck gets its next moment, the days
left, a calendar and a picture. For the whole deck on a dashboard, put the kiosk link below in a Webpage card;
this works for a deck shared by link. A private or password deck's kiosk can't be framed: open it
in the tablet's or TV's own browser instead.

To keep a deck on a **TV or a tablet on the wall**, open its kiosk link, `/d/<deck>?kiosk` (Share and
access → On a TV or a wall): full screen, no buttons, and it moves to the next moment by itself at
the pace chosen there. Arrow keys and a TV remote move between moments, OK or Play pauses. It keeps
the screen awake where the browser allows it, keeps counting offline, and reloads once a day and
within a few minutes of a change to the deck. A private deck shows only where a member is signed
in; a password deck asks for its password once.

A deck can call a **webhook** when one of its moments arrives: set the address in the deck's
settings, where its signing secret is shown. Each call is a JSON `POST` with a
`Daymark-Signature` header to check against that secret; **Send a test** sends one now. A call that
fails is tried once more, and moments that arrived while Daymark was stopped for more than a day
are skipped. Only admins may use an address on the local network, such as a Home Assistant on
`192.168.x.x`.

## The Android app

Daymark for Android works with your own server: choose **Use your own server** before signing in
and enter its address. It needs a server with M49 or later and nothing to configure. The app
signs in through your server's own sign-in page, so every way in you offer works. Use https: plain
http is accepted only for addresses on the local network (`http://192.168.1.20:3000`,
`http://daymark.local`), because the app's key then travels unencrypted. `DAYMARK_BASE_URL` must be
the address the phone uses. Each phone shows under **Your account → Access tokens**, where it can be
signed out.

## AI assistants (MCP)

Daymark can speak the Model Context Protocol at `/mcp`, so Claude Code, Claude Desktop and other
MCP clients can read and edit decks: “what's next?”, “add Mum's birthday on 3 March in
Copenhagen”, “give me the share link”. It is **off by default**; an admin switches it on under
**Settings → AI assistants**. While it is off, `/mcp` answers 404.

It signs in only with a personal access token (above), sent as `Authorization: Bearer dmk_…`;
there is no OAuth sign-in, so clients that only connect through OAuth (such as web connectors)
can't use it. A read-only token gets the read tools only. Each tool acts as the API does for the
token's person: their decks and roles, surprises kept covered for viewers, never an admin's
rights. One person may make 120 calls a minute. Once it is on, **Your account → Use with
Claude** sets up Claude Code or Claude Desktop: it makes a token and shows what to paste, with the
address from `DAYMARK_BASE_URL`:

```bash
claude mcp add --transport http daymark https://days.example.com/mcp --header "Authorization: Bearer dmk_…"
```

The tools: `list_decks`, `get_deck` (with the deck's photographs and each moment's, by position),
`whats_next`, `share_link` (with a QR code), `list_library` (the image library's collections and
keys), `search_photos` (with a photo provider's key) and, for read-and-write tokens, `create_deck`,
`edit_deck` (name, description, theme and pace, moment order, what visitors see after the day, and
who opens it; owners only for that, and a password can be removed, never set, from an assistant),
`add_moment`, `edit_moment`, `move_moment`, `delete_moment`, and `add_photo` (by https address or
library key), `move_photo`, `edit_photo` (alt text, focus point) and `remove_photo`, on a moment or
on the deck's own photographs. The photo tools send the version they read, so a Deck settings save
at the same moment can't drop a photograph: one of the two is refused and tried again.

Claude Desktop starts only local servers from its config file, so the panel's snippet bridges with
`npx mcp-remote` (which needs Node.js on that computer). The endpoint works offline and on
Cloudflare Workers alike.

## Photo search

With `DAYMARK_UNSPLASH_KEY` or `DAYMARK_PEXELS_KEY` set, and **Settings → Photographs → Links to photographs** on, the editor offers **Search photographs**. Chosen photographs stay at the provider's
address and the moment credits the photographer, as both providers require. Get a key from
[Unsplash's developer pages](https://unsplash.com/developers) or
[Pexels's API page](https://www.pexels.com/api/); an Unsplash app in demo mode allows 50 searches an
hour, so apply for production access for a busy instance. Without a key nothing is shown and
nothing is called.

## Video backgrounds

A moment can move: in the editor, **Add a video or Live Photo** takes a clip of up to 20 seconds
and 50 MB (MP4, MOV or WebM), or a Live Photo's photo and video chosen together. Daymark makes
H.264 MP4 and VP9 WebM copies at two sizes without sound or metadata, and a still to show first;
visitors who prefer less motion or save data see only the still. This needs `ffmpeg` and
`ffprobe`: the Docker image has them (Debian's packages; build with
`--build-arg DAYMARK_VIDEO=off` for a smaller image without), a bare `node` install uses the ones
on its `PATH` or at `DAYMARK_FFMPEG`, and without them the editor offers no video uploads.
Preparing a clip takes a while and runs one at a time, like resizing photographs.

## Upgrade

Back up first (below). Then, in `docker/`:

```bash
docker compose pull
docker compose up -d
```

Daymark applies database migrations on start, and a newer Daymark always reads an older
database. To stay on a release, set `DAYMARK_VERSION` to it (such as `1.2.0` or `1.2`) rather than
`latest`. Going back to an older image after a migration is not supported: restore the backup
taken before instead.

## Back up and restore

Everything lives in two volumes: `daymark_daymark-data` (the database, the secret) and
`daymark_storage-data` (the images). Stop both so nothing changes while they are copied, copy
both, start them again. In `docker/`:

```bash
docker compose stop
docker compose run --rm --no-deps --user root -v "$PWD/backup:/backup" \
  -v daymark_storage-data:/storage --entrypoint sh daymark \
  -c 'tar czf /backup/daymark-data.tgz -C /data . && tar czf /backup/daymark-storage.tgz -C /storage .'
docker compose start
```

To restore into a fresh installation, start it once with `docker compose up -d` so the volumes
exist, then:

```bash
docker compose stop
docker compose run --rm --no-deps --user root -v "$PWD/backup:/backup" \
  -v daymark_storage-data:/storage --entrypoint sh daymark \
  -c 'find /data /storage -mindepth 1 -delete && tar xzf /backup/daymark-data.tgz -C /data && tar xzf /backup/daymark-storage.tgz -C /storage'
docker compose up -d
```

The restore empties both volumes first, so nothing of the fresh installation (such as a leftover
`daymark.db-wal`) mixes with the backup; `tar` as root keeps each file's owner. Keep the same storage keys in `.env` as when the backup was taken. With folder storage (the image
alone), the one `/data` volume is the whole backup.

Uploads that nothing shows any more are deleted a week after they were stored, so restoring a
database backup older than a week may bring back moments whose photographs are gone: keep the
images' folder or bucket from the same time if you need those. The sweep counts everything under
`uploads/` as this Daymark's own, so don't share that prefix with another installation.

### Scheduled backups

With `DAYMARK_BACKUP_BUCKET` and its endpoint and keys set, Daymark writes a backup every night at
`DAYMARK_BACKUP_HOUR` (UTC) while it runs, without stopping: a folder
`<prefix>/<time>/` in the bucket (such as `daymark-backups/20270105T030000Z/`) holding

- `daymark.db.gz`, a consistent copy of the database taken in one read,
- `media/`, every stored image under its own key (`media/uploads/…`, `media/library/…`),
- `manifest.json`, written last: a folder without one is unfinished and is deleted.

It keeps the newest `DAYMARK_BACKUP_KEEP` and deletes the rest; the log says each night what it
wrote. The secret (`DAYMARK_SECRET` or `<data dir>/secret`) and the push keys
(`<data dir>/vapid.json`) are not in it: keep them in your own notes, or everyone signs in again and
notifications stop after a restore. An image uploaded during a backup may be
copied without its deck; that does no harm.

To restore one, stop Daymark, download the folder (with the AWS CLI, `rclone` or the bucket's own
web console), and put it in place. With folder storage (the image alone), in the folder you
downloaded:

```bash
gunzip -k daymark.db.gz
docker run --rm --user root -v daymark-data:/data -v "$PWD:/backup" --entrypoint sh \
  ghcr.io/sayang-studio/daymark -c 'find /data -mindepth 1 ! -name secret -delete \
  && cp /backup/daymark.db /data/daymark.db && mkdir -p /data/media \
  && cp -R /backup/media/. /data/media/ && chown -R node:node /data'
```

With Compose and RustFS, put the database in the data volume the same way, then copy the images
into the storage bucket from a container on Compose's network, with the storage keys from `.env`:

```bash
docker compose stop daymark
docker compose run --rm --no-deps --user root -v "$PWD/restore:/backup" --entrypoint sh daymark \
  -c 'rm -f /data/daymark.db-wal /data/daymark.db-shm && gunzip -c /backup/daymark.db.gz > /data/daymark.db && chown node:node /data/daymark.db'
docker run --rm --network daymark_default -v "$PWD/restore/media:/media" \
  -e AWS_ACCESS_KEY_ID=<STORAGE_ACCESS_KEY> -e AWS_SECRET_ACCESS_KEY=<STORAGE_SECRET_KEY> \
  amazon/aws-cli s3 sync /media s3://daymark --endpoint-url http://storage:9000
docker compose up -d
```

Here `restore/` is the downloaded backup folder in `docker/`, and `daymark` the bucket
(`DAYMARK_S3_BUCKET`). Daymark migrates an older backup's database on start. Backups are made by
the Node server only; on Cloudflare see below.

To move single decks between installations, export them from the dashboard (a deck's menu →
Export) and import the file on the other one (Import, beside New deck).

## Cloudflare Workers

Daymark also runs on Cloudflare, as an optional second target: no server of your own, at the cost
of a Cloudflare account. The Worker serves the built files from its assets, keeps the database in
the SQLite of one Durable Object, the photographs in an R2 bucket, and resizes uploads with the
Cloudflare Images binding. [`apps/server/cloudflare.config.ts`](../apps/server/cloudflare.config.ts)
names them, for Cloudflare's [`cf` CLI](https://developers.cloudflare.com/cf/); check that your
Cloudflare plan includes Durable Objects, R2 and Images.

Once, from a checkout (`cf auth login` from a folder with no `cloudflare.config.ts`, such as the
checkout's root, as it reads that file and stops if it can't):

```bash
pnpm install && pnpm build
pnpm --filter @daymark/server exec cf auth login
cd apps/server
npx wrangler login
npx wrangler r2 bucket create daymark-media
npx wrangler r2 bucket create daymark-backups
npx wrangler secret put DAYMARK_SECRET --name daymark
```

Set `CF_SEND_TELEMETRY=false` in your shell if you don't want `cf` to send usage data; the
package scripts set it.

`DAYMARK_SECRET` is 32 characters or more (`openssl rand -base64 48`); without it, Daymark makes
one and keeps it in the Durable Object. Setting one later keeps what the made one sealed readable
by itself; to change a secret you set, put the old one in `DAYMARK_OLD_SECRETS` the same way
([Change the secret](#change-the-secret)). Then deploy, with the address the Worker will answer on:

```bash
DAYMARK_BASE_URL=https://daymark.example.com pnpm --filter @daymark/server run deploy:worker
```

The build stops without `DAYMARK_BASE_URL`. The Worker answers on one address only, since Daymark
builds its links and cookies for it: on your domain (it must use Cloudflare's DNS), which the deploy
adds as the Worker's custom domain, with the `workers.dev` and preview addresses off. Without a
domain of your own, deploy with `https://daymark.<your-subdomain>.workers.dev` as the address, and
the `workers.dev` address is turned on instead. `pnpm --filter @daymark/server run deploy:worker:dry`
builds and shows the bindings without deploying.

Open that address and create the first account. `DAYMARK_MODE` and the first owner
(`DAYMARK_OWNER_EMAIL`, with `DAYMARK_OWNER_PASSWORD` as a secret) work as in Docker. Settings
that aren't secrets (`DAYMARK_MODE`, `DAYMARK_OWNER_EMAIL`, `DAYMARK_OWNER_NAME`,
`DAYMARK_MAIL_FROM`, `DAYMARK_CONTACT_EMAIL`, `DAYMARK_PROVIDERS_OFF`, `DAYMARK_PUSH_CONTACT`,
`DAYMARK_PLAY_PACKAGE`, `DAYMARK_PLAY_PRODUCT`, `DAYMARK_PLAY_CERTIFICATE`, `DAYMARK_RELEASE`) are read from the environment when you deploy, like
`DAYMARK_BASE_URL`: give them on every deploy, as `cf` replaces the Worker's variables with these
and keeps none set in the dashboard. Secrets set with `wrangler secret put … --name daymark` stay
across deploys. The
`DAYMARK_DATA_DIR`, storage and proxy variables don't apply, since the bindings take their place
and Cloudflare gives the visitor's address. The `DAYMARK_SMTP_*` variables don't apply either: the Worker
sends mail through Cloudflare Email Sending instead. Set up a sending domain in Email Sending
and set `DAYMARK_MAIL_FROM` to an address on that domain (`cloudflare.config.ts` has the
`EMAIL` binding); without it, nothing is mailed and admins copy password links by hand. On the Workers
Free plan, Email Sending only delivers to addresses you verified. Without mail, people join by
invitation (and may then sign in with a provider too). The provider keys (`DAYMARK_GOOGLE_CLIENT_ID`
and the rest) work as in Docker; set them as secrets. `DAYMARK_UNSPLASH_KEY` and
`DAYMARK_PEXELS_KEY` work as in Docker; set them as secrets. Video backgrounds need Cloudflare's
Media Transformations (in open beta): add `VIDEO: bindings.media()` in `cloudflare.config.ts` once
your account has it. It makes MP4s only (no WebM) of clips in MP4 or MOV; without the binding, the
editor offers no video uploads. Webhooks are sent from the Durable
Object's alarm, which wakes for the next moment due, and so are reminders and the admins' daily summary of reports; the push
keys are kept in its storage.

To deploy from GitHub instead, add the repository secret `CLOUDFLARE_API_TOKEN` (a token allowed
to edit Workers, R2 and Durable Objects) and the repository variables `CLOUDFLARE_ACCOUNT_ID` and
`DAYMARK_BASE_URL` (Settings → Secrets and variables → Actions), then run the **Deploy to
Cloudflare** workflow on `main`; it refuses any other branch, a tag, or a commit that isn't the tip
of `main`. The plain settings above are taken from repository variables of the same names.

Link preview cards are painted by the Images binding too: it draws their words in the deck's
fonts, which Cloudflare fetches from `DAYMARK_BASE_URL` (`/fonts/…woff2`), so that address must
be reachable from the internet. Each painted card counts as an Images transformation; Daymark
keeps recently painted ones in memory and tells caches to keep them for up to an hour.

Daymark answers `/robots.txt` itself, following the search engine setting. If Cloudflare's
managed robots.txt is on for your domain, Cloudflare adds its own lines to it (or answers alone
where Daymark's is missing): open `/robots.txt` after deploying and check it says what you want.

**Upgrade** by building and deploying a newer version; the Durable Object applies database
migrations on its first request.

**Coming from Wrangler.** A Daymark first deployed with `wrangler deploy` and `wrangler.jsonc`
moves to `cf` by deploying as above: the Durable Object keeps its namespace and the database, and
the Worker keeps its secrets. Give the variables you had set in the dashboard when deploying, as
`cf` keeps none. From then on, Cloudflare refuses a Wrangler config that declares the Durable Object
with `migrations` instead of `exports`, and a rollback to a version from before the move.

**Backups.** Once a day the Worker writes a copy of the database to the `daymark-backups` bucket
(`db/<time>.sql.gz`, SQL text) and copies every photograph it doesn't have yet (`media/…`). Dumps
are kept for 30 days, and a photograph for 30 days after it left `daymark-media`. Admins see the
last backup under **Settings → Backups**, with **Back up now**. The `DAYMARK_BACKUP_*` variables
are for the Node server; the Worker ignores them and logs a warning. Without the `BACKUP` binding,
it makes no backups.

**Going back to an earlier time.** Cloudflare keeps 30 days of the database's history. Under
**Settings → Backups → Go back to an earlier time**, an admin chooses a moment and types
`restore`: the whole Daymark (accounts, decks, settings, sessions) returns to how it was then, and
photographs the database shows again are copied back from `daymark-backups`. A dump of the database
as it was is written first, and the same page offers to undo it for 30 days. It can't go back to a
moment before the admin's own account was made.

**Moving to your own server** from a dump: download one and make a database file of it, then put
it in the data folder as in [Back up and restore](#back-up-and-restore), and the photographs into the storage:

```bash
npx wrangler r2 object get daymark-backups/db/20270110T030000Z.sql.gz --remote --file dump.sql.gz
gunzip -c dump.sql.gz | sqlite3 daymark.db
```

The secret isn't in the dump: set the same `DAYMARK_SECRET` on the new server, or everyone signs in
again and webhooks need their secrets anew.

To try the Worker on your machine, offline, with a local Durable Object, R2 and Images:

```bash
pnpm build
pnpm --filter @daymark/server dev:worker
```

(`cf-wrangler dev`, which reads `cloudflare.config.ts` and keeps its local state in
`apps/server/.cloudflare/`.)

It answers at <http://localhost:8787>.
