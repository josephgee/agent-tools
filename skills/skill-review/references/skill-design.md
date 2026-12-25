# Skill design

What makes a skill work. Used to design one before it is written, and to judge one that exists.

## Use

- **Who starts it:** the user, the agent on its own, or another skill? If it has side effects or
  its timing matters, prefer the user, and say so in the description.
- **Will it load for the right tasks, and only those?** The description is the only part always in
  context. It names what the skill does and the task that should trigger it, seen from the agent's
  side. "Helps with X" is a defect; so is length, since every session pays for it.
- **What does it start with:** a fresh session, or one already full of other work? Which inputs
  arrive with the request, and which must it find or ask for?

## Output

- **What does it produce**, and who uses it next: a person, another skill, a script?
- **What does good look like?** Name what separates a good result from a plausible bad one.

## Content

- **What does an agent get wrong without this?** Write that, and leave out what it would do anyway.
- **What does the agent have to be told?** It has nothing but the skill: not the conversation that
  produced it, nor other skills, except those it declares as dependencies. For those, say what to
  read or invoke, and when, instead of copying their content in.
- **How much freedom does each step need?** An exact command where a mistake is costly or the order
  matters; a goal and its constraints where judgment is needed.
- **Where a step has a preferred path and a fallback, make the preferred one the concrete one**,
  and rule the fallback out when its condition doesn't hold. Agents take whichever branch names the
  most concrete action: "note the git sha, else copy the file" got the copy made in a clean git
  repo.

## Rule, step or check

| Form | Use it when |
|---|---|
| Step | it happens at one known point. The default |
| Rule in force | it applies throughout, and no single step can carry it. Keep these few |
| Check | skipping it is costly, or an instruction has already been ignored |

For a check, use the strongest form that fits: a script or hook that fails, then a required step
whose output the user sees. "Make sure that…" is a rule, not a check.

Put each instruction at the point where it applies. One stated only at the top, or buried in a long
list, gets skipped.

## Validation

- **How does the agent find out its work is wrong?** Prefer something it can run. Otherwise, a
  comparison against a named standard, by a fresh subagent if the agent would be judging itself.
- **What can be checked before the costly or irreversible step?** Have the agent write its plan
  down, check that, then act.
- **What happens on failure,** bad input or a missing tool? Say what to fix, how many tries, and
  when to go to the user.

## Context

- **Size:** everything in `SKILL.md` competes with the user's work. Put what is only needed
  sometimes in `references/`, linked from `SKILL.md` with when to read it. Reference files don't
  link on to further ones.
- **What builds up as it runs?** Avoid re-reading whole files and carrying output nobody needs again.
- **How long does it run?** The body is read into the conversation once, so later work buries it:
  attention is weakest in the middle, well before the window fills. Compaction then cuts it. Claude
  Code keeps only the first 5,000 tokens of each skill, within 25,000 for all of them, newest first;
  assume other harnesses keep nothing. Keep each instruction at its step. If one that must survive
  falls after the first 5,000 tokens, shorten the skill or put it in the rules-in-force header below.
- **When is state written to disk, and read back?** Too rarely loses it at compaction; too often
  wastes turns.

**A skill that runs for many turns needs its rules on disk.** The symptom of missing them is an
agent that keeps the skill's shape and drops its steps, such as test-first work that never sees a
test fail. Give the skill's session file, beside its state, a **rules-in-force header**:

- Only the non-negotiable steps, about 15 lines. A long one adds to the problem.
- Written verbatim when the file is created, and never edited.
- Re-read at a fixed point in each repeat (each cycle, pass or checkpoint), never "if unsure":
  judgment is what fades. Re-reading puts the rules back at the end of context.

Neither substitute works: `CLAUDE.md` loads the rules into every unrelated session, and invoking the
skill again doesn't restore the place in the workflow. A skill that finishes in a few turns needs
none of this.

## Subagents

- **Split work off** when it reads a lot and returns a little, needs a view untouched by this
  conversation, or divides into independent parts. Otherwise don't: each one costs tokens.
- **Keep it in the main session** when it needs the user, or needs the conversation's history.
- **For each one, state** what it is given (it sees only its prompt), what it must not do, and
  exactly what it returns. Pass large state as a file path, not pasted text.
- **A long-running one may stop early with a progress report.** Its prompt says that isn't an end,
  and the caller re-sends such a return a limited number of times, counting it neither as failed nor
  as done.
