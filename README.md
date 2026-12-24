# agent-tools

A shared collection of reusable [Agent Skills](https://agentskills.io/specification), meant to be
portable across machines (home and work) and jobs. Each skill is a self-contained, markdown-only
capability package living in its own directory under `skills/`, following the standard `SKILL.md`
format — so the same directory can be used as-is by multiple harnesses
([Claude Code](https://docs.anthropic.com/en/docs/claude-code) and
[pi](https://github.com/badlogic/pi-coding-agent)) without modification.

A skill may bundle its own supporting scripts (see `navigator`), but the repo has no shared
application code, build step, or dependencies of its own.

Design notes for larger efforts live in `docs/designs/`. [`docs/workflow.md`](docs/workflow.md)
diagrams how a feature moves through `feature-spec`, `slice-plan`, `slice-loop` and `slice-tdd`.

## Skills

- **[tdd](skills/tdd/SKILL.md)** *(legacy; not installed by default — superseded by `slice-plan` + `slice-loop` + `slice-tdd`)* — Guides strict Test-Driven Development (TDD) as a learning
  loop, via THINK-RED-GREEN-REFACTOR cycles with a persistent state file for tracking design
  evolution and backlog.
- **[slice-tdd](skills/slice-tdd/SKILL.md)** — Builds one slice test-first from a host's handoff
  block and hands back a report, with every heavy step delegated so a long slice list fits one host
  session. Depends on no particular host — `slice-loop` provides the block, and any loop that fills
  it in will do. Three modes, chosen per slice by the host: `acceptance` proves the slice through acceptance tests a human can run and holds a
  human design gate before any code; `internal` targets a behavior list with no gate, for slices
  that are mostly edge cases; `yolo` is `acceptance` without unit tests, for the rare slice a unit
  test could only restate. All: a reviewed design, pinning of untested code before changing it,
  a batch of failing tests then holistic implementation (not `yolo`), a refactor-and-coverage
  pass, a blind code review, and lint.
- **[slice-plan](skills/slice-plan/SKILL.md)** — Decides *what* gets built: cuts a feature into an
  ordered sequence of independently reviewable PRs — mostly vertical slices, the occasional
  refactor — with the dependencies between them, proposes a split when the sequence shows the
  feature is several, and stops at an agreed plan file. Useful without building anything: the
  plan can become tickets instead. Its `references/slicing.md` is the slicing doctrine `tdd`
  defers to.
- **[slice-loop](skills/slice-loop/SKILL.md)** — Builds an agreed `slice-plan` plan one PR at a
  time, choosing *how* each gets built as it goes — a test-first guest for one, the agent directly
  for the next, the user by hand for another. Cuts a stacked branch per PR, reviews and squashes at
  each boundary, runs the full suite in the background, and keeps a ledger that outlives every
  attempt, so a strategy that turns out wrong rolls back to the previous PR with the record of what
  was tried intact. The plan file is its only interface with `slice-plan`, so it can be replaced —
  by a script, say — without touching the planner.
- **[feature-spec](skills/feature-spec/SKILL.md)** — The step before `slice-plan`: interviews the
  user to settle a feature's or bug fix's correct behavior and scope, and writes a spec of
  acceptance criteria with concrete examples, constraints, scope rulings and a non-binding design
  hypothesis. Holds the line between criteria and design with an observer test — a criterion only
  a reader of the code could observe is design. `slice-plan` adopts a signed-off spec in place of
  its own definition steps; each works without the other.
- **[backfill-tests](skills/backfill-tests/SKILL.md)** — Backfills a *trustworthy* regression-test
  net onto existing, poorly-tested code: expected values derived from intent rather than read off
  the implementation, every test proven falsifiable by perturbing the code it claims to pin, and
  assertions on behavior rather than wiring. Surfaces bugs as expected-to-fail tests to fix at the
  end. The inverse of `tdd`, for code that already exists.
- **[pin-impacted-flows](skills/pin-impacted-flows/SKILL.md)** — Finds the flows a change could break outside
  its own feature — other pages, roles and routes on the same shared code, and earlier fixes it
  could undo — and pins each with an acceptance proof of today's behavior, proven red against a
  deliberate break. Human proof first, agent-run where that doesn't weaken it. Runs standalone, and
  as `slice-plan`'s and `slice-loop`'s regression net. Where `backfill-tests` pins a unit's own
  logic, this pins the flows around it.
- **[pr-review](skills/pr-review/SKILL.md)** — Reviews someone else's PR for defects and design to a
  leave-it-better standard: findings are sorted into debt the PR adds, debt it leaves in code it changes (both
  the author's to fix now), and debt nearby (not theirs). Then walks the user through each concern
  while they write their own feedback. Never posts.
- **[skill-review](skills/skill-review/SKILL.md)** — Reviews agent skills for effectiveness,
  structure, and context management.
- **[flow-retro](skills/flow-retro/SKILL.md)** ([setup guide](skills/flow-retro/README.md)) — Reads a
  repo's past Claude Code sessions to find why slices needed more than one attempt, keeps a lasting
  record outside the repo, and suggests at most one change to the flow. Bundles a script that lists
  what you said (`scripts/census.mjs`).
- **[list-tools](skills/list-tools/SKILL.md)** — Lists the tools currently available to the
  agent as a compact table grouped by source (builtin, extension, MCP, custom).
- **[list-skills](skills/list-skills/SKILL.md)** — Lists the skills currently available to the
  agent as a compact table grouped by scope (global vs project) and location.
- **[navigator](skills/navigator/SKILL.md)** ([setup guide](skills/navigator/README.md)) —
  Reversed-role pairing for learning an unfamiliar stack: the human drives (writes all the code),
  the agent is a hands-off voice navigator that coaches, questions direction, catches skipped
  steps, and maintains a lean session artifact. Never edits code. Bundles a git-polling file
  watcher (`scripts/wait-for-change.sh`) that the agent drives for you.
- **[grill-me](skills/grill-me/SKILL.md)** — Interviews the user relentlessly about a plan or
  idea, branch by branch, until reaching shared understanding, then summarizes it.
- **[distill](skills/distill/SKILL.md)** — Turns a sprawling result — a research write-up, a
  codebase survey, a log dump — into a layered brief: a sized lead, the actions to take, and a
  complete reference layer for whatever gets looked up later. Synthesizes findings into claims
  rather than shortening the pile, demotes what can't change the reader's next decision rather
  than deleting it, states where everything went, and never overwrites the source.

## Installing skills

Skills are plain directories — there's no build step or registry. Install a skill by
symlinking it into wherever your harness looks for skills. Symlinks keep the skill in sync
with this repo; pull updates here and every linked location gets them automatically.

Clone this repo somewhere stable first, then link from there:

```bash
git clone <this-repo> ~/workspace/agent-tools
```

### Claude Code: the install script

For Claude Code, `install-claude.sh` does the linking for you and — importantly — follows
each skill's declared soft dependencies, so an interdependent skill (e.g. `design-review`,
which consults `design-principles`) isn't installed half-wired. It links one skill at a time
into `~/.claude/skills`, so it coexists with skills already there, and never overwrites an
existing directory or a symlink pointing elsewhere. Re-running is safe.

```bash
./install-claude.sh                     # everything: all non-legacy skills and the hooks
./install-claude.sh --skills            # all non-legacy skills, no hooks
./install-claude.sh --hooks             # the hooks only (the flow hook, docs/flow-report)
./install-claude.sh slice-tdd design-review   # link those (+ their soft-deps), no hooks
./install-claude.sh --list              # list available skills
./install-claude.sh --dry-run slice-tdd # preview, change nothing
./install-claude.sh --no-deps <skill>   # link only what's named
./install-claude.sh --target .claude/skills slice-tdd   # project-scoped install
```

The hooks need git and node 18 or later on PATH; the installer checks, and skips them with the
reason if either is missing or node won't start. `flow-report` also uses the `claude` CLI to label
prompts; without it they read as unjudged.

Prefer the manual `ln -s` recipes below if you're on another harness, or want to see exactly
what gets linked.

### Link everything (personal use)

If you want all skills available everywhere, symlink the whole `skills/` directory:

```bash
# Claude Code, global
ln -s ~/workspace/agent-tools/skills ~/.claude/skills

# pi, global
ln -s ~/workspace/agent-tools/skills ~/.pi/agent/skills
```

### Link one skill at a time (shared/work environments)

If you only want specific skills available, or don't want to hand over the whole directory
wholesale, symlink individual skill directories instead. Replace `grill-me` with the skill you want.

```bash
# Claude Code, global
ln -s ~/workspace/agent-tools/skills/grill-me ~/.claude/skills/grill-me

# pi, global
ln -s ~/workspace/agent-tools/skills/grill-me ~/.pi/agent/skills/grill-me
```

### Project-scoped installs

To make a skill available only within a specific project (not globally), link into the
project's local skills directory instead of your home directory:

```bash
# Claude Code, project-scoped
mkdir -p .claude/skills
ln -s ~/workspace/agent-tools/skills/grill-me .claude/skills/grill-me

# pi, project-scoped
mkdir -p .pi/skills
ln -s ~/workspace/agent-tools/skills/grill-me .pi/skills/grill-me

# pi, project-scoped (harness-agnostic convention)
mkdir -p .agents/skills
ln -s ~/workspace/agent-tools/skills/grill-me .agents/skills/grill-me
```

## Adding a new skill

Create a new directory under `skills/` with a `SKILL.md`:

```
skills/
└── my-skill/
    └── SKILL.md
```

`SKILL.md` needs YAML frontmatter with at least:

```yaml
---
name: my-skill
description: What this skill does and when to use it. Be specific.
---
```

`name` should match the directory name. Everything else — `scripts/`, `references/`,
`assets/` — is optional and freeform; see the existing skills for examples. There's no
manifest or index to update — skills are discovered by directory listing.

If your skill relies on another skill (as `design-review` relies on `design-principles`),
declare it in your own frontmatter so `install-claude.sh` pulls it along:

```yaml
metadata:
  soft-deps: design-principles
```

There's no central dependency file; each skill declares its own, and the installer resolves
them transitively.

Despite the key's name, the dependency need not be soft. Decide which you're building:

- **Soft** — the skill still does its job without the dep, just less well. Write the
  preferred path as the concrete instruction and the degraded path as an explicitly gated
  fallback.
- **Hard** — the skill can't do what it promises without the dep. Say so in a
  `compatibility:` field, write *no* fallback branch, and have the skill stop with a clear
  message if the dep is genuinely missing. `design-review` and `slice-tdd` are both hard on
  `design-principles`.

Prefer hard when the fallback would have to restate the dependency's content — a mirrored
copy is drift waiting to happen, and it is why these two were converted. Since the installer
links the dep alongside the skill, the absent case only arises from a hand-copy, which a
hard dependency declares broken by design.

## License

[PolyForm Shield 1.0.0](LICENSE): source-available, not open source. Free to use, including at
work and to build your own products. Don't sell, host or offer it as a competing product.
