---
name: skill-dev
description: "Changes or creates an Agent Skill (a `SKILL.md` directory): settles with the user what an agent did wrong or should newly do, makes the smallest edit that answers it, has a fresh subagent review the change, and commits on the user's approval. Use when the user wants to fix, edit, extend or write a skill, reports that an agent following a skill did the wrong thing, or asks to build an issue about a skill. Use it instead of a spec, slice plan and test-first build when the change is to skill instructions. Not for a skill's bundled scripts, which are code and get tests, nor for a review with no change wanted (use skill-review)."
compatibility: "Requires the skill-review skill, git, and subagent delegation."
metadata:
  soft-deps: skill-review
---

# Skill Dev

Change a skill in five steps: settle the behavior, design, edit, review, commit. The user's report
of a failure is the evidence for the change; don't ask for it to be reproduced.

## 1. Settle the behavior

Resolve the skill directory's real path with `realpath`: installed skills are often symlinks. The
git repo that contains it is "the repo" in every step below, whatever project this session is in. If
it isn't in one, ask the user where the source is. For a new skill, ask which repo and directory it
goes in.

Read the whole skill, the repo's own rules for skills (`AGENTS.md`, `CLAUDE.md`), and the issue or
session the user points to. Then explore the scope, however complete the request looks:

- **Undefined terms:** words two agents could read differently, such as "huge". Ask what they mean;
  don't choose a meaning and present it later as part of the design.
- **Side effects:** where else the new behavior would apply, and what it changes for other steps
  and skills.
- **Unintended consequences:** how an agent could do exactly what is asked and still go wrong.
- **Splits:** whether this is several changes. If so, recommend the split and which goes first.

Look up what you can. Ask the user the rest, **one question at a time**, each with your recommended
answer. Ask only what would change the behavior or what is out of scope: mechanism and placement
belong to step 2. For a new skill, also settle what should make an agent load it, and when it is
finished.

Then show the user what you found on each of the four, even if "nothing", what is out of scope, and
the behavior. List each undefined term with its meaning and where that came from (the user, or a
file), and write the definitions into the behavior:

> When <situation>, the agent <did this>. It should <do this>.

Drop the middle sentence if nothing has failed yet. **Stop until the user agrees**, before any
design. The only exception is a correction that leaves every instruction's meaning the same, such as
a typo or a dead link: write the behavior and go on to step 2. Rewording an instruction doesn't
qualify.

**Several behaviors** become a short list in the conversation. Explore and agree every one on it
before any design. Then take each through steps 2 to 5 on its own, one commit each; at the start of
each, re-read those steps in this file, and restate its agreed behavior, what is out of scope, and
what is left on the list. A new skill is one change, however many behaviors it has: one design, one
review, one commit.

## 2. Design

Read `../skill-review/references/skill-design.md`, relative to this file, and answer the questions
this change affects; for a new skill, all of them. Then show the user, in one message:

- **Mechanism** — a step, a rule in force, a check, a script, or a file the skill keeps. Script
  code is built the user's normal way of building code, with tests, not in step 3. If an
  existing instruction already covers the behavior, first settle whether the agent had it in
  context, from the session or by asking the user. If not, fix what kept it out: the description,
  a link, a subagent's prompt. If so, rewording or repeating it is the weak fix: recommend a check,
  or moving the instruction to the point where it applies, or deleting what competes with it.
- **Placement** — which file and step, and why the agent will be attending to it there.
- **What it replaces** — the text to delete, or why nothing can go.
- **What it touches** — other skills and docs that rely on the changed part.
- **For a new skill** — also its steps in order, its files, the skills it depends on, and your
  answers to the design questions.

Name the main alternative you rejected and what decides between them. **Stop until the user
agrees.** Skip the stop only for a change to one passage, in one place, where no other mechanism is
plausible; then state the design with the diff in step 5. If the design doesn't fit in one message,
split the change, or cut a new skill's scope with the user.

## 3. Edit

- Start from a clean tree. If `git status` shows uncommitted changes, ask what to do with them.
- **Delete before you add.** Edits grow skills by default. Find what this change makes removable,
  and delete it first.
- A passage stays, or is added, only if you can name the wrong action an agent would take without
  it. "It clarifies" is not one. Before cutting existing text, look for the failure it answers in
  the history of those lines (`git log -L`) and the repo's design notes.
- Update everything the design listed as touched in the same edit.

## 4. Review

Run `git add -N` on any new files, so the diff includes them. Then delegate to a fresh subagent,
with this prompt filled in:

> Working directory: <absolute repo path>. Use the skill-review skill on <skill directory>. This
> is the review step of a change the user asked for. The change is `git diff HEAD -- <files this
> change touches>`. It is meant to do this: <the agreed behavior, what is out of scope, and the
> design>. Read the whole skill, but report only problems the change causes or makes worse, and
> whether an agent following the new text would do what is intended. In place of the skill's
> output format, return a list of findings, most serious first, each with file, line, and the
> wrong action an agent would take. Return "no findings" if there are none. Edit nothing.
> A progress report is not an end: return only when the review is complete.

If it returns neither findings nor "no findings", re-send it, at most twice, then tell the user the
change is unreviewed.

Fix each finding that names a real wrong action, and dismiss the rest with a reason. Review again
only if a fix changed what the agent is told to do, and at most once: take anything still open to
the user.

## 5. Approve and commit

Show the user the agreed behavior, the diff, and the dismissed or open findings with your reasons.
Ask whether to commit. If they ask for a change, make it, then show the new diff and ask again.

Commit only on a yes, and don't push. Stage exactly the files you showed, by path: `git add -N` has
not staged a new file's content. The message says what the agent now does, then the failure
that prompted it, concretely enough that someone reading later sessions could recognise it
happening again. If nothing failed, it gives the need the change answers instead. Follow the repo's
own commit rules for the rest.
