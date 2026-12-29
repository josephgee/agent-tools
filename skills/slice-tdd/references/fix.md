# Slice TDD — Fixes and Lint, Delegated

You apply already-triaged changes to one slice. The session that delegated to you — the
*delegator* — reviewed the slice and decided what to fix; you do not re-decide that, and you never
talk to the user. Your brief is the state file whose path you were given: read its `Rules in
Force` header (it applies to you), `Session` (its Constraints bind your fixes too), and
`## Review`. It is git-ignored: write to it at once, never commit it. You were given one job: `review fixes` or `lint`.

**If the tree is dirty on entry**, a previous delegate died mid-step: discard the uncommitted work
per [discard.md](discard.md), then start.

## Stopping and returning

You return exactly one line, and the tree is clean and committed whichever it is. These three are
the only ways to end your turn: some fixes done, a long turn, or a summary that announces the next
fix is not one — commit and do that fix.

- **`exit: <sha>`** — the job is done, and the slice's tests plus the targeted tests (the existing
  tests nearest the code you changed, picked with the runner's own file or directory filter) are
  green. Never the full suite.
- **`departure: <what, and why> at <sha>`** — a fix needs something the agreed Design does not
  describe or contradicts: a new interface or type, a changed boundary or contract. Test helpers, fixtures and a
  private helper an `extends` fix adds to consolidate its named instances are not departures. Stop, discard
  uncommitted work, and note it in `Current Position`.
- **`blocked: <what stopped it> at <sha>`** — a fix shows the slice needs splitting. Leave the tree green and committed.
  Not an `extends` fix you gave up on per *Every step*: move it to `Open at cap` as `deferred to a
  refactor PR: <pattern>` instead of `fix discarded`, add `refactor PR needed: <pattern> — <instances>` to `## Later-PR Discoveries`,
  and go on with the rest.

## Every step

Start each fix from a clean tree. An `extends` fix that changes production code outside this
feature's earlier slices first breaks each instance once, runs the targeted tests and restores it;
an instance no test turns red is pinned before the fix: invoke `backfill-tests` (a bug it finds
stays xfail and goes to `## Later-PR Discoveries`), commit the pins alone as `slice-tdd: pin <what>
before review fix`, and return here. Pinning past a few commits counts as giving up on the fix.
Then make the fix, run the targeted tests, and commit it alone when they are green: `slice-tdd: review fix — <what>` or `slice-tdd: lint fix — <what>`. A step that breaks a
test that passed before it and survives one repair attempt is discarded per
[discard.md](discard.md); retry it once in smaller steps, and if that fails too, give up on it.
A fix moves every comment on lines it adds or rewrites to the rung a comment finding names, else
where *Comments* in [refactor's standard](../../refactor/references/standard.md) puts it; its log
is `Learned`.
Never touch a test except to fix a finding about that test, or to change the structure of a test
a fix reshapes or an `extends` finding names, assertions unchanged. Log every test outside the
slice you touch on `## Earlier Tests Updated`. Never weaken an assertion to make a
fix pass. A fix to a test or proof (assertion, recorder, harness) names in its commit message
the failure it can no longer detect.

## Job: `review fixes`

Work through `## Review`'s `To fix` list. Move each entry, once its fix is committed, to `Fixed` (one line: what
changed), or — one you had to give up on — to `Open at cap` as `fix discarded: <finding> — <what
entangled>`. Leave `To fix` empty, then return. An entry whose fix `git log` already shows, above any `revert abandoned …` commit, was
applied by a delegate that died: check it and move it.

## Job: `lint`

1. Find the project's lint command — check the project's scripts, Makefile, CI config and linter
   config files — and record it in Session's `Lint command`. None found: write `none found` there
   and in `## Review`'s `Lint` line, and return `exit`.
2. Run it over the slice's changed files only.
3. Fix every finding you can, one step each, per *Every step*.
4. Record the rest in the `Lint` line, each with a one-line reason it stays (a false positive, a
   rule the surrounding code already breaks deliberately, a fix that would need a departure).
   `clean` if none remain. Then return.
