# Feature Spec: Flow observability

- **Kind**: feature
- **Status**: delivered 2026-12-23 — #14–#19, #21–#28, #30–#32 (stack #33). Acceptance criteria are as the plan left them, with amendments marked in place.
- **Retired**: 2026-12-24. The hook, `flow-report` and `docs/flow-report/` were removed; the last
  version is at `158f45d`. Timings didn't show what to change: over 52 slices, what cost attempts was
  corrections, and the hook logged neither answers to the agent's questions nor why work came back.
  The `flow-retro` skill reads both from session transcripts, with nothing to install.
- **Sources**: conversation; `docs/workflow.md`; `docs/flow-view/README.md`; `skills/slice-loop/ledger-format.md`

## Problem

Joe runs features through feature-spec → slice-plan → slice-loop → slice-tdd and can't see where
the time goes: which steps are bottlenecks, which perform poorly, how long each takes. Today the
only time data in the flow's own artifacts is a date-granularity **Last updated** field
(`skills/slice-loop/ledger-format.md:63`); flow-view shows *where* the flow is, not *how long*
anything took (`docs/flow-view/README.md`). The plan files are untracked and deleted at cleanup
(`AGENTS.md`), so even that record is lost once a feature ships.

What Joe wants out of it (conversation): **time and effectiveness**, not token or money cost —
where wall-clock time goes, and which parts of the flow do their job poorly. The decision it
informs: which skill or step to fix next.

**Effectiveness**, as Joe defines it (conversation): anything that makes Joe fix the path or the
product — multiple tries, corrections, rework. A step is ineffective in proportion to how often it
needs him to step in, whether or not the flow's own artifacts record the intervention (a
correction typed in chat counts as much as a rolled-back strategy).

**Scope of view** (conversation): across features — patterns show which step to fix — with each
feature still inspectable on its own, since some issues are feature-specific.

## Acceptance Criteria

The surface is left open (see Design Hypothesis); "the report" means wherever Joe reads it.
A **step** is: the spec, the plan, each PR, and within a PR each slice-tdd phase (ACCEPT, DESIGN,
MAKE ROOM, RED, GREEN or IMPLEMENT, TIDY, REVIEW, SHIP) and each slice-loop stop.

- **AC1** — Joe, reading the report, sees each flow step's running time — wall-clock time while
  the agent (session or subagent) was working, which is time Joe waits on it — across finished
  features. Time the agent spends waiting for Joe's input is not counted.
  - e.g. 6 finished features → "slice-tdd · ACCEPT: median 22m, max 51m (6 features)"
  - e.g. agent reaches the design gate at 18:00, Joe answers at 09:00, the build then runs 25m →
    DESIGN's time excludes the 15h; MAKE ROOM onward counts 25m
- **AC2** — Joe, reading the report, sees each step's count of interventions (a try repeated, a
  correction, rework) across finished features, and in how many features they occurred
  - e.g. "slice-tdd · design gate: 9 interventions in 4 of 6 features"
- **AC3** — Joe can open one feature and see its steps in order with their running times, and each
  intervention with what he said or did
  - e.g. feature `csv-export` → "PR 03 · slice-tdd · 2 corrections: 'test it through the CLI,
    not the function'; 'timezone column goes last'"
- **AC4** — Joe, reading the report, sees each slice-tdd phase's commit count beside its time,
  per slice and across features
  - e.g. PR 02 → "TIDY: 38m, 9 commits"; PR 04 → "TIDY: 12m, 2 commits"
  - e.g. across 6 features → "MAKE ROOM: median 4 commits, max 11"
- **AC5** — Joe, reading the report, sees cycle time: from each request he makes to the flow
  delivering him something to look at — a question, a gate, a slice to review, a plan to agree —
  per feature and across features, labelled by what was delivered
  - e.g. Joe says "build PR 03" at 10:02 → the review stop presents the slice at 10:49 → one
    cycle, "PR 03 → slice review: 47m"
  - e.g. across 6 features → "request → slice review: median 41m, max 2h10m"
  - e.g. Joe answers an interview question → the next question arrives 20s later → a cycle of 20s
