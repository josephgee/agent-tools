# Ledger Format

The ledger records how an agreed plan is being built: per PR, which strategy is running it, which
were tried and abandoned, its suite run, and what its executor reported; plus which criteria are
ticked and the backlog. What each PR *is* stays in the plan; the ledger keys on the plan's `NN`.

It is never committed — `.agent-plans/` ignores itself — so the record of a failed attempt survives the rollback
that erases the attempt. SKILL.md's *Files* has the reasoning.

`.agent-plans/loop-<feature-slug>.md`, beside the plan, under the plan's slug.

---

## The Rules in Force header

Everything inside the fence — the title and the `## Rules in Force` section, nothing after — is
copied verbatim into a new ledger and never edited. It is the **host's** rules only; no executor
reads it. Keep it short: it is re-read at every PR, boundary and abandon. **It is the only part of a
ledger ever replaced wholesale**, if a resumed one's header is missing or has drifted.

```markdown
# Slice Loop Ledger

## Rules in Force

Copied verbatim at creation. Re-read at the start of every PR, at every boundary, and before every
abandon. Never edited or summarized.

- Build only an `agreed` plan. Write to it only to re-slice (PRs not started, or narrowing the
  current one; drops, reorders and widening go to the user first) or to add a net entry.
- One PR = one branch, cut only through `references/stack.md`, off the branch its Base line names.
  Branch names, never shas.
- Choose the strategy per PR and record it here before its branch is cut. State the executor's
  obligations at every handoff.
- Lay a PR's net before its code; re-check it at every boundary and on every change after one, per
  SKILL.md's *Re-checking the net*: re-trace each changed unit that has no Traced line, a new use,
  a new need or a changed promise, or that you are unsure of. No executor weakens a net proof.
- A guest has handed back only when its six-heading report exists: copy it here, delete it, then
  check branch, tree and tests on disk. Close attempt lines in place; never remove or duplicate one.
- No code on a PR until the previous suite run reads `0` (only `slice-tdd` starts early, paused).
  While it runs, change nothing outside `.agent-plans/`.
- No boundary over a red test. Review, commit fixes, squash, start the suite run, then present.
- Abandon only on the user's confirmation, then run `references/abandon.md` as one step.
- Before any message that stops for the user: one question, its options, your pick and why; what
  a read-only command answers, run instead. Always ask before leaving the machine, discarding work
  you didn't write, or choosing or abandoning a strategy.
- Nothing in `.agent-plans/` is ever committed. Never `git add -f` or `clean -x` it.
- A PR the user took by hand is theirs: write no code in it.
- Push only a branch already on the remote, or on an approval answered *publish*, or when the
  user asks. Open a PR only on the latter two. A force push needs its own yes, or a yes to a rebase
  proposal that named the branch.
- Before saying or assuming that a PR or fix has or hasn't merged, look: `gh pr view`, or `git fetch`
  and the log. This ledger doesn't know. Never propose a rebase onto the base partway through a PR.
```

## The rest of the file

A template, filled in as you go. Setup writes the Session block and the Criteria section complete,
in one write; a PR's entry appears when its strategy is chosen.

```markdown
## Session
- **Plan**: .agent-plans/slices-<feature-slug>.md
- **Base branch**: <local branch PR 01 is cut from>
- **PR target**: <the branch the stack merges into, as the remote names it>
- **Test runner**: `<command>`
- **Net runner**: `<command running every read-only agent proof in the net>`, or `none yet`
- **Started**: YYYY-MM-DD
- **Last updated**: YYYY-MM-DD

## PRs

### 01 — shipped
- **Base**: main — clean
- **Strategy**: internal
- **PR**: #123
- **Suite**: green: /home/me/.cache/slice-suite/myrepo-<feature-slug>-01
- **Attempts**:
  - internal — shipped: reviewed
- **Net check**: re-trace skipped: only <units> changed, all traced, no new use, need or changed promise | re-traced <units>: <why each>, found <entries, regressions or nothing>; not re-traced: <units>
- **Review**: Dismissed: <finding — reason>; Open at cap: none
- **Criteria proof**: <each criterion ID: the test or proof that satisfies it>
- **Carry-forward**: <backlog items, out-of-scope gaps, earlier PRs' tests updated and how>
- **Later-PR discoveries**: <a later-PR discovery, and what was done about it>
- **Learned**: <decision context, folded into the squash commit>
- **Review changes**:
  - <comment, one line> → <what changed>; net check: <as above, for the fix>; suite: green

### 02 — in progress
- **Base**: <feature-slug>/01-<pr-slug> — declined: <feature-slug>/02-<pr-slug> with <commit>
- **Strategy**: hand
- **Attempts**:
  - internal — abandoned: <what entangled, one line>
  - hand — in progress

## Net

- R1 — PR 03: <observer> <behaviour> as today, at <place>
  - agent: <command or path, read-only | mutating> | none; human: <steps → what they see>
  - committed: <path> | untracked: <path> | untracked (dropped): <path> — red against: <the deliberate break>
  - human-only — red against: <the deliberate break, once the user has run it>   (no agent proof)

Traced:
- <each unit a re-trace covered, as its report has it>

## Criteria

- [x] AC1 — PR 01: <the test or proof that satisfies it>
- [ ] AC2

## Backlog

- [ ] <description> — noted in PR 02
- [x] <description> — resolved in PR 03: <how>
- [-] <description> — dismissed in PR 04: <why>
- [>] <description> — carried to <where the user named>
```

