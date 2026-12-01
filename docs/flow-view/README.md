# flow-view

A live page for the feature in the worktree you're in: where the flow is (spec, plan, each PR,
and the current PR's slice-tdd phase), the spec's reference info and ACs with their status, the
PR list, the current PR's acceptance tests, the regression net and the ledger. It reads the
untracked plan files on disk; no skill writes to it.

From anywhere inside the worktree (path to your agent-tools clone; worth an alias):

    ~/workspace/agent-tools/docs/flow-view/flow-view        # start, or restart
    ~/workspace/agent-tools/docs/flow-view/flow-view stop   # stop

It opens the page in a cmux browser pane (or prints the `file://` URL if cmux isn't on `PATH`),
starts a background loop that refreshes it every 3 seconds, and returns. There is one loop per
worktree: starting again replaces it, and it ends by itself when the worktree is removed. After
`stop`, the page keeps its last data and its header says "flow-view stopped". Pass a plans dir if
the worktree has more than one; set `FLOW_VIEW_INTERVAL` for a different refresh.

The page and its `data.js` live in the worktree's git dir (`.git/worktrees/<name>/flow-view/`), so
nothing is ever committed and `git worktree remove` cleans them up. Needs only `bash`, `git`,
`date`, `base64` and `nohup`.

The page parses the spec, plan, ledger and slice-tdd state formats. If one of those changes and the
page can't read a file, it shows a banner naming it: update the parsers in
`flow-view.html`. `../dev-flow.html` is the static map of the same flow.
