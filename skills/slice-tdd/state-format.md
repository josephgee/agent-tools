# Slice TDD State File Format

Path: `.agent-plans/slice-tdd-<feature-slug>-<NN>.md`, with the feature slug and
two-digit slice number the host handed over.

---

```markdown
# Slice TDD Session State

## Rules in Force

Copied verbatim, never edited. Re-read before the design gate, at each BUILD phase, every GREEN
milestone and ladder drop, each delegate's return, each REVIEW round, and SHIP.

- `acceptance`: acceptance tests first, human proof never weakened, no BUILD until the user agrees.
  `internal`: the behavior list is the target; a departure goes to the user when BUILD returns it.
  `yolo`: `acceptance` with no unit tests; its acceptance proofs are the only proof, never weakened.
- The main session triages and asks; delegates research, review, build and fix; reads results and
  this file, never the diff. Every stop: one question, options, pick and why; do what a read-only
  command or one sensible answer settles; the gate, a departure and a `mutating` proof ask.
- Save to this file whatever is decided or found at once, before the next action or question; never
  commit it. Marking a step done is the exception: commit its work first, then mark it.
- Keep existing behavior the slice sentence doesn't change; reshape structure, earlier slices'
  included. An earlier test it breaks: fixture first, else narrow, never weaker; committed alone.
- Pin untested code before changing it: MAKE ROOM's, and an `extends` fix's instances. New interfaces get raising stubs; a RED test
  that passes immediately gets a mutation check. Touch a test in GREEN only by amendment, committed
  alone. Never the full suite. Pressure log at each milestone, "nothing" is not an answer. Each
  flat run is a written `flat run N of 3` line; at three, discard. TIDY deletes first, drops `change-only` tests, then checks coverage.
- REVIEW is blind; a `structural-if-fixed` fix earns a fresh round, max three. Backlog, never fix,
  a finding that tightens an earlier test or asks for behavior this slice lacks; an `extends`
  finding that holds is fixed, structure only, with its existing instances.
- Session's Regression net proofs join every targeted-test run, whatever a phase lists. Never weaken
  one: move it structure only, prove it red again, rewrite its Session path. Untracked ones stay put.
- Hosted: write neither the plan nor any file of the loop's, commit as you go, no squash or PR; hand back with a report. SHIP gates on
  acceptance tests (not `internal`), unit tests, lint and review together.

## Session
- **Mode**: acceptance | internal | yolo
- **Branch**: <the branch the host cut, from the block>
- **Base branch**: <from the block — this slice's review diff base>
- **Slice**: <feature-slug> <NN> <slice-slug>
- **Report path**: <from the block>
- **Slice behavior**: <the one-sentence behavior from the block, copied verbatim>
- **Criteria advanced**: <each, with its full text and examples, from the block>
- **Constraints**: <from the block, copied verbatim — they bind this slice, and delegates read
  this file, not the block>
- **Design**: <path from the block, or none — context for DESIGN, never binding>
- **Plan**: <path from the block — read-only context: its later PRs are not this slice's work>
- **Test runner**: `<command>`
- **Regression net**: <from the block, verbatim, each proof with its break> | none
- **Lint command**: `<command>` | none found
- **Started**: YYYY-MM-DD
- **Last updated**: YYYY-MM-DD

## Acceptance Tests

<!-- omit this section in internal mode. -->

| Behavior | Human proof | Agent proof | Status |
|---|---|---|---|
| <one sentence> | <steps + expected observation, whatever form proves this behavior> | <same steps run by the agent, or an equivalent> — `read-only` \| `mutating` | pending |
| <one sentence> | <what a human does and looks at> | *(blank — no agent mechanism proves this without weakening the human proof)* | pending |

## Design

**Behaviors** (internal mode only — the slice's target; each traces to the behavior sentence or
a criterion):
- <one sentence, no "and">

**Interface sketch**: <names, signatures, types, errors, as consumers see them; new parameters,
dependencies and globals with each receiving layer; each branch decision and where it is made>

**Files modified**: <paths the design changes — MAKE ROOM's gate reads this>

**Behavior-sentence test**: <the suite test that will exercise the slice's behavior sentence — in
yolo, the acceptance row that proves it>

**Criteria tests**: <one line per criterion advanced: `<ID>` — the test or table-test row (in yolo,
the acceptance row) that satisfies it>

**Design review**: <findings, each fixed or dismissed with a reason — or "clean, nothing to
fix">

**Acceptance proofs persisted as suite tests** (asked at the gate): none | <which rows,
and why>

**Gate**: <empty until DESIGN step 4> | not yet reached | rework: <the pushback> | passed on YYYY-MM-DD | none (internal)

<Design doc substance — approach, trade-off considered and rejected with the deciding line,
link to a throwaway skeleton if one was built and where it went (deleted, or kept as a
reference — say which). A departure agreed with the user after BUILD returned one is appended
here.>

## MAKE ROOM

- skipped — <one-line reason the gate did not fire> | pinned: <what, commit> ; refactored: <what,
  commit>
- huge: none | `<function>` — <N> lines — <steps listed>

## RED

<!-- omit this section in yolo mode. -->

- **Unit tests** (one row per test — mutation check only appears on a row that passed
  immediately):
  - `<test name>` (or `<test name>[<row>]`) — always-there | change-only — fails on: <what was missing> ✓
  - `<test name>` — always-there | change-only — passed immediately — mutation check: <what was broken, confirmed failed,
    reverted> ✓
- **Amendments**: <any, with the one-line reason each>

## Pressure Log

Appended during GREEN (at each milestone, whenever a smell bites, and at every flat run) or once at
IMPLEMENT's exit in yolo, and at TIDY for a huge function that didn't shrink; drained to empty at REVIEW step 0 — every `hold` ends as a fix or a dismissal with a reason.

- flat run 2 of 3 — nothing new passing
- count reset — `<test name>` now passing
- <ugliest thing / most annoying test — one line> — **steer now**: <what was done>
- <one line> — **hold**: <why it waits for REVIEW>
- <what entangled> — **discarded**: <restored to <sha>>

## Out of Scope

Appended during GREEN and TIDY whenever a gap or an unpinned deletion candidate surfaces that is real but not this slice's to fix, one line
each. REVIEW copies these into `## Review`'s `Out of scope` list when it creates that section.

