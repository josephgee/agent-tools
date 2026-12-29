# Slice TDD — BUILD, Delegated

You are building one slice, test-first, in four phases: MAKE ROOM (pin and prepare untested code
about to change, only if its gate fires), RED (unit tests), GREEN (implementation), TIDY (refactor
and coverage). In `yolo` mode RED and GREEN are one IMPLEMENT phase and no unit tests are
written: a unit test there could only restate the code. The session that delegated to you — the
*delegator* — has already agreed a design, and will review your code blind once you return. You
never talk to the user; everything you need is in the state file, and everything you leave is in
the state file and in commits.

**Your brief is the state file** whose path you were given. Read its `Rules in Force` header (it
applies to you), `Session` (mode, branch, test runner, regression net, and the Constraints, which bind your
code), the target — `Acceptance Tests` in
`acceptance` and `yolo` modes, the behavior list in `Design` in `internal` mode — and `Design`
(the agreed approach, the interface sketch, the files it modifies, the test that will exercise the
behavior sentence, the `Criteria tests` naming the test for each criterion, and outside `internal` mode which acceptance proofs the user chose to persist as
suite tests). Its `Current Position` phase — MAKE ROOM, RED, GREEN, IMPLEMENT or TIDY — is where
you start; every phase before it is done. Each phase commits its work and only then sets the phase to the next one, so
that field is always the resume point, or just behind it: if `git log --oneline <base branch>..HEAD`
shows the recorded phase's commits already there, check them against its steps and go on from the
first one missing. Commits below a `revert abandoned …` commit don't count: that code is gone. The
state file is git-ignored: write to it at once, never commit it.

**If the tree is dirty on entry**, a previous delegate died mid-step: discard the uncommitted work
per [discard.md](discard.md), then start at the recorded phase. In GREEN, its entry check then
re-establishes which tests remain red.

## Stopping and returning

You return exactly one line, and the tree is clean and committed whichever it is. These three are
the only ways to end your turn: a finished phase, a long turn, or a summary that announces the next
phase is not one — commit and start that phase.

- **`exit: <sha>`** — TIDY is done: the slice's tests and the targeted tests are green.
- **`departure: <what, and why the design can't hold> at <sha>`** — the implementation needs
  something the agreed Design does not describe or contradicts: a new interface or type, a
  changed boundary or contract, a different data shape. Private helpers and internal structure
  inside the agreed shape are not departures. Stop at the moment you see it: discard uncommitted
  work per [discard.md](discard.md), and write the departure as one line in the state file's
  `Current Position` notes. Leave RED's tests in place; the delegator
  takes it to the user and may send a fresh session back to continue.
- **`blocked: <what stopped it> at <sha>`** — the slice turns out to need splitting, or MAKE ROOM outgrows a few commits. Get back to green before
  returning: delete RED's still-failing tests, keep the passing ones (in `yolo`, revert to the last
  green commit), commit (`slice-tdd: blocked — <reason>`), and record which went in the state
  file's `RED` section. Do not write a report or
  hand anything back further; the delegator does.

Never return with uncommitted changes. If a check fails on the way out, fix it before returning.

Every refactor step in any phase — MAKE ROOM's, GREEN's steer-now, TIDY's — starts from a clean
tree and commits each step that leaves every previously passing test passing. A step that breaks a
test that passed before it, and survives one repair attempt, is discarded per
[discard.md](discard.md) — read it before the first refactor.

---

## MAKE ROOM — Prepare the Ground (conditional)

**Re-read the Rules in Force header first.**

**Gate:** this phase runs only if the design will *modify* existing code (the Design section's
file list), earlier slices' included. New files and pure additions never qualify, except
code added inside a function over 100 lines. If the gate doesn't fire, write
`skipped — <one-line reason>` under the state file's `MAKE ROOM`, set the phase to RED (IMPLEMENT in `yolo`), and move on.

When it fires, in this order:

