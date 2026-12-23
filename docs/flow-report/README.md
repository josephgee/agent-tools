# flow-report

How long a feature's spec and plan took, and each slice-loop step and slice-tdd phase, how many commits each phase made, where you had to step in, and how long each request took to deliver you something, from a log Claude Code's hooks keep: one feature at a time, or as figures across every feature in the log.
A tool you run, not part of any skill.

## Install the hook, once

A plain `./install-claude.sh` installs it with everything else; `./install-claude.sh --hooks` installs just the hooks. Directly:

```sh
docs/flow-report/flow-hook install
```

Adds `flow-hook` to `~/.claude/settings.json` for the events it logs, leaving every other
setting and hook as it was (a symlinked settings file stays a symlink). Running it again changes
nothing; run it again after moving this clone and the handlers point at the new path.

From then on every Claude Code session working in a git repo, or in one of its worktrees, appends
a line per event to `$(git rev-parse --git-common-dir)/flow-log/events.jsonl`: per repo, shared by
its worktrees, kept when a worktree is removed, never tracked. Outside a repo it logs nothing. The
hook prints nothing and always exits 0. A line holds the event, its time, the session and branch,
a SessionStart's source (`startup`, `resume`, `clear`, `compact` or `fork`), a trimmed prompt or
command's first line, and for a Bash command mentioning `commit`, the sha and subject of each commit
it made — the oldest also the ref it was reset onto, if a `reset` sits right beneath them, and each
the branch it was made on, if a branch cut followed in the same command. A Bash command also logs
each `git push` or `gh pr create` it starts, on any line: up to 200 characters of the segment that
starts with it, and each `spec-<name>.md` or `slices-<name>.md` it names, on any line, by file name.
A subagent launch logs the first 1000 characters of its prompt, and a Stop the last 1000 of the
agent's last message, from the payload or else the transcript's last 256 KB (nothing, if no
assistant text is in them); the report reads the Stop's, and none reads the subagent's yet. Never tool output.

## Read a feature's report

```sh
docs/flow-report/flow-report [<feature-slug>] [--log FILE] [--out DIR]
```

Run from the repo. It reads that repo's log (or `--log FILE`), takes the events on the feature's PR
branches, `<feature-slug>/NN-<slug>`, and writes `index.html` and `data.js` to
`<git common dir>/flow-log/report/<feature-slug>/`, opening the page with `cmux browser open`.
`--out DIR` writes there instead and opens nothing. Either way it prints the page's `file://` URL.

