---
name: skill-dev
description: "Changes or creates an Agent Skill (a `SKILL.md` directory): interviews the user case by case to settle what an agent did wrong or should newly do, makes the smallest edit that answers it, has a fresh subagent review the change, and commits on the user's approval. Use when the user wants to fix, edit, extend or write a skill, reports that an agent following a skill did the wrong thing, or asks to build an issue about a skill. Use it instead of a spec, slice plan and test-first build when the change is to skill instructions. Not for a skill's bundled scripts, which are code and get tests, nor for a review with no change wanted (use skill-review)."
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
session the user points to.

**A correction that leaves every instruction's meaning the same**, such as a typo or a dead link,
skips the rest of this step and has no change file: write the behavior and go on to step 2.
Rewording an instruction doesn't qualify.

For anything else, look for a change file already open for this work, from the root of the repo:
`find plans docs/plans .plans -name 'skill-*.md' 2>/dev/null`. If there is one, ask whether to
continue it. Otherwise create one as [references/change-file.md](references/change-file.md) says.

**If the request holds several changes**, first recommend the split and the order. Interview and
agree each one before any design, then take each through steps 2 to 5 on its own, one commit each,
re-reading those steps in `SKILL.md` at the start of each. A new skill is one change, however many
behaviors it has.

**Interview the user, one case per message**, however complete the request looks and even when you
think you know the answers: knowing them is often a guess. A case is one concrete situation:

> **Case: one line added to a 300-line function.** Today `tidy-checklist.md` puts the whole function
> in scope, so the agent rewrites it or drops the rule. I'd have it extract only the steps the line
> affects. Is that right?

Look up what the skill and its neighbors do today, and cite the source in the case it affects. Don't
open with a report of what you found or a list of the cases: either invites one yes to everything.
Ask about behavior only: which mechanism, and where it goes, belong to step 2. Write each edge,
unclear term and scope question to Open in the file when you notice it, and each ruling when it is
made. Finish each topic before the next:

1. **Main case:** what prompted the change, or for a new skill, its typical use. A new skill also
   needs a case for what should make an agent load it, and one for when it is finished.
2. **Edges:** where the new behavior could misfire, or be followed to the letter and still go wrong.
3. **What must not change:** nearby behavior, and other skills that rely on this one.
4. **Terms:** each word two agents could read differently, such as "huge". If you see none, name the
   words the behavior turns on and what you take them to mean, and have the user rule on that.
5. **Scope:** each thing that came up is in, out, or a separate change on the list.

**Exit check**, against the change file: topics 1 to 4 each have a case with a ruling, including a
new skill's two extra cases, and Open is empty. A gap is the next question. With no gaps, stop
asking and show the user the whole behavior, with its definitions and what is out of scope:

> When <situation>, the agent <did this>. It should <do this>.

Drop the middle sentence if nothing has failed yet. **Stop until the user agrees**, before any
design.

**If the behavior comes into question in a later step:** when the user changes it, take the change
as their ruling and ask only about what it leaves unclear. When you or a reviewer raise it, stop and
bring it as a case, recommending whether it changes the agreed behavior or is a separate change.
Then update the file. If the agreed design no longer covers the behavior, go back to step 2;
otherwise carry on. A separate change goes on the list: when its turn comes, re-read this step and
interview it.

## 2. Design

Re-read the change file. Read `../skill-review/references/skill-design.md`, relative to this file,
and answer the questions this change affects; for a new skill, all of them. Then show the user, in
one message:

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
agrees**, then write the agreed design to the change file. Skip the stop only for a change to one
passage, in one place, where no other mechanism is plausible; then write it to the file and state it
with the diff in step 5. If the design doesn't fit in one message, split the change, or cut a new
skill's scope with the user.

## 3. Edit

- Re-read the change file.
- Start from a clean tree. If `git status` shows uncommitted changes other than
  your own for this change, ask what to do with them.
- **Delete before you add.** Edits grow skills by default. Find what this change makes removable,
  and delete it first.
- A passage stays, or is added, only if you can name the wrong action an agent would take without
  it. "It clarifies" is not one. Before cutting existing text, look for the failure it answers in
  the history of those lines (`git log -L`) and the repo's design notes.
- Update everything the design listed as touched in the same edit.

## 4. Review

Run `git add -N` on any new files, so the diff includes them. Then delegate to a fresh subagent,
with this prompt filled in from the change file, re-read now:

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
only if a fix changed what the agent is told to do, and at most once per agreed design: take
anything still open to the user.

## 5. Approve and commit

Show the user the agreed behavior, the diff, and the dismissed or open findings with your reasons.
Ask whether to commit. If they ask for a change, make it, then show the new diff and ask again.

Commit only on a yes, and don't push. Stage exactly the files you showed, by path: `git add -N` has
not staged a new file's content. The message says what the agent now does, then the failure
that prompted it, concretely enough that someone reading later sessions could recognise it
happening again. If nothing failed, it gives the need the change answers instead. Follow the repo's
own commit rules for the rest.

Mark the change committed in the change file. After the last one, delete the file and the line it
added to the repo's `info/exclude`.
