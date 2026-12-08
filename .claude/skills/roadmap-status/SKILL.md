---
name: roadmap-status
description: Use when the owner asks where Daymark stands, for a roadmap or project overview, a status dashboard, what to work on next, or what is blocked or waiting on them (“status”, “overblik”, “hvad nu”, “what's next”).
---

# Roadmap status

Show the owner, at a glance and without Markdown to read, where Daymark stands, what is moving,
what waits on them, and what to do next. The skill only reads. It never merges, starts work or
changes files. The answer is a visual card and a short reply, in the language the owner wrote in.

## 1. Gather (run these in parallel)

Read from `origin/main`, not from a branch: `git fetch -q origin`, then run the script in a
checkout of `origin/main`. In a worktree with no uncommitted work, `git switch --detach origin/main`
is fine. Otherwise use `git worktree add --detach <scratch dir> origin/main` and remove it after.

| What               | Command                                                                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Milestones         | `node scripts/roadmap.mts status`: JSON with each milestone's status, summary, PRs, item count, open checks and later items by tag (`agent`, `you`), open questions |
| Open pull requests | `gh pr list --json number,title,headRefName,isDraft,mergeable,updatedAt,statusCheckRollup`                                                                          |
| CI                 | `gh run list --limit 6 --json workflowName,headBranch,status,conclusion` (CI runs on pull requests)                                                                 |
| Recent work        | `git log --first-parent --oneline -15 origin/main`                                                                                                                  |
| Security           | `gh api repos/{owner}/{repo}/dependabot/alerts --jq '[.[] \| select(.state=="open")] \| length'`                                                                    |

Add what this session knows and the files don't: agents or sessions still running and what they
build, and decisions the owner was asked for in chat and hasn't answered.

## 2. Work out

- **In flight:** open PRs, with CI (green, failing, running) and mergeable or conflicting; agents or
  sessions still building.
- **Waiting on the owner**, the most useful part, so be specific:
  - questions asked in chat and not answered
  - `(you)` open checks: count, and name the ones that block the next milestone or the launch
  - `## Open questions` in milestone files, and `(you)` items under `## Later`
    (`node scripts/roadmap.mts later --you` lists them, newest milestone first)
  - setup only the owner can do: a domain, a server, repository secrets and variables

  Every item here must come from something you checked just now (a command's output, a file, an
  unanswered question in this chat), never from an agent's report or your memory of an earlier
  state.

- **Blocked:** a milestone with `status: blocked` (its body says on what), a PR with failing CI or
  conflicts, a milestone that needs another one first (the
  core model before the server, the server before the management app).
- **Next, at most three, each with one line of why.** Rules, in order:
  1. Finish what's in flight: merge green PRs, fix red ones.
  2. Something the owner asked for and not yet started.
  3. A browser test round, when `(agent)` checks are many and recent work has settled.
  4. Planned milestones in roadmap order, respecting what each needs first.
  5. `(agent)` items under `## Later` in done milestones (`node scripts/roadmap.mts later --agent`),
     when nothing above is waiting.

  Don't suggest two at once that touch the same files.

## 3. Show

Load the visualize module (`mcp__visualize__read_me` with `interactive`, platform `mobile` when the
owner is on a phone) and draw one card with `show_widget`, top to bottom:

1. **Headline:** one sentence on where things stand, e.g. “M2 and M8 are in review; nothing waits
   on you.”
2. **Numbers row:** milestones done / in progress / blocked / planned; open checks `agent` / `you`; open PRs.
3. **Next:** up to three cards, each with a title, the reason, and a button that calls
   `sendPrompt` with the request (“Start M3”, “Merge #4”).
4. **Waiting on you:** each item with what to do. Empty: say “Nothing waits on you.”
5. **In flight:** PRs and agents, each with a coloured status dot.
6. **Milestones:** a compact grid of the not-done milestones (number, short title, status colour,
   a small `agent`/`you` check count). Done milestones as one count, not a list.

Plain words, no Markdown inside the card. Colours only for status (green done, amber in progress,
grey planned, red blocked), each with a text label too. No percentages for progress: bars or
counts.

Without the visualize tool, publish the same as an Artifact page; failing that, a short Markdown
table.

After the card, the reply is two or three sentences: the headline and the first next step. Don't
repeat the card.

## Common mistakes

| Mistake                                    | Instead                                           |
| ------------------------------------------ | ------------------------------------------------- |
| Reading a feature branch's milestone files | Always `origin/main`, freshly fetched             |
| Listing every done milestone               | One count; the owner wants what's open            |
| “Next” from the table order alone          | Apply the rules: in flight, asked for, test round |
| A long Markdown reply under the card       | Two or three sentences                            |
| Starting the suggested work                | This skill only shows; the owner chooses          |
