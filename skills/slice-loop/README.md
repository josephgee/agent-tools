# slice-loop (for humans)

`SKILL.md` is the agent's instructions. This file covers the one thing here meant for you.

## Watching a flow: `scripts/flow-view`

A live page for the feature in the worktree you're in: where the flow is (spec, plan, each PR,
and the current PR's slice-tdd phase), the spec's reference info and ACs with their status, the
PR list, the current PR's acceptance tests, the regression net and the ledger. It reads the
untracked plan files on disk; no skill writes to it.

From inside the worktree, in a terminal split you can leave running:

    ~/.claude/skills/slice-loop/scripts/flow-view

It opens the page in a cmux browser pane (or prints the `file://` URL if cmux isn't on `PATH`) and
refreshes it every 3 seconds until you press Ctrl-C. A page whose header says "flow-view stopped"
just needs the command run again. Pass a plans dir if the worktree has more than one.

The page and its `data.js` live in the worktree's git dir (`.git/worktrees/<name>/flow-view/`), so
nothing is ever committed and `git worktree remove` cleans them up. Needs only `bash`, `git`,
`date` and `base64`.

The page parses the spec, plan, ledger and slice-tdd state formats. If one of those changes and the
page can't read a file, it shows a banner naming it: update the parsers in
`scripts/flow-view.html`.
