---
name: record-decision
description: Use when the owner makes or changes a Daymark decision (a choice of technology, scope, naming, design, policy, or “we won't do X”), when a discussion ends in “let's go with…”, or when a decision is found only in a plan, a milestone file or a pull request.
---

# Recording a decision

Decisions live in one place: the Decisions list in `docs/brief.md`. Anywhere else they get lost
or contradicted by a later plan. Record a decision in the same pull request as the change it
causes, or in its own small pull request when nothing else changes.

## Steps

1. **State it back** to the owner in one sentence, with the reason, and confirm it is a decision
   (not an idea to try). Only the owner makes decisions; an agent proposes.
2. **Search for conflicts:** `grep -rn` the topic's key words across `docs/`, `AGENTS.md` and
   `README.md`. List every place that says otherwise, including planned milestones that the
   decision rules in or out.
3. **Write the line** in the Decisions list of `docs/brief.md`:
   `- Decision. _Why:_ Reason. (YYYY-MM-DD)`. Decision is what we do, in present tense; Why is the
   reason a newcomer would ask for; the date is today's ISO date. If it replaces an older
   decision, change that line instead of adding one, and say what it was before when that helps.
   Keep it a list, never a table: Prettier pads every table row to its longest.
4. **If it changes the architecture, the design or the stack**, update `docs/architecture.md` or
   `docs/design.md` too, and `AGENTS.md` when it changes a hard rule or a stack line.
5. **Fix every conflict** from step 2: reword or delete the stale text, change the scope of a
   planned milestone file and run `pnpm roadmap`, or ask the owner when a conflict is a judgement
   call.
6. Run `pnpm format:check`; commit as `Brief: <decision in a few words>`.

## Example

The owner says: “Let's support Postgres too, for people who already run one.”

- Brief line: `- Data lives in SQLite or Postgres through Drizzle ORM, chosen by DATABASE_URL. _Why:_ Some self-hosters already run Postgres and want one backup for everything. (2027-01-15)`,
  replacing the SQLite-only line.
- `docs/architecture.md` and the stack in `AGENTS.md` name both drivers.
- Conflicts fixed: M8's compose file gains an optional Postgres service, and migrations must now
  run on both dialects, which M2's open checks say.
