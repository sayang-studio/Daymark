# Design

The approved look lives on a design canvas:
[Daymark — UI/UX design](https://claude.ai/artifact/7fYNWbre6xi6MPxJe7n5QN) (approved 2026-12-04).
It has two pages:

- **Presentation**: the deck on desktop (interactive), on a phone, its arrival state, the
  password gate and, from M19, the hint that shows iOS visitors how to add a deck to the Home
  Screen; from M25, a covered moment (two theme-coloured doors with a seal for the day,
  “Revealed on …” and the countdown to the reveal) and the reveal mid-animation; and, from M24,
  the reminder bell in the deck's header, its “Remind me” sheet and the page a reminder's stop
  link opens; and, from M36, the deck on a TV (1920 × 1080: no controls, larger type in a 5% safe
  area, with its Paused and Offline notes); from M34, the day itself: a moment's programme in the
  countdown's place on a phone and on a TV, with “Now”, “Next · in …” and faded past items; and,
  from M38, the report link (a quiet flag icon in the deck's header for visitors who aren't
  members; the artboard still draws it as a word at the foot); and, from M32, the guest book sheet
  signed in (reactions, greetings, your own waiting greeting, the form) and signed out.
- **Management**: landing page, its FAQ section and, from M40, its “What a deck can do” section
  (five rows of screenshots beside their words, sides alternating only in two columns, and four
  “And besides” cards; lines an admin can switch off drawn with a dashed outline), the content pages (a use-case page, shown
  for the birthday, and the self-hosting page, M13), sign in (with single-owner and
  closed-registration variants), dashboard, deck editor and share and access; and, from M21, the
  settings screen's People panel (with its row menu, invite and delete dialogs), the account
  screen, and the invitation, new password, forgot-password and run-out-link screens; and, from
  M18, the guided first deck, the New deck dialog with its templates, the empty dashboard, editor
  and library, and the editor's first-visit tips; and, from M19, the editor on a phone (one
  column with a bottom bar for the moments, save state and preview; the moments as a sheet; the
  full-screen preview); and, from M23, shared decks: the members dialog (as an owner, making a
  link, and as a member who may leave), the dashboard with shared decks and who shares them, the
  “Someone else changed this moment” notice in the editor and on a phone, and the screen that
  lets someone join a deck by its link; from M25, the editor's “Keep it a surprise” panel with
  the moment list's “Covered until”; from M26, after the day: a moment shown as a memory in the
  deck (“40 days ago”, its note, hollow dots), the editor's “After the day” panel and deck
  settings' choice and archive section, the panel on a phone, and the Archive with its year in
  review; from M24, “Your reminders” in deck settings and “Remind me of this moment” in the
  editor; from M30, the share dialog's “Let search engines find this deck” switch (with its disabled
  state) and the settings' “Decks in search results” switch; from M36, the share dialog's
  “On a TV or a wall” section with the kiosk link and its pace; from M27, a moment with a video
  loop playing (its pause button at the bottom left), the same moment as a still under reduced
  motion or Save-Data, and the editor's photographs with video and Live Photo tiles, “Preparing
  video…”, “Add a video or Live Photo” and the video details' “Plays: On a loop / Once”; and, from
  M31, sign-in with a passkey and the second step, the “Add a second step” screen, the account's
  “Signing in” panel (passkeys, the authenticator app, recovery codes) and People's “Second step”
  column with the password link's confirmation; and, from M43, the image library: the Library
  page by collection (cover, rename, order, add images, an image's menu, bulk selection), the
  collection combobox with “Create collection ‘…’”, deleting a collection that still holds
  images, and the owners' “Choose from the library” picker by cover with search; from M34, the
  editor's “The day itself” panel with its items; and, from M38, the report form (signed out, the
  form, sent and already reported), the settings' Reports panel (the queue, “Hidden by an admin”,
  the daily summary switch), Quotas, People's Decks and Storage columns and the “Disable the
  account” dialog, the account's “Your storage”, the over-quota error in the editor and the
  held-deck notice in share and access; from M32, Settings → Guests, deck settings' Guest book
  section and the editor's guest book panel with its waiting count; from M33, the upload page on
  a phone (`GuestPhotosUpload`: choose photos, a line, progress, waiting, shown, couldn't add it)
  and `GuestPhotosManage` (Settings → Guests' photos switch, deck settings' “Guests may add photos”
  with its moments, “Add photos” in the deck's header, the editor's photos from guests);
  and, from M35, sign-in with Google, Facebook and GitHub, “Email me a sign-in link”, joining and
  “Check your mail”, the sign-in errors (confirm first, waiting for an admin, invitation only,
  domain, sign in another way first), the account's connected accounts (with and without a
  password, an address to confirm) and Settings' registration with its domains and People's
  approval; and, from M39, the Import dialog: a file or a calendar link, then the moments found
  with a checkbox each, their time and zone, “Already in this deck” and “Past”; and, from M37,
  Print: the share dialog's “Print it” section and the Print dialog (what to print, the moment,
  the paper, the days left and the first page's preview), and the printed poster, place cards and
  advent doors; and, from M44, deck settings' Photographs section and the deck's photographs as
  one background behind the moments (a moment's own covering them, a covered moment sealed).

The sign-in screens are drawn for a tall window. In one at least 900 px wide and 600 to 900 px high
the same parts are set tighter, with the other ways to sign in two to a row, so nothing scrolls;
beside the form the picture is always as high as the window (`.signin` in
`apps/admin/src/styles.css`). Where a provider or a sign-in link is offered, the password and
“Keep me signed in” wait behind “Use a password instead”; the email field stays, since browsers
suggest passkeys there.

The five countdown layouts and the editor's choice between them (M11) are on their own canvas:
[Daymark — countdown layouts](https://claude.ai/artifact/9MtCyGTttk5z7s5WqPxfEs).

The themes (M28) and the theme picker in deck settings and on a moment are on a third canvas:
[Daymark — themes](https://claude.ai/artifact/Jm45ePgbiKosBmwyLK1Y6U). The picker in instance
settings is the same tiles without the first, “Default”, tile.

Not on the canvas yet: the photograph details dialog (M6), the admin settings screen (M9), built from the canvas's panels, switches and fields;
and the landing page's drawn pictures and its gallery of moments with “See more” (#15); the link
preview card and the share dialog's “What to share” choice and preview (M15), built from the
gate's and the dialog's existing parts; and the embedded countdown (card, banner and square, dark
and light) with the share dialog's “Embed on a website” choice, its size, style and code and the
live preview (M14), built from the deck's countdown layouts, the themes and the dialog's
segmented buttons. Add them to the canvas before changing them much.

The landing page's screenshots (M40) are not drawn: they are taken from a local Daymark seeded with
fictional decks by `e2e/tests/screens.spec.ts` (`DAYMARK_SCREENS=1`), never from a live one, and
saved as WebP in `apps/server/landing/screens/`. Take them again when a screen they show changes.

The landing page's 30-second tour is drawn in code with the `video` skill from those screenshots and
the library's pictures; it plays only when a visitor presses play. Render it again when they change.

## Tokens

Two surfaces with distinct treatments that share the type.

**Type.** Cormorant Garamond (400, 500, italic 500) for headlines, deck names and numerals; Jost
(300, 400, 500) for everything else. Labels in the presentation are Jost in uppercase with wide
tracking (0.22–0.38em).

**Presentation** (dark, photographic):

| Token      | Value     | Use                                   |
| ---------- | --------- | ------------------------------------- |
| `ink`      | `#2e1f24` | ground behind photos, scrim tint      |
| `cream`    | `#fbf3ef` | text                                  |
| `blush`    | `#f6d9d8` | eyebrows and labels                   |
| `gold`     | `#d8a657` | the one accent: dots, route arc, rule |
| `goldSoft` | `#f0c896` | arrival text                          |

A gradient scrim (`ink` at 45% → 5% → 30% → 86%, top to bottom), with a soft oval of `ink` at
50% → 0% behind the words, keeps text readable on any photo, a busy night city included; the small
capitals (eyebrow, date, route) are 12–14 px with a faint `ink` shadow. A past moment's photo
steps back (60% saturation, 80% brightness). Photographers' credits sit behind an ⓘ at the
bottom right that names the provider (“Photo · Unsplash”); a kiosk shows them open. Photos drift with a 16-second Ken Burns zoom and cross-fade over 1.8 s; both stop under
`prefers-reduced-motion`.

**Management** (light, warm, practical):

| Token       | Value     | Use                               |
| ----------- | --------- | --------------------------------- |
| `paper`     | `#f7f1ec` | page ground                       |
| `surface`   | `#fffcf9` | panels and cards                  |
| `line`      | `#e6d9d2` | borders                           |
| `ink`       | `#2e1f24` | text                              |
| `muted`     | `#5c4a51` | secondary text                    |
| `rose`      | `#9e4f68` | primary actions, focus, selection |
| `rose-wash` | `#f7e9ed` | a chosen reminder chip            |
| `brass`     | `#c48a35` | decorative numerals               |

**Themes.** The presentation's tokens above are the **Classic** theme. A deck or a moment may
pick another (`packages/core/src/themes.ts`); each sets the ink (the ground and the scrim's tint),
text, label, accent and soft accent (arrival words), a display and a body font, the headline
style, the numerals' face, the photo transition and the Ken Burns drift. Every theme keeps text,
labels and arrival words at 4.5:1 over its scrim at full strength on a white or black photo.

| Theme   | Ink       | Text      | Label     | Accent    | Soft      | Display, body                | Headline, numerals          | Photos                    |
| ------- | --------- | --------- | --------- | --------- | --------- | ---------------------------- | --------------------------- | ------------------------- |
| Classic | `#2e1f24` | `#fbf3ef` | `#f6d9d8` | `#d8a657` | `#f0c896` | Cormorant Garamond, Jost     | display italic, display     | fade 1.8 s, drift 12 %    |
| Summer  | `#0f2f3a` | `#fffaf0` | `#ffe2bf` | `#ff9f5a` | `#ffd27a` | Fraunces, DM Sans            | display italic, display     | bloom (fade + zoom), 20 % |
| Winter  | `#13241f` | `#f7f4ee` | `#e3ecdf` | `#e46a6a` | `#f3d488` | Playfair Display, Montserrat | display italic, display     | slow fade 3 s, 6 %        |
| Quiet   | `#161616` | `#f4f4f2` | `#d2d2ce` | `#e8e6e1` | `#ffffff` | EB Garamond, Inter           | display upright, body light | quick fade 0.8 s, 6 %     |
| Party   | `#2a1846` | `#fffaf2` | `#ffd6ec` | `#ffd23f` | `#8fe6d6` | Baloo 2, Nunito              | display upright, display    | bloom, 20 %               |
| Coast   | `#0f1b2d` | `#f3f7fb` | `#d3e3f2` | `#7cc6d6` | `#bfe6ef` | DM Serif Display, DM Sans    | body light, display         | fade 1.8 s, 12 %          |

A moment without photos shows a gradient in its theme's three glow colours. The countdown layout
(M11) is not part of a theme.

Radii: 10–12 px for fields and buttons, 18 px for cards and panels, pill for public-facing
buttons. Hit targets are at least 44 px.

**The Android app** (M49) uses the Management tokens by day and the presentation's on a deck. By
night its tokens are the same hues on the deck's ink (`apps/mobile/src/ui/tokens.ts`), all text at
4.5:1 or better (tested there). Its touch targets are 48 dp, and every theme's words are set in
Cormorant Garamond and Jost. Its screens are not on the canvas yet.

## Studio touches

Mochi, Sayang Studio's mascot, is drawn in the studio's own colours (`apps/server/landing/sayang*.svg`), not Daymark's tokens: she is the studio's, a guest on Daymark's pages. She appears only on the missing-deck page (holding Daymark's mark, 112 px wide) and in the public site's footer (her head, 36 px, beside “Made with love by Sayang Studio”), always as decoration with an empty `alt` beside text that says the same. The logo is a sunrise photograph on a white card, on dusk purple `#5d3f80`: `apps/server/icons/mark.mjs` draws it, and `draw.mjs` there and in `apps/mobile/assets` make every icon from it.