- **AC6** *(amended by Joe 2026-12-21 at PR 10's gate: no finished/abandoned/in-progress status — the log has no signal for it, and per-PR samples make it unneeded)* — Cross-feature figures cover every feature in the log; a step counts once it has ended, and a step still running is left out of them. A feature in progress can still be opened on its own (AC3)
  - e.g. 3 features, one mid-PR 03's DESIGN → "3 features"; its spec, plan, PR 01 and PR 02 steps count, its PR 03 DESIGN does not
  - e.g. a feature abandoned after PR 02 → its steps count like any other's, unlabelled
- **AC7** — A step a feature never went through shows as absent, never as zero, and doesn't
  enter that step's cross-feature figures
  - e.g. 6 features, 3 started at slice-plan with no spec → "spec: median 35m (3 of 6 features)",
    not a median over 6 with three zeros
  - e.g. a PR the agent built directly → its feature view shows no slice-tdd phases for it
- **AC8** *(changed in planning: ends at merge, not "feature complete")* — Joe, reading the
  report, sees each feature's lead time from slice-plan start to its last PR merged, as the sum of
  its steps' running times (review fixes included), comparable across all features whatever their
  entry point; the spec is excluded from it and appears only as its own step (AC1)
  - e.g. feature with a spec (40m), plan → feature complete summing 5h12m, then review fixes 52m →
    lead time 6h04m
  - e.g. 6 features, 3 with no spec → "plan → merged: median 4h30m (6 features)"
- **AC9** — A step whose record is incomplete (session crashed or compacted mid-step, transcript
  missing) shows as "incomplete data" in its feature, is excluded from cross-feature figures, and
  the exclusion is counted beside the figure; features run before this feature existed don't
  appear at all
  - e.g. PR 02's TIDY lost its end time → feature view: "TIDY: incomplete data"; across features:
    "TIDY: median 18m (5 of 6, 1 incomplete)"
  - e.g. a feature shipped last month, before observability → not in the report
- **AC10** *(regression)* — Joe, running the flow, meets no new stop or question from any skill
  because of observability
  - e.g. slice-loop's review stop asks what it asks today, with no "rate this step" prompt
- **AC12** *(regression)* — Everything flow-view shows today still shows; it may gain things
  (`docs/flow-view/README.md`)
  - e.g. the current slice's tab, PR links and "no GitHub PR yet" labels behave as they do today
- **AC13** — The report covers one repo's features, and no repo's data appears in another repo's
  report
  - e.g. Joe opens the report in a work repo → agent-tools features are not in it, and vice versa
- **AC14** — A PR Joe builds by hand shows in its feature labelled "by hand" with no figures, and
  the feature's lead time (AC8) says it excludes it
  - e.g. PR 03 built by hand → feature view: "PR 03 · by hand"; lead time "5h12m (excludes 1
    by-hand PR)"

**Rounds** (AC15, AC16; settled by Joe 2026-12-20): a round starts at Joe's prompt sending the
work back — not at its first commit — and ends when the agent comes back to him for a decision:
re-presents the PR at the review stop, or pushes or hands back after publish. Prompts in between
are corrections within the round, judged and listed under that step (AC3). A round with no commits
still counts.

- **AC15** *(added in planning, not in the spec; rewritten by Joe 2026-12-20)* — Joe, reading the
  report, sees each published PR's **after publish** step — rounds, running time and commits, each
  round with the prompt that started it, and his corrections listed with what he said — per PR and
  across features. No count by source: the starting prompt shows where the feedback came from. A
  red suite fixed after publish counts; a held PR and a by-hand PR have no after-publish step.
  - e.g. PR 03 published; Joe passes on a review comment, corrects the agent 30 times over an
    hour, then it commits 3 times and pushes → "after publish: 1 round · 1h · 3 commits", started
    by "reviewer says the retry loop swallows errors", the 30 corrections listed
  - e.g. PR 03 published, nothing after → "after publish: —"
  - e.g. across 6 features → "after publish: median 1 round, 15m (4 of 6 features)"
