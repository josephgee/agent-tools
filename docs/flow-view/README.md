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
`date`, `base64` and `nohup`; the links below also need `gh`, logged in.

**Links to GitHub PRs.** A slice whose branch has a GitHub PR, open, merged or closed, links to it
from its card in the Slices tab and, for the current slice, from its own tab. flow-view asks GitHub
once, in one request, when it starts: run it again to pick up a PR opened since. Without `gh`, or
when GitHub can't be reached, the page works the same with no links. It asks only about `origin`,
and only when that is on github.com: GitHub Enterprise and SSH host aliases
(`git@github-work:…`) don't count, and nothing is requested. PRs opened from forks are ignored.

**Where each PR stands comes from git, not from the files.** Agents annotate the ledger and write
it late, so the page takes each PR's status from what the step itself leaves: its branch
(`<feature-slug>/NN-…`), its commits (the last `slice-tdd:` one gives the phase), the remote, a
suite run's `status` file (the boundary starts one right after the squash), whether a state file or
hand-back report exists, and net proofs (literal paths in `info/exclude` that exist untracked in
this worktree). Merged means every commit's patch is on `origin/<base>`, so GitHub squash-merges
count. `flow-status` computes it; run it alone for the same verdicts as text. The plan supplies only
the PR list; criteria ticks and the ledger tab still read the ledger.

The page parses the spec, plan, ledger and slice-tdd state formats for their content. If one of those changes and the
page can't read a file, it shows a banner naming it: update the parsers in
`flow-view.html`. `../dev-flow.html` is the static map of the same flow.

Tests, Node built-ins only: `node --test 'docs/flow-view/**/*.test.mjs'` from the repo root.
