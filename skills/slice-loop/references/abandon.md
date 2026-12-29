# Abandoning an attempt

Abandon when the strategy itself is wrong for the PR: it keeps throwing its own work away, or
what the PR needs is plainly a different shape of work than the strategy delivers. One failed
attempt at something *inside* a strategy is that strategy's own business.

## Before asking

**Preview what the clean would delete:**

```bash
top=$(git rev-parse --show-toplevel)
git -C "$top" status --short
git -C "$top" clean -fdn
```

Put both lists in the message that proposes the abandon: they name every uncommitted change that
will be lost, and one of them may be the user's own. Anything they want to keep is moved out of the
repo or stashed (`git stash push -u -- <path>`) before you go on. `.agent-plans/` and the untracked net
proofs are ignored, so no command below touches them. Never add `-x`: it would take both.

## Once confirmed, in one uninterrupted step

1. **Close the strategy's open Attempts line** in place, setting it to
   `<strategy> — abandoned: <what entangled>`, drawn from the guest's state file too; anything longer
   goes in the ledger's Backlog. Do not append a second line and leave the `in progress` one
   standing: the resume path reads the newest line, and this one sends an interrupted abandon back
   here instead of to the abandoned guest.
2. **Delete the guest's state file by name**: the one in `.agent-plans/` for this feature and PR
   number, such as `slice-tdd-<feature-slug>-<NN>.md`. Git ignores it, so nothing below removes it,
   and a later attempt with the same strategy would resume from it with its code gone.
3. **Restore, clean, and commit the reversion:**

   ```bash
   top=$(git rev-parse --show-toplevel)
   git -C "$top" restore --source=<previous-pr-branch> --staged --worktree -- .
   git -C "$top" clean -fd
   git -C "$top" diff --cached --quiet || git -C "$top" commit -m "revert abandoned <strategy> attempt"
   ```

   `<previous-pr-branch>` is the branch the PR's **Base** line names. Keep the `-C "$top"`: from a
   subdirectory both commands are silently partial. Commits on the current branch stay; the
   boundary's squash collapses them all away. If the guest never committed, the last line commits
   nothing.
4. **Re-check `git -C "$top" status --short`**: it prints nothing at all. Then look for the attempt's
   ignored build output (`__pycache__/`, `dist/`, `target/`, `.next/`), still on disk with its sources
   gone, and remove by name what the toolchain caches by path.
5. **Set the PR's Strategy** to the new one and append `<new-strategy> — in progress`. **This line is
   written last**: the resume path (`resume.md`) reads it as "the branch is ready for a new strategy,
   go to step 3".

Then start the new strategy.
