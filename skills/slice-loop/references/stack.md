# The stack

`<base>` is the Session's Base branch, `<target>` its name on the remote: the branch the stack
merges into, not always `main`.

**A conflict** is a new commit on `origin/<target>` that this stack must be reworked for. For a
built branch, git can't merge the two cleanly. For the PR about to be cut, the commit changes code
you expect to edit for it; this stack's own merges don't count there. Without a conflict, never
propose a rebase, even when a lower PR has merged: GitHub still merges the rest, and a needless
force push costs a CI run.

## Updating the base

On `<base>`, with no PR of this stack open: `git fetch origin && git merge --ff-only origin/<target>`.
Don't ask; say in one line what came in, or why it couldn't run.

If `git log --oneline origin/<target>..<base>` prints commits, they are the user's, unpushed, and
would land in PR 01. List them and ask, once. Propose building from the remote copy instead:
`git switch --no-track -c <feature-slug>/base origin/<target>`, now the Session's Base branch. If the
plan needs them, rebase them onto `origin/<target>`.

## Checking the base

```bash
git fetch origin
git log --stat --oneline <base>..origin/<target>              # what the base gained
gh pr view <number> --json state,baseRefName                  # each earlier PR: merged into <target>?
git merge-tree --write-tree --name-only origin/<target> <branch>   # each unmerged branch; exit 1 = conflict
```

- **A conflict** — stop. Name the commit, and propose *Rebasing the stack* with its cost: the
  branches it force pushes, and a CI run on each. On a no, record `declined: <branch> with <commit>`.
- **A conflict some Base line already records as `declined`**, or the same commit in the same
  files against a branch stacked on that one — remind the user in one line, and carry on.
- **None** — say in one line what the base gained and which PRs merged, and carry on.
- **Couldn't check** — say what and why in one line, record `unchecked: <why>`, and carry on.

## Starting a PR

1. **PR 01, or every earlier PR has merged**: wait for any suite run, switch to `<base>`, and run
   *Updating the base*. The start point is `<base>`. **Otherwise**: run *Checking the base*. The
   start point is the previous PR's branch, never one left behind by a dropped PR.
2. Write the PR's Base line in the ledger: `<start point> — <clean | declined: … | unchecked: …>`.
3. `git switch -c <feature-slug>/NN-<pr-slug> <start point>`

## Publishing a PR

1. **Run *Checking the base***, this branch included, and update the Base line, keeping any
   `declined:`. After an agreed rebase, carry on without asking for approval again.
2. **Push the branch**: `git push -u origin <branch>`. If an earlier PR's **PR** field reads `held`,
   its branch must reach the remote first, and this PR can't land until that one is opened. Ask
   once: open those PRs too, bottom up, or push their branches only.
3. **Open the PR** against the start point, or `<target>` if that is the base or has merged. Not
   `--fill`, which also reads merged lower PRs' commits:
   `gh pr create --base <…> --head <branch> --title "$(git log -1 --format=%s <branch>)" --body "$(git log -1 --format=%b <branch>)"`.
   If one already exists for the branch, record that one.

Tell the user which of the two you did. If either fails, show the error, record `held`, and carry on.

## Rebasing the stack

The user's yes covers the force pushes the proposal named, and no others.

1. `git log --oneline <branch>..origin/<branch>` must print nothing for each pushed branch. If it
   prints commits, someone else pushed them: stop and show the user.
2. Stop any suite run, per `background-suite.md`, *To stop a run without restarting*.
3. Fast-forward `<base>`, then move every unmerged branch at once:
   `git rebase --update-refs --onto <base> <start point of the lowest unmerged branch> <top branch>`.
4. **Run the prechecks on each rebased branch, lowest first**: whatever this repo calls for before a
   push, typically the targeted tests, the proofs an agent can run, lint, format and type checks.
   Amend the fix for what the rebase broke into its own branch's commit, and restack the ones above.
   If a fix goes beyond the conflict, stop and show the user.
5. `git push --force-with-lease origin <branches>`, for those already on the remote. If the lowest
   PR still targets a merged branch, `gh pr edit <number> --base <target>`.
6. Restart the suite on the top branch, and update the Base lines: the lowest branch's start point is
   now `<base>`, and each result `clean`.
