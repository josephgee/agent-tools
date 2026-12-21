import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const TOOL = path.dirname(fileURLToPath(import.meta.url));
const REPORT = path.join(TOOL, 'flow-report');
const NO_REAL_JUDGE = path.join(os.tmpdir(), 'flow-report-tests-never-run-the-real-judge');

const DEMO = 'demo/01-x';
const at = time => `2026-12-14T${time}:00.000Z`;
const prompted = (when, branch) => ({ v: 1, t: at(when), event: 'UserPromptSubmit', session: 's', branch });
const stopped = (when, branch) => ({ v: 1, t: at(when), event: 'Stop', session: 's', branch });
const committed = (when, branch, subject, more = {}) => ({ v: 1, t: at(when), event: 'PostToolUse', session: 's', branch,
  tool: 'Bash', command: 'git commit -qam x', commits: [{ sha: `${branch}@${when}`, subject, ...more }] });
const ran = (when, branch, acts) => ({ v: 1, t: at(when), event: 'PostToolUse', session: 's', branch, tool: 'Bash', command: acts.join(' && '), acts });

const BUILT_AND_SQUASHED = [prompted('10:00', DEMO),
  ...[['10:10', 'acceptance tests for x'], ['10:30', 'green complete for x'], ['11:00', 'hand back x']]
    .map(([when, what]) => committed(when, DEMO, `slice-tdd: ${what}`)),
  committed('11:06', DEMO, 'X works.', { reset: 'main' }), stopped('11:07', DEMO)];

function report(t, events) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flow-report-publish-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const log = path.join(root, 'events.jsonl'), out = path.join(root, 'out');
  fs.writeFileSync(log, events.map(e => JSON.stringify(e)).join('\n') + '\n');
  const r = spawnSync(REPORT, ['demo', '--log', log, '--out', out], { cwd: root, encoding: 'utf8',
    env: { ...process.env, GIT_CEILING_DIRECTORIES: root, FLOW_REPORT_JUDGE: NO_REAL_JUDGE } });
  assert.equal(r.status, 0, r.stderr);
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(out, 'data.js'), 'utf8'), context);
  return JSON.parse(JSON.stringify(context.window.REPORT_DATA));
}

function pageText(data) {
  const elements = {};
  const context = vm.createContext({ document: { title: '', querySelector: selector => elements[selector] ??= {} } });
  context.window = { REPORT_DATA: data };
  const html = fs.readFileSync(path.join(TOOL, 'flow-report.html'), 'utf8');
  for (const [, script] of html.matchAll(/<script>(.*?)<\/script>/gs)) vm.runInContext(script, context);
  return elements['#app'].innerHTML.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
}

test("a bare push made on another branch does not publish a squashed PR", t => {
  const data = report(t, [...BUILT_AND_SQUASHED, prompted('11:20', 'main'), ran('11:22', 'main', ['git push']), stopped('11:23', 'main')]);
  assert.deepEqual(data.prs[0].steps.map(s => s.step), ['build', 'boundary']);
  assert.match(pageText(data), /publish — /);
});

test("a bare push made on the PR's own branch still publishes it", t => {
  const data = report(t, [...BUILT_AND_SQUASHED, prompted('11:20', DEMO), ran('11:22', DEMO, ['git push']), stopped('11:23', DEMO)]);
  const publish = data.prs[0].steps.find(s => s.step === 'publish');
  assert.deepEqual([publish?.start, publish?.end], [at('11:06'), at('11:22')]);
});
