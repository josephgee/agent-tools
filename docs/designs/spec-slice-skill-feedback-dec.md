# Feature Spec: slice-tdd / slice-loop fixes from Dec 3–17 sessions

- **Kind**: bug fix
- **Status**: delivered 2026-12-17 — PRs #3–#10 (GitHub stack #11). Criteria below are as
  re-agreed during the build: the signed-off proof-test and net-file criteria were merged into
  AC1, and AC2 is left as a gap.
- **Sources**: Joe's feedback note (2026-12-17), quoting sessions Dec 3, 10, 14, 15, 16
  (ACT-1442); `skills/slice-tdd/`, `skills/slice-loop/`, `skills/pin-impacted-flows/` as of
  b8b3868.

Rebuilt from the session record after the working copy was deleted at cleanup; kept here because
it records the failures each rule answers — the evidence a later edit needs before cutting one.

## Problem

Joe, running slice-loop with slice-tdd as the guest, hit five recurring failures, each after a
memory or rule about it already existed — so guidance alone was not holding; each needed a step
the skill makes the agent take.

1. Slice-only proof tests (can't fail, or assert a negative: "shows no lock", "no gate decision",
   "eight hris write rows") reached the commit (ACT-1442, Dec 16).
2. Regression-net files (`registration_net`) landed in commits nobody decided on (Dec 14, 15),
   despite a keep-or-drop question already asked at net-laying time.
3. Acceptance specs and PR videos passed without showing their named state — no lock on the
   buttons (Dec 3), menu never opened, row with no certificate to show locked (Dec 14).
4. Verbose code comments survived design review (Dec 3, Dec 10): "Lotsa comments, did they all
   really pass design review?"
5. slice-loop's and slice-tdd's prompts asked no real question, gave too little to judge, or asked
   what a command would answer ("why is this a question? Just run `yarn e2e testname`").

## Acceptance Criteria

- **AC1** — Joe, reading a PR diff, finds only tests that would belong in the suite had the code
  always been this way; every change-only test is absent from it and listed in the handback as
  proven, not kept. Every test the PR produces, net proofs included, is labelled when written:
  **always-there** — written as the test you wish the suite already had, named and shaped like its
  neighbours — or **change-only** — there only because of this change (a removed feature's
  absence, the complement of a positive test, a before/after comparison; for a negative, one that
  would still pass had the feature never been written, unless it pins a guard the slice adds). A
  net proof is always-there wherever that catches the break; change-only only where it can't. When
  the PR is presented, Joe is asked keep-or-drop, with a recommendation, for each always-there net
  proof not yet kept; change-only ones are dropped and listed, not asked.
  - e.g. a slice that removes a feature; tests prove it no longer happens → change-only: not in
    the diff, listed as proven, not kept
  - e.g. "unlocked rows show no lock" beside "locked rows show a lock" → change-only (ACT-1442,
    Dec 16)
  - e.g. the eight "no HRIS write" rows → change-only (ACT-1442, Dec 16)
  - e.g. a pin written before changing untested code → always-there: in the diff
  - e.g. a file named `registration_net` → never produced (Dec 14)
  - e.g. a proof that registration still works → a new spec file beside the registration page's
    existing one, named for that behaviour, untracked; PR presented with "keep the registration
    proof? recommend keep: read-only, normal runner" — Joe says drop or doesn't answer → not in the
    diff (Dec 15: "you haven't cluttered the history with those before")
- **AC2** — merged into AC1 during the build.
- **AC3** — Joe, reading a PR diff, finds no added comment that refactor's comment standard
  (`skills/refactor/references/standard.md`, *Comments*) would not keep; each that survives is
  listed when the PR is presented, one line with why it stays. The standard migrates a comment's
  information rather than deleting it: remove the hazard (make the misuse impossible to write, or
  pin it), else say it in code structure, else put decision context in the commit message, else
  keep a one-line comment as `comment kept: file:line — <what blocked removing it and naming it>`.
  - e.g. a comment restating the next line → its meaning moved into a name; not in the diff
    (Dec 3)
  - e.g. a vendor-quirk warning no structure can carry → kept, and listed at presentation
- **AC4** — Joe, reading any prompt slice-loop or slice-tdd puts to him, finds one question naming
  the choice, the options, what he needs to judge them, and a recommendation with its reason. What
  a read-only command or one sensible answer settles is done and reported, not asked; anything that
  leaves the machine, discards work the agent didn't write, edits the plan or ledger, chooses or
  abandons a strategy, or runs a mutating proof always asks.
  - e.g. whether an acceptance spec passes → the agent runs `yarn e2e testname` and reports
  - e.g. strategy for a PR → "`acceptance` or `direct` for the CSV export PR? Recommend
    `acceptance`: it adds UI you'd verify by hand."
  - e.g. a "needs deciding" item stated as a bare finding → never shown ("your things that need
    deciding have no questions in them")

## Constraints

- Each skill edit deletes before it adds, and its commit message states the net line count —
  `AGENTS.md`, *Writing or editing a skill*.
- Every skill stays conformant to the Agent Skills specification — `AGENTS.md`, *Rules*.

## Out of Scope

- Failure 3, specs and videos not reaching their named state — Joe: an environment problem where
  he works, not a skill defect.

## Deferred

None.

## Assumptions

None.

## Design Hypothesis (as built)

- The keep question moved from net-laying time to PR presentation; proofs are laid untracked in
  new files, so keeping one is committing it.
- Comment judgment runs in slice-tdd's blind review and slice-loop's boundary review, pointing at
  refactor's standard, never copying it.
- The prompt rule is a check on the draft before any message that stops for the user, with a short
  copy in each skill's rules-in-force header.
