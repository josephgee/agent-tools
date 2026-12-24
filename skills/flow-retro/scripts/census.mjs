#!/usr/bin/env node
// Lists what the user said to Claude Code in one repo over a time window, one JSON object per line.
// Reads only; see ../README.md.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const USAGE = 'usage: census.mjs --repo DIR --from WHEN --to WHEN [--also DIR]... [--projects DIR]\n'
  + 'WHEN is an ISO time, or a date (2026-12-14) for that whole local day, first and last included';
const REJECTION = /^The user doesn't want to (?:proceed|take this action)/;
const HARNESS_TEXT = /^(?:<(?!command-(?:name|message)>)[a-z][\w-]*>|This session is being continued from a previous co)/;

const options = parseArgs(process.argv.slice(2));
const roots = [...worktreesOf(options.repo), ...options.also].map(dir => path.resolve(dir));
const seen = new Set(), unmatched = new Map(), rows = [];
for (const file of transcripts(options.projects)) rows.push(...census(file));
rows.sort((a, b) => a.at.localeCompare(b.at));
for (const row of rows) console.log(JSON.stringify(row));
reportCoverage();

function census(file) {
  const found = [];
  let agentSaid = '';
  fs.readFileSync(file, 'utf8').split('\n').forEach((text, index) => {
    let entry;
    try { entry = JSON.parse(text); } catch { return; }
    if (entry.isSidechain) return;
    if (entry.type === 'assistant') agentSaid = textOf(entry.message?.content) || agentSaid;
    const said = saidByUser(entry);
    if (!said || !inWindow(entry.timestamp) || seen.has(entry.uuid)) return;
    seen.add(entry.uuid);
    if (!inRepo(entry.cwd)) return void unmatched.set(entry.cwd, (unmatched.get(entry.cwd) ?? 0) + 1);
    found.push({ id: entry.uuid, at: entry.timestamp, session: path.basename(file, '.jsonl'), file, line: index + 1,
      branch: entry.gitBranch, cwd: entry.cwd, ...said, agent_said: agentSaid.slice(-600) });
  });
  return found;
}

function saidByUser(entry) {
  if (entry.type === 'attachment') {
    const { type, origin, prompt } = entry.attachment ?? {};
    return type === 'queued_command' && origin?.kind === 'human' ? { how: 'mid-turn', text: textOf(prompt) } : undefined;
  }
  if (entry.type !== 'user' || entry.isMeta) return undefined;
  if (entry.toolUseResult?.answers) return { how: 'answer', text: answersOf(entry.toolUseResult) };
  const rejection = rejectionIn(entry.message?.content);
  if (rejection) return { how: 'rejection', text: rejection };
  const text = textOf(entry.message?.content) || imageMarkerIn(entry.message?.content);
  if (!text) return undefined;
  if (text.startsWith('[Request interrupted by user')) return { how: 'interrupt', text };
  if (/^<command-(?:name|message)>/.test(text)) return { how: 'command', text: commandOf(text) };
  if (text.startsWith('<bash-input>')) return { how: 'shell', text: tagIn(text, 'bash-input') };
  const typed = entry.origin ? entry.origin.kind === 'human' : !HARNESS_TEXT.test(text);
  return typed ? { how: 'typed', text } : undefined;
}

function answersOf({ answers, annotations }) {
  return Object.entries(answers).map(([question, answer]) => {
    const notes = annotations?.[question]?.notes;
    return `Q: ${question}\nA: ${answer}${notes ? `\nNotes: ${notes}` : ''}`;
  }).join('\n');
}

function rejectionIn(content) {
  if (!Array.isArray(content)) return undefined;
  return content.filter(part => part?.type === 'tool_result').map(part => textOf(part.content)).find(text => REJECTION.test(text));
}

function imageMarkerIn(content) {
  return Array.isArray(content) && content.some(part => part?.type === 'image') ? '[image]' : '';
}

function commandOf(text) {
  return `${tagIn(text, 'command-name')} ${tagIn(text, 'command-args')}`.trim();
}

function tagIn(text, name) {
  return new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1].trim() ?? '';
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter(part => part?.type === 'text').map(part => part.text).join('\n');
}

function inWindow(at) {
  const time = Date.parse(at);
  return time >= options.from && time < options.to;
}

function inRepo(cwd) {
  return typeof cwd === 'string' && roots.some(root => cwd === root || cwd.startsWith(root + path.sep));
}

function* transcripts(projects) {
  for (const project of fs.readdirSync(projects, { withFileTypes: true })) {
    if (!project.isDirectory()) continue;
    const dir = path.join(projects, project.name);
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      if (name.endsWith('.jsonl') && fs.statSync(file).mtimeMs >= options.from) yield file;
    }
  }
}

function worktreesOf(repo) {
  return execFileSync('git', ['-C', repo, 'worktree', 'list', '--porcelain'], { encoding: 'utf8' })
    .split('\n').filter(line => line.startsWith('worktree ')).map(line => line.slice('worktree '.length));
}

function reportCoverage() {
  console.error(`window: ${new Date(options.from).toISOString()} to ${new Date(options.to).toISOString()}`);
  console.error(`${rows.length} messages in ${new Set(rows.map(row => row.session)).size} sessions under:\n  ${roots.join('\n  ')}`);
  if (unmatched.size) console.error('left out, by directory (pass --also DIR for a removed worktree of this repo):');
  for (const [cwd, count] of [...unmatched].sort((a, b) => b[1] - a[1])) console.error(`  ${count}\t${cwd}`);
}

function parseArgs(args) {
  const given = { also: [], projects: path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'projects') };
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i].replace(/^--/, ''), value = args[i + 1];
    if (!['repo', 'from', 'to', 'also', 'projects'].includes(name) || value === undefined) fail();
    if (name === 'also') given.also.push(value);
    else given[name] = value;
  }
  given.from = startOf(given.from, 0);
  given.to = startOf(given.to, 1);
  if (!given.repo || Number.isNaN(given.from) || Number.isNaN(given.to)) fail();
  return given;
}

function startOf(when, daysOn) {
  const date = /^(\d{4})-(\d\d)-(\d\d)$/.exec(when);
  return date ? new Date(+date[1], date[2] - 1, +date[3] + daysOn).getTime() : Date.parse(when);
}

function fail() {
  console.error(USAGE);
  process.exit(2);
}
