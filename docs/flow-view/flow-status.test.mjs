// The real flow-status in throwaway repos.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const TOOL = path.dirname(fileURLToPath(import.meta.url));

// A repo on the cut branch of a one-PR plan. `files` are written in the worktree, by path.
function repoWith(t, files = {}, { commits = [], exclude = [] } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-status-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = { ...process.env, XDG_CACHE_HOME: path.join(root, 'cache'),
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  const run = (cmd, ...args) => spawnSync(cmd, args, { cwd: repo, env, encoding: 'utf8', timeout: 60000 });
  const git = (...args) => { const r = run('git', ...args); assert.equal(r.status, 0, r.stderr); };
  git('init', '-q', '-b', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'base');
  git('switch', '-q', '-c', 'demo/01-first');
  for (const subject of commits) git('commit', '-q', '--allow-empty', '-m', subject);
  fs.appendFileSync(path.join(repo, '.git/info/exclude'), exclude.map(l => `${l}\n`).join(''));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    fs.writeFileSync(path.join(repo, name), text);
  }
  return (...args) => run(path.join(TOOL, 'flow-status'), ...args);
}
const PLAN = '# Slice Plan\n\n## PRs\n\n### 01 — first\n';
const stateAt = phase => `# Slice TDD Session State\n\n## Current Position\n- **Phase**: ${phase} — next\n- **Notes**:\n`;
const pr = said => {
  const [, , nn, , code, phase] = said.stdout.split('\n').find(l => l.startsWith('pr\t')).split('\t');
  return { nn, code, phase };
};

test('a slice in design, with a state file and no commits, is being built, in the phase its state file records', t => {
  const status = repoWith(t, { '.agent-plans/slices-demo.md': PLAN, '.agent-plans/slice-tdd-demo-01.md': stateAt('DESIGN') });
  assert.deepEqual(pr(status('--tsv')), { nn: '01', code: 'building', phase: 'DESIGN' });
  assert.match(status().stdout, /building — DESIGN \(0 commits\)/);
});

test("the phase is the state file's, whatever the last slice-tdd commit was", t => {
  const status = repoWith(t, { '.agent-plans/slices-demo.md': PLAN, '.agent-plans/slice-tdd-demo-01.md': stateAt('MAKE ROOM') },
    { commits: ['slice-tdd: red for first'] });
  assert.deepEqual(pr(status('--tsv')), { nn: '01', code: 'building', phase: 'MAKE ROOM' });
});

test('with no state file there is no phase, and a branch with no commits is only cut', t => {
  assert.deepEqual(pr(repoWith(t, { '.agent-plans/slices-demo.md': PLAN })('--tsv')), { nn: '01', code: 'cut', phase: '' });
  const built = repoWith(t, { '.agent-plans/slices-demo.md': PLAN }, { commits: ['slice-tdd: green for first'] });
  assert.deepEqual(pr(built('--tsv')), { nn: '01', code: 'building', phase: '' });
});

test("only .agent-plans/ is read unless a folder is passed: the project's own plans/ is not the flow's", t => {
  const own = repoWith(t, { 'plans/slices-demo.md': PLAN });
  assert.equal(own('--tsv').status, 1);
  assert.match(own('--tsv').stderr, /\.agent-plans/);
  assert.equal(pr(own('--tsv', 'plans')).nn, '01');
  const both = repoWith(t, { 'plans/slices-other.md': PLAN, '.agent-plans/slices-demo.md': PLAN });
  assert.match(both('--tsv').stdout, /^pr\tdemo\t01/m);
  assert.doesNotMatch(both('--tsv').stdout, /other/);
});

test('an excluded document is not a net proof; an excluded test is', t => {
  const status = repoWith(t, { '.agent-plans/slices-demo.md': PLAN, 'plans/skill-x.md': 'notes', 'src/orders.test.js': 'proof' },
    { exclude: ['plans/skill-x.md', 'src/orders.test.js'] });
  assert.deepEqual(status('--tsv').stdout.split('\n').filter(l => l.startsWith('proof')).map(l => l.split('\t')[2]), ['src/orders.test.js']);
});