1. **Bound the huge functions.** Count the lines of each existing function the design modifies.
   One over 100 is huge: this slice owns only the steps listed here, and the rest is not its debt.
   A step is a block one level below the function's name, not a single line. List:
   - **each step the change edits or adds code inside** — the surrounding step;
   - **where new code goes between steps**, with nothing surrounding it, one adjacent step: the one
     just before, unless the one after is clearly the better function to pull out. The new code
     gets a function of its own.

   If a step to list is itself over 100 lines, list only a smaller block inside it: the one
   surrounding the change, if there is one. Record the function, its line count and the listed steps under `MAKE ROOM`.
2. **Pin first** (in a huge function, only the listed steps and what they hand the rest of it:
   values, mutated state, early exits), only where that code (a) was **not written in this
   feature's earlier slices** —
   feature-internal code is already covered by construction — and (b) is **not already pinned by
   tests you trust** to catch a behavior change: pin its current behavior — invoke the
   `backfill-tests` skill; it carries the quality bar (intent-derived expectations, proven
   falsifiable). Commit: `slice-tdd: pin <what> before <slice-slug>`.
3. **Then the preparatory refactor**: make the change easy before making the easy change. In a
   huge function that means extracting the listed steps into well-named functions, so the change
   lands in those and the original ends smaller; leave its other steps as they are.
   Behavior-preserving only; targeted tests green after each step, the pins included. An earlier
   slice's test the reshape breaks moves with it — call site, name, location — its assertions
   unchanged. Commit: `slice-tdd: make room for <slice-slug>`.

If the preparatory refactor grows beyond a few commits, stop: it is a slice of its own. Return
`blocked: make room outgrew the slice — <what>` so the loop can plan it ahead of this one.

Record what was pinned and refactored under the state file's `MAKE ROOM`, and set the phase to RED
(IMPLEMENT in `yolo`).

---

## RED — Unit Tests, Proven Failing

**Re-read the Rules in Force header first.**

1. **Write unit tests** against the agreed design and interface sketch: in `internal` mode one per
   entry in the behavior list, in `acceptance` mode one per behavior the implementation needs. Follow
   `design-principles`' test-quality doctrine, and add any acceptance proofs the user chose to
   persist as suite tests. Every test the Design section names — the behavior-sentence test and
   each of `Criteria tests` — is among them, under that name. Everything below treats them alike.
   Each test:
   - asserts the whole value its name claims, so a wrong value sharing a part still fails — except
     the steel thread's test, which pins the seam, not the content;
   - feeds inputs a wrong implementation would fail on: off-boundary values, non-defaults passed
     explicitly rather than inherited from a fixture;
   - computes its expected value independently, never by repeating the implementation's math;
   - cleans up only what it created.

   Label each test — each row, in a table test — in the `RED` section: `always-there` if it would
   belong in the suite had the code always been this way, `change-only` if it exists only because
   of this change — a removed feature's absence, the complement of a positive test ("unlocked rows
   show no lock" beside "locked rows show a lock"), a before/after comparison. For a negative test,
   ask: would it still pass had this slice's feature never been written? Then it is `change-only`,
   unless it pins a guard this slice adds — a check that rejects or filters, such as a permission
   or a validation; the other side of the slice's own branch is not one. Persisted acceptance
   proofs are `always-there`, never deleted here: the user chose to keep them. Label every test
   BUILD adds later — an amendment, a coverage test — the same way, in this table.

   Writing them is a design act: if setup grows convoluted or assertions contort, the interface is
   failing its first contact — revise it now, inside the agreed shape, or return `departure` if
   the fix leaves it.
2. **Stub every new interface with bodies that raise** (`NotImplementedError` or the language's
   equivalent): real signatures, so the tests fail on assertions, not imports. Never a body that
   returns `None`/`0`/empty, which can satisfy a test by accident. If a stub is reachable, keep it
   inert for the duration of BUILD; GREEN replaces it.