## When the host writes

Set **Last updated** at each:

- **Setup** — create the file.
- **Choosing a strategy** — the PR's entry with status `chosen`, its `Strategy` and its first
  `Attempts` line.
- **Cutting the branch** — the PR's `Base` line, then its status to `in progress`.
- **A guest's return** — the report copied in; the `Attempts` line closed with its Outcome.
- **The boundary** — `Suite` set to `running: <dir>` at step 3, then status `shipped`, the
  `Attempts` line closed, `PR` set, criteria ticked, backlog items, each net proof's keep or drop.
- **A background run's result** — `Suite` set to `green: <dir>` or `red: …, <dir>`, and back to
  `running: <dir>` at every restart.
- **An abandon** — the abandoned `Attempts` line and the new strategy.
- **Laying the net** — each entry's Net line, the report's Traced lines, and the Session's **Net runner**; the runner and the
  entry's path again for a guest's `net moved` line.
- **Re-checking the net** — the PR's `Net check` line, added to after any later change.
- **A review comment's fix** — its `Review changes` line.

The blocked path's fresh attempt lines are writes too.

## PR entry

| Field | Rule |
|---|---|
| Heading | `### NN — <status>`, `NN` from the plan. Status is `chosen` (strategy recorded, branch not cut), `in progress` (branch cut) or `shipped`; a PR with no entry has not started. |
| Strategy | What is running the PR *now*: `acceptance`, `internal`, `yolo`, `navigator`, `direct` or `hand`. |
| Base | `<branch this PR was cut from> — <result of the last base check>`: `clean`, `declined: <branch> with <commit>` or `unchecked: <why>`, comma-separated, per `references/stack.md`. In an older ledger without one: the previous PR's branch, the base branch for PR 01. |
| PR | `#<number>` (published), `held` (local only) or `branch only` (pushed under a later published PR, no PR of its own). Set at `shipped`; Cleanup offers to publish the last two. |
| Suite | `running: <dir>`, then `green: <dir>`, `red: <failing tests>, <dir>`, or `green: fixed — <what>, <dir>` after a reopen — the directory always kept, since Cleanup deletes it. Absent until the boundary. |
| Attempts | One line per attempt, never removed, **closed in place** as its state changes: `<strategy> — <in progress \| handed back \| shipped \| blocked: <what stopped it> \| abandoned: <what entangled>>`, plus `<acceptance \| internal \| yolo> — paused: design done`, closed in place and followed by a fresh `in progress` line on resume. A `chosen` PR's first line
already reads `in progress`: the PR's status, not the line, says whether its branch exists. `handed back` and `shipped` may carry `: <note>`, and the whole token `reviewed`, comma-separated after any note, when the guest reported its own review. |
| Review changes | One line per hosted review comment fixed after `shipped`, per `references/review-comments.md`. |
| Review, Criteria proof, Carry-forward, Later-PR discoveries, Learned | Copied from the guest's report, or written by the host for `direct`, `hand` and `navigator`. Omitted when empty. |

The Attempts list is the reversibility record. Everything else about a PR is recoverable from git;
the fact that a strategy was tried and why it was abandoned is not.
