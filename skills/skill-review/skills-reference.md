# Skills Specification Reference

Quick reference for reviewing skills against the [Agent Skills specification](https://agentskills.io/specification). Harnesses that implement it (Claude Code, pi, and others) may differ in the optional fields they honour — check the spec directly if a detail matters.

## Required Structure

- Directory containing `SKILL.md`
- Directory name must match the `name` frontmatter field

## Frontmatter

| Field | Required | Rules |
|-------|----------|-------|
| `name` | Yes | 1-64 chars, lowercase a-z, 0-9, hyphens. No leading/trailing/consecutive hyphens. Must match parent directory. |
| `description` | Yes | Max 1024 chars. Specific enough for the agent to decide when to load the skill. |
| `license` | No | License name or reference. |
| `compatibility` | No | Max 500 chars. Environment requirements. |
| `metadata` | No | Arbitrary key-value mapping. |
| `allowed-tools` | No | Space-delimited tool list (experimental). |

That's the complete set. Anything else in a skill's frontmatter (e.g. `disable-model-invocation`) is a harness extension — don't flag it as invalid, but don't treat it as portable either.

## How Skills Are Loaded

1. Agent sees skill name + description in system prompt (always present)
2. Agent reads the full SKILL.md when a task matches (on-demand)
3. Agent follows instructions, loading additional files as referenced
