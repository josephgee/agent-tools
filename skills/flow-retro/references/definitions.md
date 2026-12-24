# Definitions

## Correction

The user sending work back, redirecting it, asking for a retry, fixing it by hand, or reporting a
problem after approval. A question counts when it led to a change, or plainly asked for a step that
should already have been done ("did you run the tests?").

Not corrections: approving a gate, choosing between options the agent was meant to offer, answering
a question a skill is meant to ask, asking for new work, or going back and forth on a spec before
anything was proposed as settled.

One message can hold several corrections, and one correction can take several messages. Count
problems, not messages: rounds on the same problem are one correction, with the rounds counted.

If you can't tell whether something is a correction, record it with `unsure: true`. Unsure ones count.

## Kind: what was wrong

| Kind | What was wrong |
|---|---|
| `behavior` | It does what the agent intended, and that isn't what the user wanted |
| `code-wrong` | It doesn't do what was intended: a bug, a missed case, or an approach that can't work |
| `code-poor` | It works, but is badly structured, named or placed, not expressive, or hard to maintain. Comments in code go here |
| `tests` | They restate the code, check wiring, can't fail, miss a case, are hard to read, or shouldn't be committed |
| `docs` | Documentation the slice delivers is wrong or unclear |
| `scope` | The slice is too big, too small, in the wrong order, mixes concerns, or pulls in another team's review |
| `process` | A step skipped, done late or done wrong; needless questions; git, PR, environment or tooling trouble; PR descriptions and videos |
| `other` | None of these fit. Say what it was |

`process` is about how the work was run. The rest are about **the work**.

When a `behavior` or `code-wrong` problem arrived with passing tests, keep that kind and make the
reason `check-missed`, naming the tests.

## Reason: why it reached the user

Take the first that fits:

| Reason | Test |
|---|---|
| `changed-mind` | The user had agreed to this very thing, or new information arrived from outside |
| `check-missed` | A review, test or gate looked at it and passed it, or raised it and it was dismissed. Name the check, and say `dismissed` if it was |
| `rule-ignored` | A rule installed at the time covers it, and no check looked. Cite the file and quote the rule |
| `never-specified` | The spec, plan or ticket should have settled it and didn't |
| `no-rule` | Nothing installed covers it |
| `unknown` | The evidence doesn't say |

## Launch, approval and one-shot

- **Launch**: the slice's branch is cut, or its build strategy chosen, whichever is first.
- **Approval**: the user accepts the finished slice when the agent presents it. In slice-loop that is
  their *publish* or *hold*. It is not a passed design gate, agreement to one change, a GitHub
  approval or the merge.

One-shots run from launch to approval, whichever windows that spans, and are lost if a correction
arrives later.

- **Work one-shot**: no corrections except `process` ones.
- **Clean run**: no corrections at all.

A slice that misses either only because of unsure corrections still misses it.

A **streak** is consecutive slices in approval order. It continues from earlier runs.

Compare slices only within a **size band**, by lines of non-test code added: up to 10, 11 to 50,
over 50.

## What a review changed

- `real`: fixed a defect, a gap in the tests, or structure the user would have sent back
- `polish`: harmless, and wouldn't have been missed
- `undone`: later reversed, by the user or a later step

Cost is subagent tokens and minutes. The main session's own work isn't recorded, so call it a
floor. Use `null` for a cost that wasn't recorded, never 0.

## Records

`corrections.jsonl`: what happened, then the judgment.

```json
{"id":"<census id>-<n>","at":"<ISO>","slice":"<feature>/NN-<slug>, or <feature>/spec, /plan, /feature","step":"spec|plan|design gate|build|boundary review|after approval|PR review|post-merge","quote":"<verbatim>","session":"<id>","line":0,"commits":["<sha>"],"rounds":1,"changed":"<what changed as a result>",
"judged":{"kind":"","reason":"","check_or_rule":"","dismissed":false,"unsure":false,"confidence":"high|medium|low","other_explanation":"","trail":{"spec":"","plan":"","build":"","review":"","user":"","accepted":"","first_wrong":"","earliest_catch":""}}}
```

`trail` only for `behavior`, `code-wrong` and `code-poor`.

`reviews.jsonl`: one row per review step per slice.

```json
{"id":"<slice>:<step>","slice":"","step":"","rounds":1,"tokens":0,"minutes":0,"changes":[{"what":"","verdict":"real|polish|undone","survived":true}]}
```

`slices.jsonl`:

```json
{"id":"<feature>/NN-<slug>","approved":"<ISO>","pr":0,"strategy":"","code_added":0,"code_removed":0,"tests_added":0,"tests_removed":0,"corrections":0,"work_corrections":0,"unsure":0,"work_one_shot":false,"clean_run":false}
```

`runs.jsonl`:

```json
{"from":"<ISO>","to":"<ISO>","skills_version":"<sha installed at the end>","flow_changes":[{"installed":"<ISO>","sha":"","aimed_at":"","verdict":"pending|worked|did not|unclear"}],"readers":1,"kinds_agreed":"18/20","reasons_agreed":"17/20","suggested":"<the change, or none>","gaps":[""]}
```

## Records from before this file

Leave them as they are, and map them when counting. Field names may differ too.

Kinds: `code: not right` is `code-wrong`, `code: poor` is `code-poor`, and an `other` whose note mentions documentation is `docs`; scope, size, slice order or
another team's review is `scope`; a PR video is `process`.

Reasons: `I changed my mind` is `changed-mind`, `check missed it` is `check-missed`, `rule ignored`
is `rule-ignored`, `never specified` is `never-specified`, `no rule covers it` is `no-rule`.

Their single `one-shot` figure is the clean run. Work out their work one-shots from the kinds.
