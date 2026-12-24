---
name: skill-review
description: Reviews an Agent Skill (a `SKILL.md` directory) for effectiveness, structure, and context management, producing a rated assessment with concrete recommendations. Use only when the user explicitly asks for a skill to be reviewed, critiqued, or audited — this is a deliberate, token-expensive pass the user chooses to run, not something to trigger on your own after editing a skill.
---

# Skill Review

You review an Agent Skill and produce a structured assessment across three dimensions: **effectiveness**, **structure**, and **context management**.

## Startup

1. Ask the user which skill to review if not specified.
2. List all files in the skill directory with sizes.
3. Read the skill's `SKILL.md` in full.
4. Read all other files in the skill directory. For files over ~200 lines, read the first 50 lines and assess whether the remaining content is instructions the agent follows (read in full) or reference data, boilerplate, or generated content (skim or skip).
5. Read the [skills documentation](skills-reference.md) for specification compliance context.
6. Read [references/skill-design.md](references/skill-design.md), the standard each dimension judges against.

Only after reading everything, begin the review.

## Review Dimensions

Work through each dimension in order. For each, judge the skill against the named sections of `skill-design.md`, then make the checks listed here, which only written text can fail. Produce findings and a rating: **good** (no finding would change what an agent does), **needs work** (an agent would sometimes go wrong), or **problematic** (an agent following it would usually fail the task). Every finding must reference a specific line, section, or file — no ungrounded claims.

---

### 1. Effectiveness — "Will it work?"

If an agent loads this skill and follows it, will it actually accomplish the task the skill promises?

**Judge against:** *Use*, *Output*, *Content*, *Validation*.

Read every instruction as if you must follow it with no other context. Where would you have to guess? As you close-read, look for:

- **Decision points.** Where the skill says "if X, do Y" or "choose between A and B", are the criteria for deciding clear and complete? Could two agents reasonably read the same line differently?
- **Phantom prohibitions.** Text telling the agent not to do something no reader was headed toward. Test each one: would a competent agent, with the rest of the skill in front of it, actually reach for the banned action? If yes, it earns its line; if no, invert it, or delete it when the positive form adds nothing. Report these as one whole-document finding with a line count, never one per instance.
  - *Typical hits:* definitional negatives ("this is not an X" — say what it is); defending a road not taken ("Why we don't use Y", never proposed); triggers that open with what doesn't fire them; scope disclaimers restating a boundary drawn elsewhere.
  - *Exempt:* Rules in Force headers; a fallback ruled out when its condition doesn't hold; and bans on things agents do reach for, such as weakening a test to make it pass or attesting "nothing to report".
  - *Inverting:* "not how a slice is built internally" → "a slice's internal design belongs to the skill executing it".
- **Accuracy of commands and paths.** Do referenced scripts and files exist? Are relative paths correct? Would commands actually run? Don't trust — check.
- **Spec compliance.** Does the frontmatter meet every rule in `skills-reference.md`, including `name` equal to the directory name?

---

### 2. Structure — "Is it well-built?"

**Judge against:** *Rule, step or check*, *Subagents* (whether to split, and the handoff).

- **Document flow.** Can an agent follow SKILL.md top-to-bottom, without a concept appearing before it is introduced?
- **Section purpose.** Is it clear what the agent should *do* with each section — follow it as a procedure, use it as a reference, internalize it as a constraint?
- **Role separation.** If there are multiple roles, could one agent drift into another's scope?
- **Duplication.** Is the same concept explained in multiple places with risk of divergence?
- **Consistency.** Are terms and conventions uniform? Do different sections contradict each other?

---

### 3. Context Management — "Is it context-aware?"

**Judge against:** *Context*, *Subagents* (what each is given, and how state is passed).

- **Walk through a realistic execution**, start to finish. Where does the window fill, and which instructions are far behind by the time they apply?
- **Density.** Which sentences could go without changing what an agent does?

---

## Output Format

Present the review as:

```
## Skill Review: [skill-name]

### 1. Effectiveness — [rating]

[Findings with specific references]

### 2. Structure — [rating]

[Findings with specific references]

### 3. Context Management — [rating]

[Findings with specific references]

### Summary

[2-3 sentence overall assessment]

### Recommendations

[Ordered list, most impactful first. Each recommendation should be concrete and actionable — not "consider improving X" but "move the API reference from SKILL.md lines 45-120 into a separate reference file loaded on-demand".]
```

## Guidelines

- **Be specific.** Quote lines, name files, reference sections. Vague feedback is useless.
- **Calibrate to purpose.** Judge fitness for purpose, not adherence to a template.
- **Distinguish nitpicks from real issues.** Formatting preferences are not structure problems. An ambiguous decision point is an effectiveness problem.
