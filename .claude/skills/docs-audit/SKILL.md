---
name: docs-audit
description: Use when Daymark's docs may have drifted from the code or from each other, when asked to tidy or audit docs, after a run of milestones, or when two docs seem to disagree about a decision, a status or what is shipped.
---

# Auditing Daymark's docs

Daymark's docs are small files written milestone by milestone, so they drift: a plan that was
built, a decision reversed later, a status nobody moved. An audit finds each stale or
contradicting claim and fixes it where it belongs.

## Where each kind of fact lives

Fix a fact in its home and link to it from elsewhere; don't keep copies in sync.

| Fact                                         | Home                                                                    |
| -------------------------------------------- | ----------------------------------------------------------------------- |
| What Daymark must do                         | `docs/spec.md` (the owner's specification)                              |
| Decisions at a glance                        | The Decisions list in `docs/brief.md`                                   |
| How the pieces fit, boundaries, data model   | `docs/architecture.md`                                                  |
| The look, tokens, the design canvas link     | `docs/design.md`                                                        |
| Which milestones exist, in what order        | `docs/milestones/mN.md` files; the roadmap table is generated from them |
| A milestone's status, summary, pull requests | The front matter of `docs/milestones/mN.md`                             |
| A milestone's scope or record                | The body of `docs/milestones/mN.md`                                     |
| Open checks and follow-ups for a milestone   | `## Open checks` and `## Later` in `docs/milestones/mN.md`              |
| Ideas waiting for the owner, and turned down | `docs/proposals.md`                                                     |
| A dated spec or plan for one piece of work   | `docs/plans/YYYY-MM-DD-<topic>-design.md` and `YYYY-MM-DD-<topic>.md`   |
| A dated review, playtest or test round       | `docs/reviews/YYYY-MM-DD-<topic>.md`                                    |
| Rules for agents and contributors            | `AGENTS.md` and nested `AGENTS.md` files                                |
| What Daymark is, how to start developing     | `README.md`                                                             |
| What a package or app does, how to test it   | Its own `README.md`                                                     |

## Steps

1. **Run `pnpm roadmap --check`.** It fails when the roadmap table no longer matches the milestone
   files' front matter or open checks, or when a front matter field is missing. The front matter
   is the status source; fix it there and run `pnpm roadmap`.
2. **Collect claims.** Read the files above. For each, list claims of these kinds: a status
   (“in progress”, “planned”, “done”, “_(planned)_”), a tense (“will”, “later”, “not yet”), a
   number, a decision (“we use”, “never”), a path or command, and a link with an anchor.
3. **Check each claim against the source of truth**, in this order: the code, then git history
   (`git log -S'<term>'`, merged pull requests), then the most recent dated doc. A milestone file
   saying “planned” loses to merged code; a folder marked with a milestone in `AGENTS.md` or
   `docs/architecture.md` loses its mark once it exists.
4. **Find contradictions between docs**, especially decisions: `grep -rn` the key words of each
   brief line across `docs/`. A milestone that plans what a decision ruled out (or the other way
   round) is a contradiction. Where `docs/spec.md` and a brief decision disagree, the owner
   decides which changes.
5. **Check links:** every relative link and `#anchor` in `docs/`, `README.md` and `AGENTS.md`
   resolves.
6. **Report before fixing.** Give the owner a table: file:line, the claim, what is true, the fix.
   Contradictions between two decisions are the owner's call: ask which one stands, then record
   it with the `record-decision` skill.
7. **Fix** the rest: move facts to their home, delete duplicates and finished plans, update the
   front matter in milestone files (never the roadmap table by hand), and fix links. Skipped work
   found in a done milestone goes into its `## Later`, not its open checks. Run `pnpm roadmap` and
   `pnpm format:check`.

## Common mistakes

| Mistake                                          | Instead                                            |
| ------------------------------------------------ | -------------------------------------------------- |
| Updating both copies of a duplicated fact        | Keep it in its home; replace the copy with a link. |
| Deciding a contradiction yourself                | Ask; the owner owns decisions.                     |
| Trusting a milestone file over the code          | The code is the truth for “shipped”.               |
| Editing `docs/spec.md` to match the code         | Ask the owner; the spec is theirs.                 |
| Deleting a planning doc that other files link to | `grep -rn '<file>.md'` first and fix every link.   |
