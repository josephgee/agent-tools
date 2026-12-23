# flow-report

How long each slice-tdd phase took on a finished feature, and how many commits it made, from a log Claude Code's hooks keep.
A tool you run, not part of any skill.

## Install the hook, once

A full `./install-claude.sh` installs it; so does `./install-claude.sh --flow-hook`. Directly:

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
a trimmed prompt or command, and for a Bash command mentioning `commit`, the sha and subject of
each commit it made. Never tool output.

## Read a feature's report

```sh
docs/flow-report/flow-report <feature-slug> [--log FILE] [--out DIR]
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
sets no phase counts in the next phase to end, and one after the last phase counts nowhere. A phase's time leaves out the time the agent waited on you: from a
session's last Stop to your next prompt, less any time a subagent or another session's turn on the
branch was still working. The page notes that wait beside the phase's range.

A phase is named by its commit subjects, `slice-tdd: <what>`: `PHASE_END_SUBJECTS` in
`flow-report` maps each phase to them, and is the one place to update when slice-tdd's subjects
change. HAND BACK is slice-tdd's SHIP step.

## Tests

`node --test docs/flow-report/flow-report.test.mjs` — runs the hook, the install and the report in
throwaway repos and HOMEs. `fixtures/flow-view-pr-link.events.jsonl` is a real feature's log,
trimmed to each PR's first event, its phase commits, and its sessions' Stops, prompts (without
their text) and subagent starts and stops.
