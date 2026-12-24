---
name: flow-retro
description: "Reads a repo's past Claude Code sessions to find why PR-sized slices needed more than one attempt: every time the user corrected the work, what was wrong, why it got that far, which review steps cost a lot and changed little, and how many slices were one-shots. Adds the findings to a lasting record and reports the biggest patterns with at most one suggested change to the development flow. Use when the user asks for a flow retro, asks where they had to steer, why slices take several attempts, whether a change to their development skills worked, or for the weekly look back at how the flow is doing. Not for reviewing code (design-review), judging one skill's text (skill-review), or summarizing what got built."
compatibility: "Claude Code: reads its session transcripts under ~/.claude/projects, on the machine where the work was done. Requires git and Node 18 or later. Expects slices built with slice-loop, on branches named <feature>/NN-<slug>. Uses the gh CLI for PR comments and sizes when it is authenticated."
---

# Flow retro

Slices are PR-sized pieces of a feature, built by an agent through a set of development skills.
The user wants larger slices approved the first time, more often in a row. Find what about the
flow stops that. A figure that can't point to a change in the flow, or show whether one worked,
doesn't belong in the report.

You diagnose. Never edit the skills, the repo, its branches or its PRs.

## Ground rules

- Write only under `OUT`: `~/flow-retro/<repo name>/`, outside every repo, because the record
  quotes private work. Everything else is read-only: no `git fetch`, `gc`, checkout or commit, and
  only `gh` calls that read.
- Quote the user verbatim. Where the evidence doesn't say why something happened, the reason is
  `unknown`.
- `references/definitions.md` decides what counts and what it is called. Read it before judging
  anything. Runs are only comparable if it is followed as
  written, so record a case it doesn't fit as `other` rather than stretching a label.

## 1. Set the window

- **Repo**: the one the session is in, unless the user names another.
- **To**: the date the user gives, else now, fixed once at the start.
- **From**: the date the user gives, else the `to` of the last line of `OUT/runs.jsonl`; without
  that file, the time of the latest row in `OUT/corrections.jsonl`; with neither, 14 days before
  **to**.

A date the user gives means that whole local day, so "14 to 18" includes the 18th. Pass it to the
census as a bare date; pass everything else as an ISO time.

`OUT/work/` holds the run in progress. If it already has a `window.json`, a run was interrupted:
take its window and carry on from its files. Otherwise create it, with the ISO window the census
prints.

The window selects corrections by when the user made them. Explaining one may reach back as far as
it needs to: a spec written weeks earlier is evidence.

**Recheck.** When the user asks to test the skill on dates already recorded, `OUT` means
`~/flow-retro/<repo name>/recheck-<from>_<to>/` in every step below, and the main record stays
unread until every correction is judged. Then compare the two, matching corrections by session and
line, then by quote, with older labels mapped as `definitions.md` says: how many both found, how
many only one did, and how often the kind and the reason agree. That comparison is the whole
report; make no suggestion.

## 2. List what the user said

```sh
node <this skill's directory>/scripts/census.mjs --repo <repo> --from <when> --to <when> > OUT/work/census.jsonl
```

It lists what the user typed, answered, rejected, interrupted and ran with `!`, with the end of
what the agent had just said and the transcript line. Its stderr gives the window and names the
directories it left out: pass a removed worktree of this repo back with `--also DIR`.

If it finds nothing on days when the repo has slice commits, look for any transcript that old. If
none is left, they were deleted: say which days can't be covered. If some are, the transcript
format has probably changed: report that and stop. If there were no commits either, there is
nothing to review: say so and stop.

## 3. Gather the rest

- **Slices approved in the window**, as `definitions.md` defines approval, checked against commits
  and PRs.
- **Their earlier corrections.** A slice's count runs from its launch, which may be before the
  window. Add the corrections already recorded for it. For any stretch before the record begins,
  run the census over that stretch and judge that slice's messages too. Match slices by PR or slug,
  because their numbers can change.
