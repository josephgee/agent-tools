# flow-retro (for humans)

Ask for a flow retro in the repo where the slices were built, on the machine where you built them.
It covers everything since its last run, or the dates you give, and reports in under 400 words.

The record and reports go to `~/flow-retro/<repo name>/`. They quote your sessions, so keep them
there.

**Keep the history.** Claude Code deletes transcripts after 30 days unless `cleanupPeriodDays` in
`~/.claude/settings.json` is higher. A weekly run stays well inside that, unless a slice stays open
for weeks.

**Check it.** Ask it to recheck dates it has already covered. It judges them again without looking
at its earlier answers, and tells you how often the two agree.

## The census script

`scripts/census.mjs` lists what you said in one repo over a window, as JSON lines. The agent runs
it, but you can too:

```sh
skills/flow-retro/scripts/census.mjs --repo DIR --from 2026-12-14 --to 2026-12-19 [--also DIR]...
```

Dates are whole local days, first and last included. ISO times work too.

It needs Node 18 or later and git, and only reads. It exists because your words sit in several
different kinds of transcript entry, and missing one would skew every count. The format is
undocumented, so after a Claude Code update that breaks it, start with its tests:

```sh
node --test skills/flow-retro/scripts/census.test.mjs
```
