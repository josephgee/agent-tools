import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CENSUS = fileURLToPath(new URL('census.mjs', import.meta.url));
const HUMAN = { kind: 'human' };

test('lists everything the user said, however they said it', t => {
  const { said } = runCensus(t, [
    user('typed words', { origin: HUMAN }),
    user([{ type: 'image' }, { type: 'text', text: 'with a screenshot' }], { origin: HUMAN }),
    user('typed before origins were recorded'),
    { type: 'attachment', attachment: { type: 'queued_command', origin: HUMAN, prompt: 'while it worked' } },
    user([{ type: 'tool_result', content: 'ok' }], { toolUseResult: { answers: { 'Keep it?': 'Drop' }, annotations: { 'Keep it?': { notes: 'noise' } } } }),
    user([{ type: 'tool_result', content: "The user doesn't want to proceed with this tool use. the user said:\nno, push first" }]),
    user('<command-name>/slice-loop</command-name>\n<command-args>next</command-args>'),
    user([{ type: 'text', text: '[Request interrupted by user]' }]),
    user('<bash-input>git commit --amend</bash-input>'),
    user([{ type: 'image' }], { origin: HUMAN }),
  ]);
  assert.deepEqual(said, [
    ['typed', 'typed words'],
    ['typed', 'with a screenshot'],
    ['typed', 'typed before origins were recorded'],
    ['mid-turn', 'while it worked'],
    ['answer', 'Q: Keep it?\nA: Drop\nNotes: noise'],
    ['rejection', "The user doesn't want to proceed with this tool use. the user said:\nno, push first"],
    ['command', '/slice-loop next'],
    ['interrupt', '[Request interrupted by user]'],
    ['shell', 'git commit --amend'],
    ['typed', '[image]'],
  ]);
});

test('leaves out what the user did not say', t => {
  const { said } = runCensus(t, [
    user('from another agent', { origin: { kind: 'peer' } }),
    user('<task-notification>done</task-notification>'),
    user('<bash-stdout>shell output</bash-stdout>'),
    user('skill body', { isMeta: true }),
    user('to a subagent', { isSidechain: true }),
    user([{ type: 'tool_result', content: 'output' }]),
    { type: 'attachment', attachment: { type: 'queued_command', origin: { kind: 'task-notification' }, prompt: 'done' } },
  ]);
  assert.deepEqual(said, []);
});

test('counts an entry a resumed session repeats once', t => {
  const repeated = user('once', { origin: HUMAN, uuid: 'same' });
  assert.deepEqual(runCensus(t, [repeated, repeated]).said, [['typed', 'once']]);
});

test('a date is a whole local day, first and last included', t => {
  const at = timestamp => user(timestamp, { origin: HUMAN, timestamp });
  const inside = ['2000-01-02T07:00:00Z', '2000-01-04T06:59:59Z'];
  const entries = ['2000-01-02T06:59:59Z', ...inside, '2000-01-04T07:00:00Z'].map(at);
  const { said, stderr } = runCensus(t, entries, '--from', '2000-01-02', '--to', '2000-01-03');
  assert.deepEqual(said.map(([, text]) => text), inside);
  assert.match(stderr, /window: 2000-01-02T07:00:00.000Z to 2000-01-04T07:00:00.000Z/);
});

test('keeps a window of times: from inclusive, to exclusive', t => {
  const at = timestamp => user(timestamp, { origin: HUMAN, timestamp });
  const { said } = runCensus(t, ['2000-01-01T23:59:59Z', '2000-01-02T00:00:00Z', '2000-01-08T23:59:59Z', '2000-01-09T00:00:00Z'].map(at));
  assert.deepEqual(said.map(([, text]) => text), ['2000-01-02T00:00:00Z', '2000-01-08T23:59:59Z']);
});

test('names the directories it left out, and takes one back with --also', t => {
  const entries = [user('in a removed worktree', { origin: HUMAN, cwd: '/gone/worktree' })];
  const without = runCensus(t, entries);
  assert.deepEqual(without.said, []);
  assert.match(without.stderr, /1\t\/gone\/worktree/);
  assert.deepEqual(runCensus(t, entries, '--also', '/gone/worktree').said, [['typed', 'in a removed worktree']]);
});

function user(content, fields = {}) {
  return { type: 'user', message: { content }, ...fields };
}

function runCensus(t, entries, ...extra) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'census-')));
  t.after(() => fs.rmSync(root, { recursive: true }));
  const repo = path.join(root, 'repo'), project = path.join(root, 'projects/one');
  fs.mkdirSync(repo);
  fs.mkdirSync(project, { recursive: true });
  execFileSync('git', ['init', '-q', repo]);
  const lines = entries.map((entry, i) => JSON.stringify({ uuid: `u${i}`, timestamp: '2000-01-05T00:00:00Z', cwd: repo, ...entry }));
  fs.writeFileSync(path.join(project, 'session.jsonl'), lines.join('\n') + '\n');
  const { stdout, stderr, status } = spawnSync('node', [CENSUS, '--repo', repo, '--from', '2000-01-02T00:00:00Z',
    '--to', '2000-01-09T00:00:00Z', '--projects', path.join(root, 'projects'), ...extra],
  { encoding: 'utf8', env: { ...process.env, TZ: 'America/Phoenix' } });
  assert.equal(status, 0, stderr);
  return { stderr, said: stdout.split('\n').filter(Boolean).map(line => JSON.parse(line)).map(({ how, text }) => [how, text]) };
}