- **Commits**: `git log -g` on the repo and each worktree still holds commits from before a squash,
  until git expires them. Otherwise use `git commit` output in the transcripts.
- **Specs, plans, ledgers and slice state files** may be deleted. The sessions that wrote them hold
  their content.
- **PR comments and later fixes**: `gh`, later commits to the same files, and the user's comments on
  published artifacts where the sessions show them. They can show a problem in a slice approved
  before the window.
- **Review costs**: `subagent_tokens` and `duration_ms` in the `<task-notification>` entries, or
  `totalTokens` and `totalDurationMs` in the Agent tool's result.
- **The rules in force**: find the skills' clone by resolving `~/.claude/skills/slice-loop`. Its
  reflog shows which version was installed on a date. Judge a correction against that version, not
  today's and not the newest commit at the time.
- **Changes to the flow**: skill versions that became installed in the window, with dates, plus
  every change the last run's line still has as `pending`.

## 4. Judge

Read every census message in its context, and record each correction as `definitions.md` says.
Write rows to `OUT/work/<feature>.jsonl` as you go, not at the end.

Above about 150 messages, split the census by feature, never by date, one subagent per feature or
group of small ones. Assign each message to exactly one reader. Give each reader the path of
`definitions.md`, its census rows and the evidence above. It writes its rows to that same file and
returns only counts and gaps.

For each correction of kind `behavior`, `code-wrong` or `code-poor`, also trace the decision: what
the spec, plan, build and review each said, what the user said, and what was finally accepted.
Name the stage where it first went wrong and the earliest that could have caught it.

For each slice approved in the window, record what each review step changed, its cost, and whether
the change survived into the accepted version.

**Consistency check.** Pick 20 corrections, or all of them if fewer, spread across readers. Give one
fresh subagent their census rows, the evidence and `definitions.md`, without the labels and without
saying they exist, and have it write its own kind and reason for each. Compare with a script. If
fewer than 70% of kinds match, or of reasons, say in the report that they are unreliable, and base
no pattern or suggestion on them.

Check every quote against its transcript line with a script.

## 5. Report

Read this file again from here to the end, and `definitions.md`: by now both are far back.

Write `OUT/<from>_<to>.md`, and give the same text in chat with its path. It is at most 400 words.
The tables stay in the data files.

1. Slices approved, both kinds of one-shot, the longest streak of each, and corrections, saying how
   many are unsure and how many slices missed a one-shot only on those.
2. **The two or three biggest patterns**, each a claim with its count, how many slices it touched
   and one quote.
3. **Hard work, little gain**: the review step with the worst cost for what survived, only if one
   stands out.
4. **Whether earlier changes worked**: for every pending change, the pattern it was aimed at, per
   slice, before and after it was installed, compared within size bands. It stays `pending` until
   ten slices in all have been approved since; then it gets a verdict.
5. **One suggested change to the flow**, or none. It can be cutting a step, moving a check, slicing
   differently or editing a skill.
6. Up to five reasons you are least sure of, for the user to check.
7. Gaps that could change an answer above. The rest go in the run's line.

Suggest a change only if it passes all of these. Otherwise say what failed and suggest none:

- The pattern spans at least three slices, and the consistency check held.
- No pending change is aimed at it. A second change on top would hide whether the first worked.
- It removes steering rather than relabeling it. Asking the user up front about everything they
  might have corrected lowers the count and costs them the same attention.
- You reread the three corrections that matter most to it, looked for another explanation, and it
  held.

State what it would have changed in this window: how many slices, and at what cost.

## 6. Record

Append the work rows to `OUT`'s `corrections.jsonl`, `reviews.jsonl` and `slices.jsonl`, in the
fields `definitions.md` gives, then the line in `runs.jsonl`, then delete `OUT/work/`. In that
order, a run interrupted anywhere can be picked up again.

Never rewrite a row. Skip a correction whose session and line are already recorded for the same
problem, whatever its `id`, and a review or slice whose `id` is. When the judgment changed, or a
later correction reached a slice already recorded, append a full new row with the old `id`: the
last row for an `id` is the one that counts.