- **AC16** *(added in planning; narrowed by Joe 2026-12-20)* — Joe, reading the report, sees each
  PR's **review fixes** step — rounds and running time — from his slice review at slice-loop's
  review stop, per PR and across features. Work after publish is AC15's, not this step's.
  - e.g. PR 03 → sent back at the review stop, 30 corrections over 40m, then 2 commits →
    "review fixes: 1 round · 40m · 2 commits", the 30 corrections under review fixes, not publish
  - e.g. sent back, 5 corrections, re-presented; sent back again, re-presented, approved →
    "review fixes: 2 rounds", the 5 corrections under the first
  - e.g. across 6 features → "review fixes: median 1 round, 20m; max 4 rounds"

## Constraints

- Anything an agent runs ships inside its skill's directory, self-contained and dependency-light;
  a tool Joe runs lives under `docs/<tool>/`; no shared top-level code directory, central
  manifest, CI or packaging — `AGENTS.md`
- Every skill touched stays conformant to the Agent Skills specification — `AGENTS.md`

## Out of Scope

- Preserving today's artifact handling (spec and plan files untracked, deleted at cleanup) —
  out (Joe): it isn't a constraint and may be an obstacle to keeping history; AC11 removed.
- Time the agent waits on Joe — not measured for now (Joe): his own response time isn't what he
  wants to fix; time the skills run is.
- Measuring PRs Joe builds by hand — out (Joe): there's no way to tell when he's actually working
  on it, and he isn't what's being fixed.

## Deferred

- Cross-repo report (features from every repo where the flow runs) — deferred (Joe): one report
  mixing repos would project proprietary data from one project into another's view; an opt-in
  combine of chosen repos might answer that later. Blocks no AC; AC13 fixes the per-repo scope.
- flow-view enhancements (e.g. live phase timings on the current slice) — deferred (Joe) to a
  follow-up feature once this data exists. Blocks no AC; AC12 already allows additions.

## Assumptions

- Every step's start and end, and Joe's messages, can be recovered after the fact for any session
  that runs the flow, subagents included — affects AC1, AC2, AC3, AC4, AC5, AC8, AC9
- A correction typed in chat can be told apart from an ordinary answer (e.g. "yes" at a gate vs
  "no, test it through the CLI") reliably enough to count — affects AC2, AC3

## Design Hypothesis

- Surface: a standalone local page opened on demand (flow-view-like), or a flow-view tab. Joe is
  flexible; depends on the implementation and how much LLM involvement it needs. A flow-view tab
  dies with the worktree, so cross-feature history would need to live elsewhere either way.
- Detecting corrections typed in chat likely needs an LLM to read session transcripts
  (`~/.claude/projects/*/*.jsonl` carry per-message timestamps); timings may be derivable without
  one.
- Per-phase commit counts must be captured before slice-loop squashes the PR to one commit.
- Change how the flow's artifacts (spec, plan, ledger, state files) are handled so they — and
  the observability record — are kept apart from the repo's history rather than untracked and
  deleted at cleanup (Joe).

## As built

The decisions the build settled, each with the failure it answers:
- **A step's running time is its span overlapped with every working span on its branch:** main
  turns, subagents, and background work from a Stop to its `<task-notification>`. Everything else
  reads as not running. Waits on Joe (Stop → next prompt) were tried first. They counted a night
  between sessions as running time, and no event marks where idle after a session ends stops,
  whereas working spans have both ends in the log (PR 16).
- **The tool is a hook plus a report, not a flow-view tab.** `docs/flow-report/flow-hook` logs to
  the repo's git common dir, so the log outlives worktrees and is never tracked.
  `docs/flow-report/flow-report` reads that log. No skill changed (AC10).
- **Interventions and cycle labels are judged at report time, by Haiku through `claude -p`,** with
  verdicts cached beside the log. A cycle's label comes from the agent's last message, which the
  hook logs at each Stop, not from phase inference. Phase lines in state files lag the work, so
  they can't place a request (PRs 06, 13, 14).
- **A crash is a turn with no Stop or SessionEnd that a resume or another session moved past.**
  Every step spanning it reads "incomplete data" and drops out of the figures (PR 12). Compaction
  is not a crash.
- **Rounds start at Joe's send-back prompt and end when the agent comes back for a decision.** This
  replaced a first draft that started rounds at their commits (PRs 07, 08).
