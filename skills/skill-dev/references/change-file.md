# Change file

The record of what the user ruled, for as long as the change is being made. It outlives context
compaction; the conversation may not. It is never committed.

- **Path:** `<plans-dir>/skill-<name>.md` in the repo that holds the skill. `<plans-dir>` is whichever
  of `plans/`, `docs/plans/` or `.plans/` exists; create `plans/` if none does. `<name>` is short
  kebab-case, from the request.
- **Exclude it** on creation, so the tree stays clean. Run this from the root of that repo:
  `printf '%s\n' "<path from the repo root>" >> "$(git rev-parse --git-path info/exclude)"`.
- **Copy the rules at the top verbatim**, and never edit them.
- Several changes share one file, each with its own `## Change` section.

```markdown
> **Rules in force** — re-read this file before every write to it.
> 1. One case per message: a concrete situation, what the agent does today, what it should do, your
>    recommendation, one question.
> 2. A ruling quotes the user's reply to that case, not the request or issue. No reply, no ruling:
>    ask, even if you know the answer.
> 3. A mechanism the user mentions goes under For the design; ask the behavior question again.
> 4. Stop asking when the exit check passes, not when you think nothing is open.
> 5. The agreed behavior binds the agent, not the user. If you find a reason to change it, bring it
>    to them as a case. If they change it, update this file and carry on.

# Skill change: <title>

**Changes, in order:** <name — interviewing | agreed | committed>, …

## Change: <name>

### Cases
- **<Main | Edge | Must not change | Term | Trigger | Finish>:** <situation> → <what the agent should do>
  - Today: <what it does now, and the file or session that shows it>
  - Ruling: "<the user's reply to this case>"

### Out of scope
- <what> — "<the user's words>"

### Open
- <edge, unclear term or scope question, written when noticed; leaves when ruled on>

### For the design
- <mechanism that came up>

### Agreed behavior
<written once the exit check passes; the user's yes, quoted>

### Agreed design
<written when the user agrees to it in step 2>
```