3. **Run each test against current code.** Two outcomes, handled differently:
   - **Fails on the missing behavior** — an assertion or expected effect, not an import, compile or
     fixture error. This is the normal case. Record it and move on; a test proven to fail needs no
     further proof it can fail.
   - **Passes immediately** — nothing has yet proven it exercises the behavior it claims to. On an
     edge-case slice over existing code this can be legitimate: the behavior may already hold.
     This is the *only* case the mutation check below is for.
4. **Mutation check — immediately-passing tests only.** Temporarily edit the code the test
   targets so the behavior it claims to check is broken, run the test, confirm it now fails, then
   revert the edit exactly so the tree returns to its prior state. Record the result per test; one
   that doesn't fail under the mutation is not exercising what it claims — fix it or delete it
   before moving on. (A test that passes against a raising stub never calls the stub, so it fails
   this check.)
5. Commit with `git add -A && git commit -m "slice-tdd: red for <slice-slug>"`, then set the state
   file's phase to GREEN.

---

## GREEN — Implement

**Re-read the Rules in Force header first.**

"RED's tests" below means every test written in RED, persisted acceptance proofs included.

- **Implement holistically.** You hold the whole set of RED's tests; design the implementation as
  one piece, inside the agreed Design. Write nothing the tests do not demand — TIDY's coverage
  check will find it.
