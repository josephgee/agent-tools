# agent-tools — Agent Instructions

This repo is a shared collection of reusable [Agent Skills](https://agentskills.io/specification)
under `skills/`: markdown-only, spec-conformant, harness-agnostic. No repo-wide code, no build
step — the content *is* the product.

A skill may bundle its own supporting scripts under its directory when a `SKILL.md` genuinely
can't do the job alone (e.g. `navigator`'s file watcher). Keep such scripts self-contained in
that skill, dependency-light, and documented in the skill's own `README.md` — don't grow them
into a shared top-level code directory. A tool *you* run, not an agent, lives beside its docs under
`docs/<tool>/` on the same terms (e.g. `docs/flow-view/`).

The backlog is this repo's GitHub issues; don't keep one in a file.

See `README.md` for what this repo is and how things get installed. This file covers how to work
within it. Design notes for larger efforts live in `docs/designs/`, and so does the spec of every
delivered feature built here: once its PRs merge, move the spec there before cleanup deletes the
plans directory's files — with the plan's criteria if they changed during the build, and Status
`delivered YYYY-MM-DD — <PR refs>` — and commit it. It records the failures each rule answers,
which `skill-dev` needs before a passage can be cut. Plans and ledgers are deleted.

## Rules

- Every skill must conform to the [Agent Skills specification](https://agentskills.io/specification)
  — check it directly if unsure about required frontmatter, file layout, or other spec
  details, rather than relying on any paraphrase of it here or elsewhere in this repo.
- One directory per skill under `skills/<skill-name>/`. `SKILL.md` frontmatter's `name` must
  equal the directory name. This is stricter than the spec requires and stricter than any
  harness enforces — it's a policy of this repo, needed because skills are consumed by multiple
  harnesses via symlinks of the bare directory name (see `README.md`).
- Don't add a central manifest or index — skills are discovered by directory listing, and
  any cross-skill dependency info lives in the dependent skill's own `SKILL.md` frontmatter
  (`metadata.soft-deps`, a space-separated list of skill names), never in a shared file. An
  install helper that symlinks skills into a harness is fine, and the repo ships one:
  `install-claude.sh` for Claude Code, which links selected skills into `~/.claude/skills`
  and follows `soft-deps` so an interdependent skill isn't installed half-wired. Keep it a
  single self-contained script — don't grow a shared top-level code directory around it.
  The key's name notwithstanding, a listed dependency may be *hard*: a skill that requires
  another outright states that in its `compatibility` frontmatter and carries no fallback
  instructions for the dependency's absence (e.g. `slice-tdd` and `design-review` both require
  `design-principles`). Don't re-add graceful-degradation branches to such a skill — the
  installer resolves the link, and a hand-copy that omits the dependency is broken by design.

## Writing or editing a skill

- **Change skills with `skill-dev`**, however small the edit. It reads the design rules, which live
  in `skills/skill-review/references/skill-design.md` and aren't repeated here. The `feature-spec` →
  `slice-plan` → `slice-loop` flow is for bundled scripts and tools.
- Don't run `skill-review` on your own initiative, except as `skill-dev`'s review step, which covers
  only the change. A whole-skill review is a deliberate, token-expensive pass: if one looks
  warranted, say so in a sentence and let the user decide.
- State the edit's net line count in the commit message; an edit that only adds says why nothing
  could go.
- Prefer editing existing skills over creating near-duplicate ones. Check `skills/` for existing
  coverage first.

## Non-goals

- Don't add CI, linting, or packaging infrastructure unless a specific need arises.
