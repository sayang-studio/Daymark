# Design

The approved look lives on a design canvas:
[Daymark — UI/UX design](https://claude.ai/artifact/7fYNWbre6xi6MPxJe7n5QN) (approved 2026-12-04).
It has two pages:

- **Presentation**: the deck on desktop (interactive), on a phone, its arrival state and the
  password gate.
- **Management**: landing page and its FAQ section, the content pages (a use-case page, shown
  for the birthday, and the self-hosting page, M13), sign in (with single-owner and
  closed-registration variants), dashboard, deck editor and share and access; and, from M21, the
  settings screen's People panel (with its row menu, invite and delete dialogs), the account
  screen, and the invitation, new password, forgot-password and run-out-link screens.

The five countdown layouts and the editor's choice between them (M11) are on their own canvas:
[Daymark — countdown layouts](https://claude.ai/artifact/9MtCyGTttk5z7s5WqPxfEs).

Not on the canvas yet: the image library picker, the photograph details dialog and the Library
page (M6), the admin settings screen (M9), built from the canvas's panels, switches and fields;
and the landing page's drawn pictures and its gallery of moments with “See more” (#15). Add them
to the canvas before changing them much.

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

A gradient scrim (`ink` at 45% → 5% → 30% → 86%, top to bottom) keeps text readable on any
photo. Photos drift with a 16-second Ken Burns zoom and cross-fade over 1.8 s; both stop under
`prefers-reduced-motion`.

**Management** (light, warm, practical):

| Token     | Value     | Use                               |
| --------- | --------- | --------------------------------- |
| `paper`   | `#f7f1ec` | page ground                       |
| `surface` | `#fffcf9` | panels and cards                  |
| `line`    | `#e6d9d2` | borders                           |
| `ink`     | `#2e1f24` | text                              |
| `muted`   | `#5c4a51` | secondary text                    |
| `rose`    | `#9e4f68` | primary actions, focus, selection |
| `brass`   | `#c48a35` | decorative numerals and the mark  |

Radii: 10–12 px for fields and buttons, 18 px for cards and panels, pill for public-facing
buttons. Hit targets are at least 44 px.