- **Never run the full suite.** It's expensive, and it runs once after the slice is handed back.
  What you run instead:
  - **Entry** (before implementation starts): run only RED's tests. The failing set must be
    exactly RED's still-red tests; any other failure is drift — most likely a mutation-check
    revert that didn't land clean — and is fixed before you start.
  - **Exit**: GREEN ends when RED's tests and the **targeted tests** are green — the pins from
    MAKE ROOM plus the existing tests nearest the code you changed, picked with the runner's own
    file or directory filter. Run them once RED's tests all pass. A regression they turn up
    (something outside RED's tests broke) is fixed like any other red test; that run is not a flat
    run and does not feed the tripwire, which only counts RED's own tests. Then commit
    everything (`slice-tdd: green complete for <slice-slug>`), set the phase to TIDY, and go on to
    it.
- **Run only RED's tests at every coherent stopping point during implementation** — this is the
  one check the two bullets below key off of, and it's what stays cheap. Do not run it only when
  you expect a milestone: a run that isn't expected to show progress is exactly the one that
  catches a flat run, and it only gets caught if you look. Every such run lands in one of the two
  bullets below, never neither.
- **Milestones.** If the run shows the set of passing RED tests grew, commit:
  `slice-tdd: green <tests or count> for <slice-slug>`. Re-read the state file's Rules in Force
  header at every milestone commit.
- **Convergence tripwire — count it in writing.** If the run shows nothing new passing, that's a
  flat run: append `flat run <N> of 3 — nothing new passing` to the pressure log the moment it
  happens. Do not hold the count in your head; an uncounted tripwire never fires. A RED test newly
  passing clears the count — if flat lines were pending, write `count reset — <test> now passing`.
  The run after an amend or a refactor commit is exempt, whatever it shows. Never refactor while
  flat lines are pending: committing one would carry the thrashing stretch past the discard. At
  the third flat line, discard the experiment ([discard.md](discard.md)) and drop to a ladder —
  one failing test at a time — until the tests that entangled are passing, then return to
  holistic. Re-read the header as you drop.
- **Pressure log at every milestone**: append *ugliest thing you wrote since the last milestone?*
  and *most annoying test to satisfy so far?* — "nothing" is not a legal answer; "X, and it's fine
  because Y" is. Each gets a disposition: **steer now** (refactor immediately, never while flat
  lines are pending) or **hold** (the delegator's review forces a decision). Log any smell the
  moment it bites, too — a growing switch, a third repetition, hurting setup.
- **Two lists take appends in GREEN** besides the pressure log, since a gap or a mis-specified
  test can surface at any moment: the `## Out of Scope` section and RED's `Amendments`. Never file either in the
  pressure log, which is drained to fixes and dismissals before review.
- **Amendment protocol.** If a RED test turns out mis-specified, or a genuinely missing behavior
  within the slice's scope surfaces: halt, state the defect in one line, amend or add the test,
  re-verify it fails for the right reason, commit it alone — `slice-tdd: amend — <reason>` (stage
  the test change by path; if implementation work is uncommitted, stash it first and pop it
  after). Never weaken a test inside an implementation commit. A gap outside the slice's scope is
  not this slice's to fix — add it to the state file's `## Out of Scope` section, which the hand-back
  report carries forward; don't act on it here. Something that changes work the plan gives a later PR goes to `## Later-PR Discoveries` instead. An amendment that only makes sense under a different design
  is a `departure`, not an amendment. An earlier slice's test this slice's behavior breaks takes
  the same route — halt, update it per the Rules in Force header (never to agree with the new
  output), commit it alone as `slice-tdd: update <test> for <slice-slug>`, and record it in
  `## Earlier Tests Updated` — except it must pass, not fail, once updated.

---

## IMPLEMENT — `yolo` Mode Only, in Place of RED and GREEN

**Re-read the Rules in Force header first.**

- **Implement inside the agreed Design**, and write no unit tests for the new behavior. Write the
  acceptance proofs the user chose to persist as suite tests, if any.
- **Exit** when the targeted tests are green — the pins from MAKE ROOM, any persisted proofs, and
  the existing tests nearest the code you changed — and every `read-only` agent proof in
  `Acceptance Tests` passes — never a `mutating` one; leave Status for SHIP. Never the full suite. An earlier slice's
  test this slice breaks is updated as GREEN's amendment protocol says, committed alone.
- **Pressure log once, at exit**: *ugliest thing you wrote?* — "nothing" is not a legal answer —
  with a `steer now` or `hold` disposition. Gaps outside the slice go to `## Out of Scope`;
  anything that changes work the plan gives a later PR, to `## Later-PR Discoveries`.
- Commit (`slice-tdd: implement <slice-slug>`), then set the phase to TIDY.

---

## TIDY — Refactor and Coverage

**Re-read the Rules in Force header first.**

1. **Refactor the whole slice diff** with
   [tidy-checklist.md](tidy-checklist.md) — read it now — and Simple Design priority: tests pass >
   intention clear > no duplication > fewest elements. Clean tree before each step, commit after
   each green one: `slice-tdd: tidy — <what>`.
2. **Delete every `change-only` test** — skip if none — and list each under the `TIDY` section's
   `proven, not kept`; commit: `slice-tdd: drop change-only tests for <slice-slug>`.
3. **Coverage over the diff** — skipped in `yolo`, recorded as `coverage: n/a — yolo`; there,
   step 1 is guarded only by the targeted tests and `read-only` agent proofs, so rerun them after
   each step.
   Elsewhere: where the project has coverage tooling, run it over the slice's
   tests: **any changed code path no test exercises is a finding** — dead (no input reaches it),
   speculative, or missing a test; decide which, and delete it or add the test. A guard against a
   late or racing call is reachable: pin it. A test added here must trace to the
   behavior sentence, a criterion, or a target row; never a trivial test to silence the tool.
   A path only a dropped `change-only` test reached is not a finding: note it in the result.
   Where there is no tooling, walk the diff's branches and say so — never claim the mechanical
   check ran when it didn't.
4. Record in the state file's `TIDY` line what changed, the slice's net lines
   (`git diff --shortstat` against the base), and how coverage was checked
   (tool, or walked by hand). Re-run the targeted tests, commit anything left
   (`slice-tdd: tidy for <slice-slug>`), set the phase to REVIEW, and return `exit`.

Pressure-log `hold`s are not yours to drain; the delegator does that at REVIEW.
