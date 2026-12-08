# @daymark/core

Daymark's domain model and the logic the server, the management app and the presentation must
agree on: zod schemas for decks, events, images, themes and settings (also the API's input), the
time-zone-aware countdown math, recurrence, display order and the visitor snapshot, the export
format, iCalendar, share links, print layouts, reveals, reminders and views.

It has no I/O: no database, network, DOM or `Date.now()` of its own. Callers pass the current time
in, so server, browser and tests count the same way.

## Public surface

- `@daymark/core`: everything, from `src/index.ts`.
- Smaller entry points, so browser bundles stay small (no zod): `/time`, `/recurrence`,
  `/reminders`, `/fonts`, `/themes`, `/share`, `/reveal`, `/programme`, `/guestbook`, `/no-eval`.

An event's moment is always a `localDateTime` plus an IANA `timeZone`; `zonedToInstant` and
`countdown` in `src/time.ts` turn it into an instant and a countdown.

## Testing

```sh
pnpm --filter @daymark/core test    # Vitest, run three times: the machine's zone, Copenhagen, Kuala Lumpur
pnpm --filter @daymark/core check   # tsc
```

Tests sit beside the code (`*.test.ts`); shared sample data is in `src/fixtures.ts`.
