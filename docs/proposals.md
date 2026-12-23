# Proposals

Ideas nobody has said yes to yet: changes to what Daymark does that need the owner's yes. When the
owner says yes, an idea becomes a planned milestone in `docs/milestones/` and leaves this list in
the same pull request; when the owner says no, it moves to Turned down, so it isn't raised again.
Follow-ups to a milestone (work left out, a known limit, a waiting check) don't belong here: they
go into that milestone's `## Later`.

The format is Sayang Studio's, shared by every app so the
[studio hub](https://github.com/sayang-studio/studio) reads them the same way: see “Ideas and
follow-ups” in its
[`playbooks/repo-conventions.md`](https://github.com/sayang-studio/studio/blob/main/playbooks/repo-conventions.md).
Each idea is a `### Title` with a dated `From:` line, an optional `Size: S|M|L` guess and, under
Turned down, a `Turned down:` line with the day and the reason; then a few sentences on what it
would do and why.

## Open

### A darker top on the preview card and the embed

From: the later-night batches, 2026-12-23

Over a near-white photograph the deck's name at the top of the link preview card almost vanishes.
Measured on a card with a plain near-white photo, the ink lies at 31% behind the name and the
classic theme's label reads at about 1.6:1 (1.4 to 1.7 across the themes). The embed's
scrim is lighter still (35% at the top, 5% a third of the way down), so its eyebrow has the same
trouble when the embed is short. Two ways: hold the ink at about 60% behind the name and let it
fade below, which darkens the top of every card, or lay a soft shadow of ink behind the words
only, as the presentation does behind its timer. Either changes how cards look, so the canvas
comes first. The M46 item waits on this.

### Small things that need a yes to how they look

From: the later-night batches, 2026-12-23

Five items in M47's `## Later` are a few lines of code each, but add something people see, so they
wait for the canvas. Say which to draw:

1. The share dialog offers the free short link it names (“winter-2”) with one click.
2. The share dialog shows the address of the deck's calendar feed.
3. A moment in the editor gets a “Share” action, which opens the dialog with that moment chosen.
4. A moment opened alone (`?alone`) gets a quiet “See the whole deck” link.
5. A deck shown without a connection says “Offline”, and how old it is.

And one choice without a look: a copied deck keeps the original's guest book and guest photos
switched on. Should a copy start with both off?

### Connections

From: the owner, in M30, 2026-12-05
Size: L

People you invite or collaborate with could become connections (followers), and an owner could
share decks with them without a link. The owner wants this some day, not now.

## Turned down

### A public gallery of decks

From: the spec, 2026-12-04
Turned down: 2026-12-05. Daymark never lists strangers' decks together; a gallery would need moderation the project doesn't want to run (brief, M30).

A page listing publicly discoverable decks, so visitors could browse countdowns made by others.
What shipped instead (M30) lets search engines find a deck when its owner and the instance both
allow it.
