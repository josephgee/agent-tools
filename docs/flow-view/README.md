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
`stop`, the page keeps its last data and its header says "flow-view stopped". It reads
`.agent-plans/`; pass another folder to read that instead; set `FLOW_VIEW_INTERVAL` for a different refresh.

The page and its `data.js` live in the worktree's git dir (`.git/worktrees/<name>/flow-view/`), so
nothing is ever committed and `git worktree remove` cleans them up. Needs only `bash`, `git`,
`date`, `base64` and `nohup`; the links below also need `gh`, logged in.

Clicking a slice in the flow chart at the top opens the Slices tab at that slice's card; the current
slice opens its own tab.

**Links to GitHub PRs.** A slice whose branch has a GitHub PR links to it from its card in the
Slices tab and, for the current slice, from its own tab: the newest open or merged one, or, when all
were closed without merging, the newest closed one, marked "(closed)". PRs opened from forks are
ignored.

**"no GitHub PR yet"** is on the card of every squashed slice that has none, approved or not, pushed
or not: it's yours to open. Slices not started, being built or already merged don't say it. It needs
an answer from GitHub since flow-view started, and one about that branch, so a branch just cut or
renamed waits for the next lookup. After a restart the page can show the last run's labels for about
4 seconds.

flow-view sees only PRs opened into `origin`. If `origin` is your fork and the PR goes to the original
repo, the slice says "no GitHub PR yet" for good. When the ten newest PRs of a branch name all come
from forks, the slice shows neither a link nor the label.

flow-view asks only about `origin`, and only when that is on github.com. GitHub Enterprise and SSH
host aliases (`git@github-work:…`) don't count: nothing is requested. Point `origin` at another repo
and the old one's links go at the next lookup.

It asks about every 35 seconds, in one request for all slices, so a PR opened while the page is open
gets its link within a minute and one flow-view stays under 120 requests an hour. (The minute holds
up to a `FLOW_VIEW_INTERVAL` of about 5; a slower refresh delays links too.)

**"couldn't check GitHub"** takes the place of "no GitHub PR yet" when the last lookup got less than a
whole answer: GitHub unreachable, `gh` logged out or missing, an error, or no answer within 10
seconds. It shows within a minute of GitHub going away, and gives way at the next whole answer.
Links already found stay, also when you stop or restart flow-view, and the rest of the page works the
same. Before the first lookup ends, a slice says neither.

**"approved"** is also on a slice whose open GitHub PR is approved, whatever git says short of
merged, from the next lookup on: by the repo's review rule, or, with no rule, when some writer's
latest review approves and none requests changes. The slice is then done, not current. A closed PR
approves nothing, and a later "request changes" takes it back. "· pushed" still comes from git's
remote, as for slices git calls approved.

A flow-view started before an update keeps running the old version: start it again.

**Where each PR stands comes from git and GitHub's approval, not from the files.** Agents annotate the ledger and write
it late, so the page takes each PR's status from what the step itself leaves: its branch
(`<feature-slug>/NN-…`), its commits, the remote, a
suite run's `status` file (the boundary starts one right after the squash), whether a state file or
hand-back report exists, and net proofs (literal paths in `info/exclude` that exist untracked in
this worktree). Merged means every commit's patch is on `origin/<base>`, so GitHub squash-merges
count. `flow-status` computes it; run it alone for the same verdicts as text. The plan supplies only
the PR list, and the slice-tdd state file the phase; criteria ticks and the ledger tab still read the ledger. A PR whose branch hasn't been
cut reads not started and is never the current PR; with none current, the flow card says so.

The page parses the spec, plan, ledger and slice-tdd state formats for their content. If one of those changes and the
page can't read a file, it shows a banner naming it: update the parsers in
`flow-view.html`. `../dev-flow.html` is the static map of the same flow.

Tests, Node built-ins only: `node --test 'docs/flow-view/**/*.test.mjs'` from the repo root.