- none | <gap — why it is not this slice's>

## Later-PR Discoveries

Appended by DESIGN, BUILD and the fix delegate whenever something learned changes work the plan
gives a later PR, one line each. The hand-back report carries it to the host.

- none | <discovery — which later PR it affects> | `refactor PR needed: <pattern> — <instances>`

## Earlier Tests Updated

Appended whenever this slice changes a test outside its own (MAKE ROOM, GREEN, IMPLEMENT or a
review fix) or moves a net proof, one line each. The hand-back report carries it to the host.

- none | `<test>` — <fixture or call site changed | narrowed | deleted | restructured>, and why — <commit>
  | `net moved: <old> → <new>` — red against <break> — <commit>

## TIDY

- proven, not kept: none | <each `change-only` test deleted>
- <what the whole-diff refactor changed and deleted>; net lines: +A −D; huge: none | `<function>` <N before> →
  <N after>; coverage: <tool and result | walked by hand — no tooling>

## Review

<!-- Add this whole section when REVIEW starts, not at creation: its presence tells a resumed
main session that REVIEW has started. -->

- **Rounds**: <N, plus `triaging` until its every finding is in a list; what triggered each extra round — a `structural-if-fixed` fix, and which>
- **To fix**: <finding — `structural-if-fixed` | `local`, plus `extends`, one line each; the fix delegate empties
  this list>
- **Fixed**: <one line each, written by the fix delegate>
- **Dismissed**: <finding — reason, one line each, pressure-log `hold`s dismissed at step 0
  included; the host shows every one to the user>
- **Backlogged**: none | <finding — why it is not this slice's, one line each>
- **Open at cap**: none | <structural findings still open after round three,
  `fix discarded: <finding> — <what entangled>`, and `unreviewed: <change>` for every fix applied
  after the last review round ran — that round's fixes, lint fixes, SHIP's fixes>
- **Out of scope**: none | <copied from `## Out of Scope` when this section is created>
- **Lint**: clean | none found | <findings left unfixed, each with its reason>

## Learned

<Decision context worth carrying into the squash commit, and `comment kept` lines, or
"no surprises". The report carries it to the host, which folds it into the squash commit.>

## Current Position
- **Phase**: <ACCEPT | DESIGN | MAKE ROOM | RED | GREEN | IMPLEMENT | TIDY | REVIEW | SHIP | HAND BACK> — set to the
  phase that comes next once a phase's work is committed, so it is always where work resumes
- **Notes**: <a `departure`, as one line; otherwise empty>
```

---

## Notes on Use

- **The target is written once and only its Status column changes after** — ACCEPT's table at
  SHIP; the behavior list not at all. A change to a row's behavior means the slice's scope moved,
  which goes back through the host, not a silent edit.
