# Backlog

Improvements noted but not yet started. One entry per item: what's wrong, where it shows up, and
what finishing it produces. Delete an entry when it ships; the commit records it.

## Slice vs PR vocabulary

- **Problem**: `slice-plan/SKILL.md` defines a slice as behavior and a PR as the unit of review
  (usually a slice, sometimes a refactor/scaffolding change). `references/slicing.md` uses "slice"
  for the unit of review, refactors included. slice-tdd says "slice" for what it's handed.
- **Why it matters**: slicing.md is read at the moment PRs get drafted, which is where the two
  meanings get mixed up.
- **Done when**: slicing.md says "PR" for the unit of review and keeps "slice" for behavior, matching
  `SKILL.md`. Its legacy-`tdd` note gets resolved one way or the other.

## The orchestrator should own acceptance tests, not the builder

- **Problem**: slice-tdd writes the acceptance tests for the PR it then builds (ACCEPT), so the
  builder sets its own bar. Control runs the wrong way: the host should hold the builder to the
  acceptance tests.
- **Precedent**: slice-loop already does this for the regression net. It lays the net in a
  subagent, before any code, and no executor may edit a net proof.
- **Also fixes**: `direct`, `hand` and `navigator` PRs currently get no acceptance tests at all.
  If the host owns them, every strategy is held to the same proof.
- **Done when**: slice-loop writes each PR's acceptance tests before handoff, the handoff block
  passes them as read-only, and slice-tdd's ACCEPT is gone or reduced to consuming them.

## Thinner steel threads, less human cutting

- **Problem**: most of the human time in slice-plan goes into cutting the steel thread thinner and
  thinner by hand.
- **Current logic**: slicing.md, *The first slice*: three drafting passes (no qualifiers, cross each
  seam the existing way, cut only to remove an unknown) and the `New` field's
  `mechanism — …; beyond it: none` target.
- **Direction**: find the cuts the human keeps making and make the skill make them before the gate,
  e.g. a fresh-subagent critique of the drafted thread against those passes.
- **Done when**: under-specified for now. First step is to collect the cuts made in the next few
  planning sessions and name what each one was.

## A visual of a flow in progress

- **Problem**: following a feature through the flow means reading the spec, plan, ledger and state
  files as raw markdown. A graphic view would show it at a glance, e.g. the local files rendered as
  a page with phase tabs.
- **Constraint from the dev-flow page**: no hand-set "you are here" marker (it drifts from the real
  files) and no skill pushing its state to a page. A view that reads the files on disk avoids both.
- **Done when**: under-specified, needs design. First step is a sketch of the one view that would
  have saved a lookup this week.