Each PR lists the slice-tdd phases its commits mark, in order, with the time each took: from the
end of the phase before it (the first, from the branch's first logged event) to its own last
commit. A commit counts only on the branch that first recorded it, and a commit for a phase
already passed moves no phase's end. Beside the time is the phase's commit count: every commit
recorded after the phase before it ended, up to and including its own last one, so a commit that
sets no phase counts in the next phase to end, and one after the last phase counts nowhere. A phase's time is only the time the agent was working in it: the turns of every session that acted
on the branch — a prompt to its Stop; a turn Esc'd and closed by a SessionEnd, to its last activity —
their subagents' runs, and background work the agent started (a background command, a Monitor): a
Stop followed directly by that work's notification runs on to the notification, even if that Stop
asked you something. The rest is not running — waits on you, a night between sessions, a session
open before its first prompt — and the page notes it beside the phase's range.

Each PR also lists slice-loop's steps, slice-tdd's phases inside the first, each with its running
time:

- **build** — the branch's first event to the last phase's end (with no slice-tdd phase, its last
  commit before the squash);
- **boundary** — build's end to the squash: the first commit reset onto a branch at or after it;
- **review fixes** — the work you send back at slice-loop's review stop, round by round, shown as
  after publish's are. A round opens at your prompt in a turn after the squash, before the
  approving one, that touches the branch, and closes at the Stop of a turn that commits to it —
  the agent re-presenting — or at the last touching turn's Stop when a turn that doesn't touch it
  follows. An amend counts as a commit. The step's commits are its rounds' sum, but its time is a
  span — the first round's start (the squash, when held) to the last round's end — unlike after
  publish's sum. Known limits: an amend followed by a question that isn't "publish or hold?"
  splits the round, and your reply opens the next one unjudged; back-to-back no-commit
  re-presentations merge into one round; a side request answered on the branch counts as a
  no-commit round; a push landing a turn after "publish" (a held earlier PR's question, or a red
  fix before approval) makes the "publish" turn a round;
- **publish** — the squash to the first `gh pr create` after it naming the branch (`--head`, or none
  from the branch itself), else such a `git push`; its time and its time not running leave out review fixes'.
- **after publish** — the work you send back once the PR is published, round by round, each round
  with its time, its commits and the prompt that started it. A round opens at your prompt in a turn
  after publish that touches the branch — commits to it, pushes it unforced, or stops on it having
  committed or pushed to no other branch — and closes at the branch's unforced push, or at the last
  touching turn's Stop when a turn that doesn't touch it follows. A turn a harness message opened
  starts none. The step's time and commits are its rounds' sums. In both steps your prompts inside a
  round are listed under that round, the one that started it never judged. A held or by-hand PR has
  none. Known limits: a send-back on the same branch with no push between merges into the open
  round; a no-commit question answered from a later branch, without switching, gets no round;
  commits carry no session, so a round counts any commit to the branch in its time, and commits
  outside any round count nowhere; a branch only pushed counts as published, as for publish; a
  correction can land on a shorter next-PR phase that straddles the round; the steps add up to the
  PR's time only through publish.

Before the PRs, the page shows the feature's **spec** and **plan** steps, with the same running
time. A step opens when the main session invokes feature-spec or slice-plan — a
typed `/feature-spec`, or a Skill call — and closes at that session's last turn end before its next
such invocation (slice-loop's too), or its last turn end. Invoking the open step again changes
nothing. A plan step is the feature's when a Bash command in it names `slices-<feature>.md`; a spec
step, when one in it names `spec-<feature>.md`, or a spec one Bash command in the feature's plan
step names beside `slices-<feature>.md`. Several sessions' steps sum. Known limits:

- a spec of another name is tied only by that shared Bash command — slice-plan's edit of the plan's
  Status isn't logged;
- a step resumed under a new session id with no fresh invocation adds nothing;
- a plan session that cuts `<feature>/01-…` without invoking slice-loop overlaps PR 01's build;
- logs from before the hook recorded file names show spec and plan as `—`.

A step that never happened shows as `—`. A PR is **by hand** — no figures — when it used the
navigator skill, or when it has no slice-tdd commit or skill call and its first commit came in the
turn that squashed it. Logs written before the hook recorded resets and pushes read boundary, review
fixes and publish as absent.

### Lead time

Under the title, the page shows the feature's **lead time**, plan to merged: the time its plan step
and every PR's slice-loop steps were running, with time two of them ran at once
counted once. The spec is left out; it shows only as its own step. The log has no merge, so a
feature counts as merged once every PR built by the agent is published and no step is running; until
then it reads `lead time — (still open)`. A feature with no plan step reads `lead time —`. By-hand PRs
are left out, and the lead time says so: `5h12m (excludes 1 by-hand PR)`; with every PR by hand it is
the plan alone. Known limits:

- between PRs — one published, the next not yet cut — the feature reads closed, its lead time short:
  nothing in the log says how many PRs the plan has;
- a by-hand PR's publish isn't detected, so a feature whose last PR is by hand closes once its
  built PRs publish.

### Incomplete data

A session can crash mid-turn: no Stop and no SessionEnd. The report reads a turn as crashed once
the log moves past it — the same session starts again with a SessionStart that isn't compaction
(a resume), or another session acts later on the PR branch the crashed session last worked on. The
turn's real end lies somewhere between the crashed session's last event, subagents' included, and
the event that moved past it, so every phase or step whose time spans that gap, in a session it ran
in, reads `incomplete data` with no time, and so does every step enclosing it: the build, and the
feature's lead time (`lead time incomplete data`). A phase commit the crash lost folds that phase
into the next one, which then reads incomplete. Compaction loses nothing (hooks keep firing under
the same session), a SessionEnd closes its turn at its last activity, and a step whose session is still
live is running, not incomplete. Features run before the hook was installed have no events, so they
don't appear. Known limits:

- two live sessions on one branch: the quieter one reads as crashed once the other acts;
- Esc then a resume reads as a crash; Esc then the next prompt stays merged into one turn, the time between counted as running; Esc then
  `/clear` is a clean end, since `/clear` fires SessionEnd;
- a crashed spec or plan run reads as complete, timed to its last event, unless its session resumes
  and carries on: its time ends where the gap would begin, so nothing outside its session marks it.

### Cycles

Between spec and plan and the PRs, the page lists the feature's **cycles** in time order: each
runs from a request you typed (a slash command counts; a harness message doesn't) to the main
session's last Stop before your next one, so a Stop while background work runs stays inside it.
Its time is wall-clock, not-running time included, unlike the steps'. A cycle is a PR's when it stops on the
PR's branch, else when you asked on it; else the spec's or plan's when that step's run in the same
session holds its Stop; else not the feature's. A by-hand PR's cycles aren't listed, nor is a
request with no Stop after it. The judge (see Interventions) labels each cycle by its ending Stop's
logged last message alone: a **question**, a **gate**, a **slice review**, a **plan to agree**, or
**other**. A cycle the judge couldn't label reads **unjudged**; one whose Stop logged no message (a
log from before the hook recorded it) reads **no message logged** and isn't sent. Known limit: a
user interrupt (no Stop) merges two requests into one cycle.

### Interventions

Under each step and phase the page lists your **interventions** — a correction, a retry or rework —
by kind, each with what you typed (whitespace collapsed, cut at 200 characters). A step with none
shows nothing. Your own prompts are the candidates: not a slash command, a subagent's prompt, or a
message the harness sends as a prompt (a task notification, a peer message, a system reminder). Each
is placed in the smallest step or phase whose time holds it, in a session that step ran in, and a
judge decides whether it was an intervention, seeing the step, the prompt and your previous prompt
in that session. Answering a question as asked, a go-ahead or a new request is not one.

The judge is `flow-judge` beside the report, or the executable `FLOW_REPORT_JUDGE` names. It reads
`{"prompts":[{id, step, text, previous}]}` on stdin and writes `{"verdicts":[{id, kind}]}`, kind
`correction`, `retry`, `rework` or `none`. Cycles go in their own calls: `{"messages":[{id, text}]}`
in, `text` the Stop's last message and nothing else, and the same `verdicts` out, kind `question`,
`gate`, `slice review`, `plan to agree` or `other`. `flow-judge` asks Claude Haiku through `claude -p`
(hooks off, no tools, no saved session, run outside any repo), up to 25 prompts a call — so a
first report costs a few Haiku calls and needs `claude` signed in. Verdicts are cached in
`verdicts.jsonl` beside the log, keyed by the judge's bytes and exactly what it was shown, so a rerun
asks nothing new, and any edit to `flow-judge` judges every cached prompt and cycle again. If the judge fails, the report
still writes the page: the prompts it couldn't judge show as `N unjudged`, its cycles as unjudged, the page and stderr say
why, nothing about them is cached, and the next run tries again. Known limits:

- a prompt in no step's time (between a spec and a plan run, before a PR's first event) is not judged;
- the judge never sees the agent's reply, so a terse "no" can be misread;
- in feature-spec and slice-plan, answering the agent's question doesn't count, but a point added on
  top of an earlier answer can still read as a correction, and a follow-up as a retry.

A phase is named by its commit subjects, `slice-tdd: <what>`: `PHASE_END_SUBJECTS` in
`flow-report` maps each phase to them, and is the one place to update when slice-tdd's subjects
change. HAND BACK is slice-tdd's SHIP step.

### Across features

With no slug, the report covers every feature in the log: one whose `slices-<feature>.md` a Bash
command named, with a plan step or a PR. It writes the page to `<git common dir>/flow-log/report/`
(or `--out DIR`), each feature's own page in a folder beside it, linked from the list at the top,
and fails with "no features in the log" when there are none.

Each step shows its running time as a median and a max over every PR's run of it — spec and plan
once per feature, each cycle once, grouped by what it delivered — with how many features went
through it, "(k of n features)" when not all did. Phases add their commit counts, review fixes and
after publish their rounds, every step its interventions and how many of those features had any.
An even count's median is the lower middle sample; a max equal to the median isn't repeated.
Times past an hour read as `2h10m`, on a feature's page as well. A step with incomplete data is
left out of its figure and counted beside it: `TIDY: median 18m (5 of 6 features, 1 incomplete)`.
Above spec and plan, **lead time** shows as `plan → merged` over the features that have one, noting
the by-hand PRs it leaves out.

A step counts once it has ended, so a step still running is left out: a PR's build and its last
reached phase until the squash, review fixes until publish, after publish until its last round's
turn stops, the spec until the plan starts, the plan until the feature's first PR branch appears. A
feature's own page still shows them. Known limit: a crash is told apart from a step still running
(see Incomplete data), but abandonment isn't — an abandoned PR's build stays out silently. The run
across features assumes one feature per session: it places each prompt in the smallest step holding
it across every feature, so a prompt typed while another feature's plan ran in the same session goes
to that plan, and that feature's page differs from its own run's.

## Tests

`node --test docs/flow-report/flow-report.test.mjs` — runs the hook, the install and the report in
throwaway repos and HOMEs. The report's tests point `FLOW_REPORT_JUDGE` at a stub judge; none runs
`claude`. `flow-judge` itself is checked only by hand, on a real feature's log. `fixtures/flow-view-pr-link.events.jsonl` is a real feature's log,
trimmed to each PR's first event, its commits, pushes and PR openings, and its sessions' Stops,
prompts (without their text) and subagent starts and stops.
`fixtures/flow-observability-spec-plan.events.jsonl` is the spec and plan session of this repo's
flow-observability feature, up to its `/slice-loop`: Stops, prompts (keeping only the slash
command), subagent starts and stops, a subagent's Skill call, and the Bash lines naming its spec or plan file (file names
only).
