---
name: milestone
description: Use when starting, building, finishing or reviewing a Daymark roadmap milestone (“do M4”, “next milestone”, any MN), when several milestones are to be built in a row, or when a milestone's status, open checks or pull request needs writing.
---

# Building a Daymark milestone

Each milestone has one file, `docs/milestones/mN.md`. Its front matter is the source of the
roadmap table, which `pnpm roadmap` writes; nobody edits the table by hand. A milestone is built
in one pull request (or a few, each listed in `prs`), with what can't be checked here written into
its own `## Open checks` section for a later test round, and what was left for after it into
`## Later`. This skill is the order to do that in and the files each step touches.

## The milestone file

```markdown
---
title: Sharing and access
status: in progress # planned | in progress | blocked | done
summary: Private, link and password access, short links, QR codes, dashboard visibility
prs: [12]
---

# M7 Sharing and access

What it brings (planned), or what shipped and where it lives (done).

## Open checks

- [ ] (agent) <the action, on what, and what should happen>
- [ ] (you) <a check that needs the owner: a real server, a phone, secrets, a printed QR code>

## Later

- [ ] (agent) <work left out: what to build or change, where, and why it waited>
- [ ] (you) <something only the owner can do or decide: a domain, an account, a choice>
```

- `title` matches the heading after `# MN `. `summary` is one line for the roadmap table; quote it
  with single quotes when it holds `: `.
- `status`: `planned` (nothing built), `in progress` (code still missing), `blocked` (waiting on
  something outside the milestone; the body says what), `done` (code merged; open checks and
  Later items may remain).
- `prs`: every pull request that built it, `[]` until one exists.
- `## Open checks` comes after the body, and `## Later` (when there is any) last. Every item in
  both starts with `(agent)` or `(you)`; `pnpm checks` lists the open checks, `pnpm later` the
  open Later items of every milestone, and `pnpm roadmap --check` fails on an untagged item in
  either.
- Status lives only in the front matter, decisions only in `docs/brief.md` and follow-ups only in
  `## Later`: no prose status, decided or left-out sections.
- After any change to the front matter or the open checks, run `pnpm roadmap`; CI runs
  `pnpm roadmap --check`.

## Writing a new milestone file

Before adding a `docs/milestones/mN.md`, search `docs/proposals.md` for what it covers
(`grep -n -i "<words>" docs/proposals.md`). Delete a covered entry in the same pull request and open
the milestone's body with “From the proposal raised YYYY-MM-DD”; narrow an entry covered in part to
what is left.

## Before you write code

1. Read `docs/milestones/mN.md`, `docs/brief.md`, the relevant part of `docs/spec.md` and
   `docs/architecture.md`, and the `AGENTS.md` of every folder you will touch. For UI, open the
   design canvas linked in `docs/design.md`; a screen that isn't there gets designed there first.
2. Look for what earlier milestones left for this one: `grep -rn "MN\b" docs/`.
3. Branch: `mN/<short-name>` (for example `m7/sharing`). Several milestones in a row: one branch
   and pull request each, each based on the previous milestone's branch.
4. Set `status: in progress` in the front matter and run `pnpm roadmap`.
5. For a larger milestone, write a plan in `docs/plans/` first, named
   `YYYY-MM-DD-<topic>-design.md` (a design or spec) or `YYYY-MM-DD-<topic>.md` (a plan).

## While building

| When you…                              | Also do                                                                                                                        |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| change the database schema             | Write a Drizzle migration and a test that runs it on a database with the previous schema and data.                             |
| change the export format               | Raise its version and keep importing every older version, with a test per version.                                             |
| add logic shared by server and browser | Put it in `packages/core` with Vitest tests; take `now` as an argument.                                                        |
| touch dates or countdowns              | Store `localDateTime` plus an IANA `timeZone`; test across a daylight saving change and in another `TZ`.                       |
| query decks, events or images          | Check the signed-in user's membership and role; add a test that a stranger and a removed member get 404.                       |
| touch access or visibility             | Check the owner still gets in through the management app, whatever the deck's settings.                                        |
| add UI                                 | Follow the design canvas and the tokens in `docs/design.md`; real buttons and labels, 44 px targets, `prefers-reduced-motion`. |
| add a user-visible flow                | Cover it in `e2e/` (Playwright) in the same pull request; see `e2e/AGENTS.md`.                                                 |
| add a dependency                       | Prefer none. It must be 7 days old (`minimumReleaseAge`); never weaken the supply-chain settings.                              |
| touch a host, URL or bucket            | It comes from configuration, never hard-coded.                                                                                 |
| add a package or app                   | Add it to the repository map in `AGENTS.md`, the layout in `README.md` and the table in `docs/architecture.md`.                |
| make or change a decision              | Use the `record-decision` skill: it goes into `docs/brief.md` in the same pull request.                                        |

## What you can't check here

Verify what you can: tests, `pnpm build`, the app in the browser preview with screenshots. Then
write every remaining check into the milestone's `## Open checks`, one item each: the action, on
what, and what should happen. Tag it `(agent)` if an agent can run it in a browser or with
commands, `(you)` if it needs the owner (a real server or domain, a phone, secrets and accounts,
days of real use). A short group word may follow the tag (`(you) [docker]`).

**Skipped work is not a check.** Work you left out (a deferred review finding, a known limit, a
follow-up you noticed, a decision for the owner) goes into the milestone's `## Later`, one item
each, tagged `(agent)` or `(you)`: what to do, where, and why it waited. A new idea that changes
what Daymark does goes into `docs/proposals.md` under `## Open` (a `### Title`, a dated `From:`
line, a short body) until the owner says yes; then it becomes a planned milestone, the next free
number with `status: planned`, and leaves the proposals in the same pull request.

**Follow-ups live in the repo.** Before you end a session, write every follow-up into a milestone
file in a pull request: not only in chat or a pull request body, which the next agent won't read.
Work that belongs to no milestone goes into the `## Later` of the milestone closest in area.

## Finishing

1. Run `pnpm format:check`, `pnpm roadmap --check`, `pnpm lint`, `pnpm check`, `pnpm db:check`, `pnpm test`,
   `pnpm build` and `pnpm e2e`.
2. Review your own diff with a fresh pair of eyes (the `reviewer` agent, given the branch, not
   your summary). Fix critical and important findings; put minor ones into `## Later`.
3. Front matter: `status: done` once the code is merged (open checks may remain), and the pull
   request numbers in `prs`. Shorten the body to a record: what shipped and where it lives. Never
   shorten or drop `## Open checks` or `## Later`. Run `pnpm roadmap`.
4. Commit message and pull request title: `MN Name: what it brings`, for example
   `M7 Sharing and access: password gate, short links, QR codes`.
5. Pull request body: a bullet per user-visible change in plain words, then what was checked where
   and how many open checks the milestone file has.
6. Check `docs/brief.md`, `docs/architecture.md`, `README.md` and every `AGENTS.md` you passed
   still describe reality.
7. Push once, when it's ready. Before merging, `gh pr checks <n>` must be green.

## Common mistakes

| Mistake                                | Instead                                                         |
| -------------------------------------- | --------------------------------------------------------------- |
| Editing the roadmap table              | Change the front matter and run `pnpm roadmap`.                 |
| Ticking a check without `pnpm roadmap` | The table counts open checks; CI fails until it is regenerated. |
| Asking the owner to test mid-milestone | Write the check into `## Open checks`; keep going.              |
| Writing skipped work as an open check  | Put it in `## Later`; checks are tests of existing code.        |
| Leaving follow-ups in chat or notes    | Write them into the milestone's `## Later` before you finish.   |
| Ticking an item done when it isn't     | Tick only what you verified now; say what you ran in the PR.    |
| A check without `(agent)` or `(you)`   | Tag every check; `pnpm checks --agent` relies on it.            |
| Storing an event time as UTC or offset | `localDateTime` plus `timeZone`; convert with `packages/core`.  |
| `Date.now()` inside `packages/core`    | Take `now` as an argument so server, browser and tests agree.   |
