import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const TOOL = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(TOOL, 'flow-hook'), REPORT = path.join(TOOL, 'flow-report');
const FIXTURE = path.join(TOOL, 'fixtures/flow-view-pr-link.events.jsonl');
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };

function scratch(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flow-report-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
function repo(dir, branch) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a'), 'a\n');
  git(dir, 'add', '.'); git(dir, 'commit', '-qm', 'a');
  if (branch) git(dir, 'checkout', '-qb', branch);
  return dir;
}
const hook = (payload, more = {}) => spawnSync(HOOK, [], { input: JSON.stringify(payload), encoding: 'utf8', env: { ...env, ...more }, timeout: 60000 });
const run = (tool, args, { cwd, more = {} }) => spawnSync(tool, args, { cwd, encoding: 'utf8', env: { ...env, ...more }, timeout: 60000 });
const logOf = dir => fs.readFileSync(path.join(dir, '.git/flow-log/events.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));

function fakeCmux(root) {
  const bin = path.join(root, 'bin'), calls = path.join(root, 'cmux-calls');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'cmux'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${calls}'\n`, { mode: 0o755 });
  return { PATH: `${bin}:${process.env.PATH}`, calls: () => { try { return fs.readFileSync(calls, 'utf8').trim().split('\n'); } catch { return []; } } };
}

function readData(dir) {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(dir, 'data.js'), 'utf8'), context);
  return JSON.parse(JSON.stringify(context.window.REPORT_DATA));
}
const minutes = phase => Math.floor(phase.ms / 60000);
const elapsedMinutes = phase => Math.floor((Date.parse(phase.end) - Date.parse(phase.start)) / 60000);
const FLOW_HANDLER = { type: 'command', command: fs.realpathSync(HOOK), timeout: 5 };
function assertFlowHookAdded(settings) {
  assert.deepEqual(settings.hooks.Stop, [{ hooks: [FLOW_HANDLER] }]);
  assert.deepEqual(settings.hooks.PostToolUseFailure, [{ matcher: 'Bash', hooks: [FLOW_HANDLER] }]);
}

function openPage(data) {
  const elements = {};
  const context = vm.createContext({ document: { title: '', querySelector: selector => elements[selector] ??= {} } });
  context.window = { REPORT_DATA: data };
  const html = fs.readFileSync(path.join(TOOL, 'flow-report.html'), 'utf8');
  assert.match(html, /<script src="data\.js"><\/script>/, 'the page loads its data beside it');
  for (const [, script] of html.matchAll(/<script>(.*?)<\/script>/gs)) vm.runInContext(script, context);
  const shown = elements['#app'].innerHTML;
  return { html: shown, text: shown.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '), title: context.document.title };
}

const PR_LINK = ['01 slice-link', '02 link-refresh', '03 no-pr-label', '04 unreachable-message', '05 closed-mark', '06 scroll-to-card', '07 not-started-status'];

function reportOnFixture(t) {
  const root = scratch(t), out = path.join(root, 'out'), cmux = fakeCmux(root);
  const r = run(REPORT, ['flow-view-pr-link', '--log', FIXTURE, '--out', out], { cwd: root, more: { PATH: cmux.PATH, GIT_CEILING_DIRECTORIES: root } });
  assert.equal(r.status, 0, r.stderr);
  return { out, stdout: r.stdout, cmux };
}

describe('the report', () => {
  test('the report for flow-view-pr-link lists its PRs in order, each with its slice-tdd phases in order and their elapsed times', t => {
    const { out } = reportOnFixture(t);
    const data = readData(out);
    assert.equal(data.feature, 'flow-view-pr-link');
    assert.deepEqual(data.prs.map(pr => `${pr.nn} ${pr.slug}`), PR_LINK);
    assert.deepEqual(data.prs.map(pr => pr.branch), PR_LINK.map(nn => `flow-view-pr-link/${nn.replace(' ', '-')}`));
    const design = data.prs[0].phases.find(p => p.phase === 'DESIGN');
    assert.deepEqual([design.start.slice(0, 16), design.end.slice(0, 16), elapsedMinutes(design)], ['2026-12-14T16:38', '2026-12-14T17:06', 28],
      'DESIGN runs from the acceptance commit to the design commit');
    const ALL = ['ACCEPT', 'DESIGN', 'MAKE ROOM', 'RED', 'GREEN', 'TIDY', 'REVIEW', 'HAND BACK'];
    assert.deepEqual(data.prs.map(pr => pr.phases.map(p => p.phase)), [ALL, ALL, ALL, ALL, ALL, ALL, ALL]);
    assert.deepEqual(data.prs.map(pr => pr.phases.map(elapsedMinutes)), [
      [21, 28, 5, 4, 3, 2, 17, 4], [17, 31, 3, 1, 6, 10, 169, 3], [0, 20, 4, 3, 16, 3, 41, 9], [0, 15, 0, 4, 3, 18, 21, 13],
      [0, 9, 0, 2, 3, 2, 25, 3], [0, 7, 8, 0, 2, 3, 10, 3], [0, 10, 1, 1, 2, 3, 12, 3]]);
  });

  test('on the real feature, phase times drop by the waits on you and only by them', t => {
    const { out } = reportOnFixture(t);
    const data = readData(out);
    for (const pr of data.prs)
      for (const p of pr.phases) {
        assert.equal(p.ms + p.waitedMs, Date.parse(p.end) - Date.parse(p.start), `${pr.nn} ${p.phase}: running time plus waits is its elapsed time`);
        assert.ok(p.waitedMs >= 0, `${pr.nn} ${p.phase} waited ${p.waitedMs}`);
      }
    const waited = data.prs.flatMap(pr => pr.phases.filter(p => p.waitedMs > 0).map(p => `${pr.nn} ${p.phase}`));
    assert.deepEqual(waited, ['01 ACCEPT', '01 DESIGN', '02 DESIGN', '03 DESIGN']);
    const design = data.prs[0].phases.find(p => p.phase === 'DESIGN');
    const gateWait = Date.parse('2026-12-14T17:06:51.904Z') - Date.parse('2026-12-14T17:05:51.575Z');
    assert.equal(design.waitedMs, gateWait, 'PR 01 DESIGN waited only for your answer at the design gate');
  });

  test('--out writes the page and its data there, prints its file:// URL, and opens nothing', t => {
    const { out, stdout, cmux } = reportOnFixture(t);
    assert.deepEqual(fs.readdirSync(out).sort(), ['data.js', 'index.html']);
    assert.equal(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), fs.readFileSync(path.join(TOOL, 'flow-report.html'), 'utf8'));
    assert.match(stdout, new RegExp(`file://${out}/index\\.html`));
    assert.deepEqual(cmux.calls(), []);
  });

  const onDay = (day, time) => `2026-12-${day}T${time}:00.000Z`;
  const nextDay = time => onDay(15, time);
  const at = when => when.endsWith('Z') ? when : onDay(14, when);
  const prompted = (when, branch, session = 's') => ({ v: 1, t: at(when), event: 'UserPromptSubmit', session, branch });
  const stopped = (when, branch, session = 's') => ({ v: 1, t: at(when), event: 'Stop', session, branch });
  const subagent = (from, to, branch, agent_id = 'a1', session = 's') => [
    ...from ? [{ v: 1, t: at(from), event: 'SubagentStart', session, agent_id, agent_type: 'general-purpose', branch }] : [],
    ...to ? [{ v: 1, t: at(to), event: 'SubagentStop', session, agent_id, agent_type: 'general-purpose', branch }] : []];
  const committed = (when, branch, subject, sha = `${branch}@${when}`) => ({ v: 1, t: at(when), event: 'PostToolUse', session: 's', branch,
    tool: 'Bash', command: 'git commit -qam x', commits: [{ sha, subject: `slice-tdd: ${subject}` }] });
  const plainCommit = (when, branch, subject) => ({ ...committed(when, branch, 'x'), commits: [{ sha: `${branch}@${when}`, subject }] });

  function reportFor(t, events, feature = 'feat') {
    const root = scratch(t), log = path.join(root, 'events.jsonl'), out = path.join(root, 'out');
    fs.writeFileSync(log, events.map(e => JSON.stringify(e)).join('\n') + '\n');
    const r = run(REPORT, [feature, '--log', log, '--out', out], { cwd: root, more: { GIT_CEILING_DIRECTORIES: root } });
    assert.equal(r.status, 0, r.stderr);
    return readData(out);
  }
  const phasesFor = (t, events, feature) =>
    reportFor(t, events, feature).prs.map(pr => ({ pr: `${pr.nn} ${pr.slug}`, phases: pr.phases.map(p => [p.phase, minutes(p)]) }));

  const OVERNIGHT = [prompted('17:30', 'feat/01-a'), stopped('18:00', 'feat/01-a'), prompted(nextDay('09:00'), 'feat/01-a'),
    committed(nextDay('09:05'), 'feat/01-a', 'design for a'), committed(nextDay('09:30'), 'feat/01-a', 'tidy for a')];

  test('a phase that waited overnight on you shows its running time, and the wait beside it', t => {
    const data = reportFor(t, OVERNIGHT);
    const design = data.prs[0].phases.find(p => p.phase === 'DESIGN'), tidy = data.prs[0].phases.find(p => p.phase === 'TIDY');
    assert.deepEqual([design.ms, design.waitedMs, tidy.ms, tidy.waitedMs], [35 * 60000, 900 * 60000, 25 * 60000, 0]);
    assert.match(openPage(data).text, /DESIGN 35m .* · 900m waiting on you TIDY 25m /);
  });

  test('waits on you are taken out of the phase they fall in', async t => {
    const A = 'feat/01-a';
    const rows = [
      ['a wait while a subagent is still working is taken out only after it stops', [
        prompted('10:00', A), ...subagent('10:05', '10:20', A), stopped('10:06', A), prompted('10:30', A), committed('10:40', A, 'design for a')],
        [['DESIGN', 30]]],
      ['the wait starts at the last Stop before the prompt', [
        prompted('10:00', A), ...subagent('10:04', '10:20', A), stopped('10:05', A), stopped('10:25', A), prompted('10:30', A), committed('10:40', A, 'design for a')],
        [['DESIGN', 35]]],
      ['a second prompt with no Stop between adds nothing', [
        prompted('10:00', A), stopped('10:05', A), prompted('10:10', A), prompted('10:15', A), committed('10:20', A, 'design for a')],
        [['DESIGN', 15]]],
      ['a SubagentStop with no SubagentStart is passed over', [
        prompted('10:00', A), stopped('10:05', A), ...subagent(null, '10:10', A, 'lost'), prompted('10:30', A), committed('10:40', A, 'design for a')],
        [['DESIGN', 15]]],
      ['a wait in a session with no event on the branch takes nothing', [
        prompted('10:00', A), stopped('10:01', A), stopped('10:05', 'main', 'o'), prompted('10:15', 'main', 'o'), committed('10:20', A, 'design for a')],
        [['DESIGN', 20]]],
      ['another session\'s turn on the branch, up to its last Stop, is not a wait', [
        prompted('09:50', A), stopped('10:00', A), prompted('10:10', A, 'b'), stopped('10:20', A, 'b'), stopped('10:40', A, 'b'),
        prompted('10:50', A), committed('11:00', A, 'design for a')],
        [['DESIGN', 50]]],
      ['another session\'s turn that never stops keeps the wait running', [
        prompted('09:50', A), stopped('10:00', A), prompted('10:10', A, 'b'), prompted('10:50', A), committed('11:00', A, 'design for a')],
        [['DESIGN', 60]]],
      ['two sessions waiting at once are taken out once', [
        prompted('09:50', A), prompted('09:55', A, 'b'), stopped('10:00', A), stopped('10:00', A, 'b'), prompted('10:30', A), prompted('10:30', A, 'b'),
        committed('10:40', A, 'design for a')],
        [['DESIGN', 20]]],
    ];
    for (const [what, events, phases] of rows)
      await t.test(what, t => assert.deepEqual(phasesFor(t, events), [{ pr: '01 a', phases }]));
  });

  test('phases come from the commits the hook recorded, each timed from the end of the phase before it', async t => {
    const A = 'feat/01-a';
    const rows = [
      ['each phase ends at its last commit; the first starts at the branch\'s first event, whoever sent it', [
        { ...prompted('09:55', A), agent_id: 'sub', agent_type: 'general-purpose' }, committed('10:05', A, 'acceptance tests for a'), committed('10:20', A, 'design for a'),
        committed('10:30', A, 'red for a'), committed('10:40', A, 'green 3 for a'), committed('10:50', A, 'green complete for a'), committed('11:00', A, 'tidy for a'),
        committed('11:10', A, 'start review of a'), committed('11:25', A, 'review done for a'), committed('11:30', A, 'ship a')],
        [['ACCEPT', 10], ['DESIGN', 15], ['RED', 10], ['GREEN', 20], ['TIDY', 10], ['REVIEW', 25], ['HAND BACK', 5]]],
      ['a sha recorded again later counts only where it was first recorded', [
        prompted('10:00', A), committed('10:05', A, 'acceptance tests for a', 'x1'), committed('10:20', A, 'design for a', 'x2'),
        committed('10:45', A, 'design for a', 'x2'), committed('10:50', A, 'red for a', 'x3')],
        [['ACCEPT', 5], ['DESIGN', 15], ['RED', 30]]],
      ['a commit first recorded on another branch, such as the one the PR was cut from, is not the PR\'s', [
        committed('09:50', 'main', 'pin x before y', 'm1'), prompted('10:00', A), committed('10:01', A, 'pin x before y', 'm1'),
        committed('10:05', A, 'acceptance tests for a'), committed('10:20', A, 'design for a')],
        [['ACCEPT', 5], ['DESIGN', 15]]],
      ['each commit one command made counts', [
        prompted('10:00', A), committed('10:05', A, 'acceptance tests for a'),
        { ...committed('10:20', A, 'x'), commits: [{ sha: 'd1', subject: 'slice-tdd: design for a' }, { sha: 'r1', subject: 'slice-tdd: red for a' }, { sha: 'u1', subject: 'slice-tdd: update x for a' }] },
        committed('10:30', A, 'green complete for a')],
        [['ACCEPT', 5], ['DESIGN', 15], ['RED', 0], ['GREEN', 10]]],
      ['lines appended out of time order count in time order', [
        committed('10:20', A, 'design for a'), prompted('10:00', A), committed('10:05', A, 'acceptance tests for a')],
        [['ACCEPT', 5], ['DESIGN', 15]]],
      ['a commit for a phase already passed changes no phase\'s time', [
        prompted('10:00', A), committed('10:05', A, 'acceptance tests for a'), committed('10:20', A, 'design for a'), committed('10:30', A, 'red for a'),
        committed('10:40', A, 'amend — the test was wrong'), committed('10:50', A, 'tidy for a'), committed('10:55', A, 'red for a'),
        committed('11:00', A, 'review fix — a name'), committed('11:10', A, 'make room for a'), committed('11:20', A, 'hand back a')],
        [['ACCEPT', 5], ['DESIGN', 15], ['RED', 10], ['GREEN', 10], ['TIDY', 10], ['REVIEW', 10], ['HAND BACK', 20]]],
      ['commits that set no phase, and commits that are not slice-tdd\'s, change no phase\'s time', [
        prompted('10:00', A), committed('10:05', A, 'acceptance tests for a'), committed('10:10', A, 'R7 laid for a'), committed('10:20', A, 'design for a'),
        committed('10:25', A, 'update the old test for a'), committed('10:30', A, 'pin x'), committed('10:35', A, 'blocked — too big'),
        plainCommit('10:40', A, 'Add a thing'), committed('10:50', A, 'implement a')],
        [['ACCEPT', 5], ['DESIGN', 15], ['IMPLEMENT', 30]]],
    ];
    for (const [what, events, phases] of rows)
      await t.test(what, t => assert.deepEqual(phasesFor(t, events), [{ pr: '01 a', phases }]));
  });

  const DEMO = 'demo/01-x';
  const DEMO_TIDY = [prompted('10:00', DEMO), committed('10:10', DEMO, 'green complete for x'), committed('10:20', DEMO, 'tidy — one'),
    committed('10:25', DEMO, 'tidy — two'), committed('10:30', DEMO, 'tidy — three'), committed('10:38', DEMO, 'tidy for x')];

  test('a phase shows how many commits it was made of', t => {
    const data = reportFor(t, DEMO_TIDY, 'demo');
    const phases = data.prs[0].phases;
    assert.deepEqual(phases.map(p => [p.phase, minutes(p), p.commits]), [['GREEN', 10, 1], ['TIDY', 28, 4]]);
    const { text } = openPage(data);
    assert.match(text, /GREEN 10m 1 commit(?!s)/);
    assert.match(text, /TIDY 28m 4 commits/);
  });

  test('a commit that sets no phase counts in the phase whose ending commit comes next', async t => {
    const A = 'feat/01-a';
    const counts = (t, events) => reportFor(t, events).prs.map(pr => pr.phases.map(p => [p.phase, p.commits]));
    const demoWithStrays = [...DEMO_TIDY, committed('10:24', DEMO, 'update the old test for x'), plainCommit('10:26', DEMO, 'fix typo')];
    await t.test('an update commit and a plain commit made during TIDY count in TIDY, and the counts sum to the log\'s 7 commits', t => {
      const data = reportFor(t, demoWithStrays, 'demo');
      assert.deepEqual(data.prs[0].phases.map(p => [p.phase, minutes(p), p.commits]), [['GREEN', 10, 1], ['TIDY', 28, 6]]);
      assert.equal(data.prs[0].phases.reduce((sum, p) => sum + p.commits, 0), 7);
    });
    const rows = [
      ['one command making design, red and update: the update counts in the phase that ends next', [
        prompted('10:00', A),
        { ...committed('10:20', A, 'x'), commits: [{ sha: 'd1', subject: 'slice-tdd: design for a' }, { sha: 'r1', subject: 'slice-tdd: red for a' }, { sha: 'u1', subject: 'slice-tdd: update x for a' }] },
        committed('10:30', A, 'green complete for a')],
        [['DESIGN', 1], ['RED', 1], ['GREEN', 2]]],
      ['a commit for a phase already passed counts in the phase that ends next', [
        prompted('10:00', A), committed('10:05', A, 'tidy for a'), committed('10:10', A, 'red for a'), committed('10:20', A, 'review done for a')],
        [['TIDY', 1], ['REVIEW', 2]]],
      ['commits before the first phase-ending commit count in the first phase', [
        prompted('10:00', A), plainCommit('10:01', A, 'Add a thing'), committed('10:02', A, 'R7 laid for a'), committed('10:05', A, 'acceptance tests for a')],
        [['ACCEPT', 3]]],
      ['a commit after the last phase ends is counted in no phase', [
        prompted('10:00', A), committed('10:05', A, 'acceptance tests for a'), committed('10:20', A, 'design for a'), plainCommit('10:30', A, 'fix typo')],
        [['ACCEPT', 1], ['DESIGN', 1]]],
      ['ship and hand back both count in HAND BACK', [
        prompted('10:00', A), committed('10:05', A, 'review done for a'), committed('10:10', A, 'ship a'), committed('10:15', A, 'hand back a')],
        [['REVIEW', 1], ['HAND BACK', 2]]],
    ];
    for (const [what, events, phases] of rows)
      await t.test(what, t => assert.deepEqual(counts(t, events), [phases]));
  });

  test('on the real feature, each phase counts the commits recorded for it', t => {
    const { out } = reportOnFixture(t);
    const data = readData(out);
    const COUNTED_FROM_FIXTURE = [
      [1, 1, 2, 1, 1, 2, 8, 2], [1, 1, 1, 1, 2, 2, 26, 2], [1, 1, 2, 2, 3, 2, 8, 2], [1, 1, 1, 1, 3, 4, 10, 2],
      [1, 1, 1, 1, 3, 2, 8, 2], [1, 1, 4, 1, 2, 3, 5, 2], [1, 1, 2, 1, 2, 3, 6, 2]];
    assert.deepEqual(data.prs.map(pr => pr.phases.map(p => p.commits)), COUNTED_FROM_FIXTURE);
    const pr01 = openPage(data).text.split('PR 02')[0];
    assert.match(pr01, /TIDY 2m 2 commits /);
  });

  test('each slice-tdd commit subject names its phase', t => {
    const SUBJECTS = [
      ['acceptance tests for x', 'ACCEPT'], ['design for x', 'DESIGN'],
      ['make room for x', 'MAKE ROOM'], ['make room skipped for x', 'MAKE ROOM'], ['no room needed for x', 'MAKE ROOM'], ['pin the page before x', 'MAKE ROOM'],
      ['red for x', 'RED'], ['green 3 of 5 for x', 'GREEN'], ['green complete for x', 'GREEN'], ['amend — a test was wrong', 'GREEN'],
      ['implement x', 'IMPLEMENT'], ['tidy — one helper', 'TIDY'], ['tidy for x', 'TIDY'], ['drop change-only tests for x', 'TIDY'],
      ['start review of x', 'REVIEW'], ['review round 1 triaged for x', 'REVIEW'], ['review fix — a name', 'REVIEW'], ['lint fix — spacing', 'REVIEW'],
      ['ship x', 'HAND BACK'], ['hand back x', 'HAND BACK'],
    ];
    const events = SUBJECTS.flatMap(([subject], i) => {
      const branch = `feat/${String(i + 1).padStart(2, '0')}-s${i + 1}`;
      return [prompted('10:00', branch), committed('10:07', branch, subject)];
    });
    assert.deepEqual(phasesFor(t, events),
      SUBJECTS.map(([, phase], i) => ({ pr: `${String(i + 1).padStart(2, '0')} s${i + 1}`, phases: [[phase, 7]] })));
  });

  test("every commit subject slice-tdd's skill writes names a phase, or is one the report passes over", t => {
    const PASSED_OVER = ['blocked — <reason>', 'update <test> for <slice-slug>'];
    const skill = path.join(TOOL, '../../skills/slice-tdd');
    const files = [path.join(skill, 'SKILL.md'), ...fs.readdirSync(path.join(skill, 'references')).map(f => path.join(skill, 'references', f))];
    const templates = [...new Set(files.flatMap(f => [...fs.readFileSync(f, 'utf8').matchAll(/slice-tdd: ([^`"]+)["`]/g)].map(([, s]) => s.replace(/\s+/g, ' '))))];
    assert.deepEqual(PASSED_OVER.filter(s => !templates.includes(s)), [], 'each passed-over subject is still one the skill writes');
    const branchOf = i => `feat/${String(i + 1).padStart(2, '0')}-s${i + 1}`;
    const events = templates.flatMap((s, i) => [prompted('10:00', branchOf(i)), committed('10:07', branchOf(i), s.replace(/<[^>]+>/g, 'x'))]);
    const phased = phasesFor(t, events).map(({ phases }, i) => [templates[i], phases.length > 0]);
    assert.deepEqual(phased, templates.map(s => [s, !PASSED_OVER.includes(s)]));
  });

  test("a feature's PRs are its own branches, NN-slug under the feature's name, in NN order", t => {
    const events = [
      prompted('09:00', 'feat/02-b'), committed('09:10', 'feat/02-b', 'acceptance tests for b'),
      prompted('10:00', 'feat/01-a'), committed('10:20', 'feat/01-a', 'acceptance tests for a'),
      prompted('10:00', 'feature/01-x'), committed('10:05', 'feature/01-x', 'acceptance tests for x'),
      prompted('10:00', 'other/feat/01-y'), committed('10:05', 'other/feat/01-y', 'acceptance tests for y'),
      prompted('10:00', 'feat/main'), committed('10:05', 'feat/main', 'acceptance tests for z'), prompted('10:00', 'main'), committed('10:05', 'main', 'acceptance tests for m'),
    ];
    assert.deepEqual(phasesFor(t, events), [{ pr: '01 a', phases: [['ACCEPT', 20]] }, { pr: '02 b', phases: [['ACCEPT', 10]] }]);
    const dotted = [prompted('10:00', 'fxat/01-q'), committed('10:05', 'fxat/01-q', 'acceptance tests for q'), prompted('10:00', 'f.at/01-r'), committed('10:06', 'f.at/01-r', 'acceptance tests for r')];
    assert.deepEqual(phasesFor(t, dotted, 'f.at'), [{ pr: '01 r', phases: [['ACCEPT', 6]] }], 'a dot in a feature name is a dot');
  });

  test("the report in one repo never shows another repo's features", t => {
    const root = scratch(t), cmux = fakeCmux(root);
    const feed = (dir, feature, slug) => {
      assert.equal(hook({ hook_event_name: 'UserPromptSubmit', prompt: 'go', session_id: feature, cwd: dir }).status, 0);
      git(dir, 'commit', '-q', '--allow-empty', '-m', `slice-tdd: acceptance tests for ${slug}`);
      assert.equal(hook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'git commit -qam x' }, session_id: feature, cwd: dir }).status, 0);
    };
    const a = repo(path.join(root, 'a'), 'alpha/01-one'), b = repo(path.join(root, 'b'), 'beta/01-two');
    feed(a, 'alpha', 'one'); feed(b, 'beta', 'two');
    const report = (dir, feature) => run(REPORT, [feature], { cwd: dir, more: { PATH: cmux.PATH } });

    for (const [dir, mine, theirs, slug] of [[a, 'alpha', 'beta', 'one'], [b, 'beta', 'alpha', 'two']]) {
      const r = report(dir, mine);
      assert.equal(r.status, 0, r.stderr);
      const out = path.join(dir, '.git/flow-log/report', mine);
      assert.deepEqual(readData(out).prs.map(pr => `${pr.nn} ${pr.slug}`), [`01 ${slug}`]);
      assert.ok(cmux.calls().includes(`browser open file://${out}/index.html`), `opened ${mine}'s page: ${cmux.calls()}`);
      const other = report(dir, theirs);
      assert.equal(other.status, 1, `${theirs} is not in ${mine}'s repo`);
      assert.match(other.stderr, new RegExp(theirs));
    }
  });

  test('the report says what is wrong instead of writing a page', async t => {
    const root = scratch(t), bare = repo(path.join(root, 'nolog')), outside = path.join(root, 'outside');
    fs.mkdirSync(outside);
    const cases = [
      ['no feature named', [], bare, /usage/i],
      ['an option it does not know', ['feat', '--since', 'monday'], bare, /usage/i],
      ['an option with no value', ['feat', '--log'], bare, /usage/i],
      ['a repo with no log yet', ['feat'], bare, /flow-hook install/],
      ['not in a repo, with no --log', ['feat', '--out', path.join(root, 'o1')], outside, /repo/],
      ['not in a repo, with no --out', ['feat', '--log', FIXTURE], outside, /repo/],
      ['a --log that is not there', ['feat', '--log', path.join(root, 'none.jsonl'), '--out', path.join(root, 'o3')], outside, /none\.jsonl/],
      ['no events for the feature', ['nosuch', '--log', FIXTURE, '--out', path.join(root, 'o2')], outside, /nosuch/],
    ];
    for (const [what, args, cwd, says] of cases)
      await t.test(what, () => {
        const r = run(REPORT, args, { cwd, more: { GIT_CEILING_DIRECTORIES: root } });
        assert.equal(r.status, 1);
        assert.match(r.stderr, says);
      });
    assert.deepEqual(fs.readdirSync(root).sort(), ['nolog', 'outside'], 'no page was written anywhere');
    assert.deepEqual(fs.readdirSync(outside), []);
    assert.ok(!fs.existsSync(path.join(bare, '.git/flow-log')), 'nothing written into the repo');
  });
});

describe('the page', () => {
  const local = (hh, mm) => new Date(2026, 11, 14, hh, mm).toISOString();

  test("the page shows the feature, its PRs in order, and each PR's phases with their minutes", () => {
    const page = openPage({ v: 1, feature: 'feat', generated: local(12, 0), prs: [
      { nn: '01', slug: 'a', branch: 'feat/01-a', start: local(9, 5), phases: [
        { phase: 'ACCEPT', start: local(9, 5), end: local(9, 30), ms: 25 * 60000, commits: 1 },
        { phase: 'DESIGN', start: local(9, 30), end: local(9, 58), ms: 28 * 60000 + 59999, commits: 3 }] },
      { nn: '02', slug: 'b', branch: 'feat/02-b', start: local(10, 0), phases: [
        { phase: 'HAND BACK', start: local(10, 0), end: local(10, 0), ms: 0, commits: 2 }] },
    ] });
    assert.equal(page.title, 'feat');
    assert.match(page.html, /<h1>feat<\/h1>/);
    assert.deepEqual([...page.text.matchAll(/PR (\d+) · (\w+)/g)].map(([, nn, slug]) => `${nn} ${slug}`), ['01 a', '02 b']);
    assert.match(page.text, /ACCEPT 25m 1 commit Dec 14 09:05 → Dec 14 09:30 DESIGN 28m 3 commits Dec 14 09:30 → Dec 14 09:58 .*HAND BACK 0m 2 commits /);
  });

  test("a phase's time is its running time, with the time it waited on you beside its range", () => {
    const page = openPage({ v: 1, feature: 'feat', generated: local(12, 0), prs: [
      { nn: '01', slug: 'a', branch: 'feat/01-a', start: local(9, 5), phases: [
        { phase: 'ACCEPT', start: local(9, 5), end: local(9, 30), ms: 25 * 60000, waitedMs: 0, commits: 1 },
        { phase: 'DESIGN', start: local(9, 30), end: local(9, 58), ms: 12 * 60000 + 1, waitedMs: 15 * 60000 + 59999, commits: 1 },
        { phase: 'TIDY', start: local(9, 58), end: local(10, 0), ms: 2 * 60000, commits: 4 }] }] });
    assert.match(page.text, /phase times and commit counts, each from the end of the phase before it, less time waiting on you · written/);
    assert.match(page.text, /ACCEPT 25m 1 commit Dec 14 09:05 → Dec 14 09:30 DESIGN 12m 1 commit Dec 14 09:30 → Dec 14 09:58 · 15m waiting on you TIDY 2m 4 commits Dec 14 09:58 → Dec 14 10:00 ?$/);
  });
});

describe('the hook', () => {
  test("a session in a linked worktree appends its events to the main repo's log, and the worktree stays clean", t => {
    const root = scratch(t), main = repo(path.join(root, 'main')), wt = path.join(root, 'wt');
    git(main, 'worktree', 'add', '-q', wt, '-b', 'demo/01-first');
    fs.writeFileSync(path.join(wt, 'b'), 'b\n'); git(wt, 'add', '.'); git(wt, 'commit', '-qm', 'slice-tdd: design for x');
    const head = git(wt, 'rev-parse', 'HEAD');
    const command = 'git commit -m "slice-tdd: design for x"';
    for (const payload of [
      { hook_event_name: 'UserPromptSubmit', session_id: 's1', cwd: wt, prompt: 'build it', prompt_id: 'p1' },
      { hook_event_name: 'PostToolUse', session_id: 's1', cwd: wt, tool_name: 'Bash', tool_input: { command }, tool_response: { stdout: 'ok' } },
      { hook_event_name: 'Stop', session_id: 's1', cwd: wt },
    ]) {
      const r = hook(payload);
      assert.deepEqual([r.status, r.stdout], [0, ''], r.stderr);
    }
    const lines = logOf(main);
    for (const line of lines) assert.equal(new Date(line.t).toISOString(), line.t, 'each line has the hook\'s ISO time');
    const branch = 'demo/01-first';
    assert.deepEqual(lines.map(({ t, ...rest }) => rest), [
      { v: 1, event: 'UserPromptSubmit', session: 's1', prompt_id: 'p1', branch, prompt: 'build it' },
      { v: 1, event: 'PostToolUse', session: 's1', branch, tool: 'Bash', command, commits: [{ sha: head, subject: 'slice-tdd: design for x' }] },
      { v: 1, event: 'Stop', session: 's1', branch },
    ]);
    assert.equal(git(wt, 'status', '--porcelain', '--ignored'), '');
  });

  test('each event line keeps what the report needs from its payload, trimmed', t => {
    const root = scratch(t), dir = repo(path.join(root, 'r'), 'demo/01-first');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'b');
    const head = git(dir, 'rev-parse', 'HEAD');
    const base = { session_id: 's', cwd: dir };
    const cases = [
      [{ hook_event_name: 'UserPromptSubmit', prompt: 'p'.repeat(4001) }, { prompt: 'p'.repeat(4000) }],
      [{ hook_event_name: 'PreToolUse', tool_name: 'Skill', tool_input: { skill: 'slice-tdd', args: 'acceptance' } }, { tool: 'Skill', skill: 'slice-tdd' }],
      [{ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { description: 'build 01', subagent_type: 'general-purpose', prompt: 'long' } },
        { tool: 'Agent', description: 'build 01', subagent_type: 'general-purpose' }],
      [{ hook_event_name: 'SubagentStart', agent_id: 'a1', agent_type: 'general-purpose' }, { agent_id: 'a1', agent_type: 'general-purpose' }],
      [{ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: `ls ${'x'.repeat(300)}\nmore`, description: 'List files' }, tool_response: { stdout: 'big' } },
        { tool: 'Bash', command: `ls ${'x'.repeat(197)}` }],
      [{ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'git commit -qam x && node --test' }, error: 'red' },
        { tool: 'Bash', command: 'git commit -qam x && node --test', failed: true, commits: [{ sha: head, subject: 'b' }] }],
    ];
    for (const [payload] of cases) assert.equal(hook({ ...base, ...payload }).status, 0);
    assert.deepEqual(logOf(dir).map(({ t, ...rest }) => rest),
      cases.map(([{ hook_event_name }, kept]) => ({ v: 1, event: hook_event_name, session: 's', branch: 'demo/01-first', ...kept })));
  });

  test('a commit command records every commit it made, and none from before a branch cut', t => {
    const root = scratch(t), dir = repo(path.join(root, 'r'));
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'on main');
    git(dir, 'checkout', '-qb', 'demo/01-first');
    const command = 'git commit -qm one && git commit -qm two';
    const commitOnce = () => hook({ hook_event_name: 'PostToolUse', session_id: 's', cwd: dir, tool_name: 'Bash', tool_input: { command } });
    assert.equal(commitOnce().status, 0);
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'one'); const one = git(dir, 'rev-parse', 'HEAD');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'two'); const two = git(dir, 'rev-parse', 'HEAD');
    assert.equal(commitOnce().status, 0);
    assert.deepEqual(logOf(dir).map(line => line.commits), [undefined, [{ sha: one, subject: 'one' }, { sha: two, subject: 'two' }]]);
  });

  test('a commit command with no commit run to read still logs its line, without commits', t => {
    const root = scratch(t), unborn = path.join(root, 'unborn'), expired = repo(path.join(root, 'expired'));
    fs.mkdirSync(unborn); git(unborn, 'init', '-q', '-b', 'main');
    git(expired, 'reflog', 'expire', '--expire=now', '--all');
    for (const dir of [unborn, expired]) {
      assert.equal(hook({ hook_event_name: 'PostToolUse', session_id: 's', cwd: dir, tool_name: 'Bash', tool_input: { command: 'git commit -qm x' } }).status, 0);
      assert.deepEqual(logOf(dir).map(({ t, ...rest }) => rest), [{ v: 1, event: 'PostToolUse', session: 's', branch: 'main', tool: 'Bash', command: 'git commit -qm x' }], dir);
    }
  });

  test('a detached HEAD logs an empty branch', t => {
    const root = scratch(t), dir = repo(path.join(root, 'r'));
    git(dir, 'checkout', '-q', '--detach');
    assert.equal(hook({ hook_event_name: 'Stop', session_id: 's', cwd: dir }).status, 0);
    assert.deepEqual(logOf(dir).map(({ t, ...rest }) => rest), [{ v: 1, event: 'Stop', session: 's', branch: '' }]);
  });
});

describe('install', () => {
  const SETTINGS = {
    permissions: { allow: ['Bash(git status:*)'], deny: ['Read(./.env)'] },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '/opt/guard.sh', timeout: 5 }] }], Notification: [{ hooks: [{ type: 'command', command: 'say ping' }] }] },
    statusLine: { type: 'command', command: '~/.claude/statusline.sh' },
  };
  function home(t, settings) {
    const dir = path.join(scratch(t), 'home'), file = path.join(dir, '.claude/settings.json');
    fs.mkdirSync(settings === undefined ? dir : path.dirname(file), { recursive: true });
    if (settings !== undefined) fs.writeFileSync(file, typeof settings === 'string' ? settings : JSON.stringify(settings, null, 2));
    return { dir, file, install: () => run(HOOK, ['install'], { cwd: dir, more: { HOME: dir } }), read: () => JSON.parse(fs.readFileSync(file, 'utf8')) };
  }

  test('install adds the flow hook to the user settings and keeps everything already there', t => {
    const h = home(t, SETTINGS);
    const r = h.install();
    assert.equal(r.status, 0, r.stderr);
    const settings = h.read();
    assertFlowHookAdded(settings);
    assert.deepEqual({ ...settings, hooks: undefined }, { ...SETTINGS, hooks: undefined });
    assert.deepEqual(settings.hooks.Notification, SETTINGS.hooks.Notification);
    assert.deepEqual(settings.hooks.PreToolUse, [...SETTINGS.hooks.PreToolUse, { matcher: 'Agent|Task|Skill', hooks: [FLOW_HANDLER] }]);
  });

  test('installing again changes nothing, and does not rewrite the file', t => {
    const h = home(t, SETTINGS);
    assert.equal(h.install().status, 0);
    const before = fs.readFileSync(h.file, 'utf8'), inode = fs.statSync(h.file).ino;
    assert.equal(h.install().status, 0);
    assert.deepEqual([fs.readFileSync(h.file, 'utf8'), fs.statSync(h.file).ino], [before, inode]);
  });

  test('install from a moved clone points the existing flow-hook handlers at the new path', t => {
    const old = '/old/clone/docs/flow-report/flow-hook';
    const settings = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'notify-send done' }, { type: 'command', command: old, timeout: 5 }] }] } };
    const h = home(t, settings);
    assert.equal(h.install().status, 0);
    assert.deepEqual(h.read().hooks.Stop, [{ hooks: [{ type: 'command', command: 'notify-send done' }, FLOW_HANDLER] }]);
  });

  test('install creates the settings file, and ~/.claude, when there is none', t => {
    const h = home(t);
    assert.equal(h.install().status, 0);
    assertFlowHookAdded(h.read());
  });

  test('install leaves a settings file it cannot parse untouched, and says why', async t => {
    for (const text of ['{ "permissions": ', '[]'])
      await t.test(text, t => {
        const h = home(t, text);
        const r = h.install();
        assert.equal(r.status, 1);
        assert.match(r.stderr, /settings\.json/);
        assert.equal(fs.readFileSync(h.file, 'utf8'), text);
      });
  });

  test('install writes through a symlinked settings file, leaving the link', t => {
    const h = home(t);
    const target = path.join(h.dir, 'dotfiles/settings.json');
    fs.mkdirSync(path.dirname(target));
    fs.mkdirSync(path.dirname(h.file));
    fs.writeFileSync(target, JSON.stringify(SETTINGS));
    fs.symlinkSync(target, h.file);
    assert.equal(h.install().status, 0);
    assert.ok(fs.lstatSync(h.file).isSymbolicLink());
    const settings = JSON.parse(fs.readFileSync(target, 'utf8'));
    assertFlowHookAdded(settings);
    assert.deepEqual(settings.permissions, SETTINGS.permissions);
  });
});

describe("the repo's installer", () => {
  const INSTALLER = path.join(TOOL, '../../install-claude.sh');
  for (const { name, args, linksSkills, installsHook } of [
    { name: 'a full install installs the flow hook', args: [], linksSkills: true, installsHook: true },
    { name: 'naming skills leaves the flow hook out', args: ['grill-me'], linksSkills: true, installsHook: false },
    { name: 'naming skills with --flow-hook installs it', args: ['--flow-hook', 'grill-me'], linksSkills: true, installsHook: true },
    { name: '--flow-hook alone installs only the hook', args: ['--flow-hook'], linksSkills: false, installsHook: true },
  ]) {
    test(name, t => {
      const root = scratch(t), home = path.join(root, 'home'), skills = path.join(root, 'skills');
      fs.mkdirSync(home);
      const r = run(INSTALLER, ['--target', skills, ...args], { cwd: root, more: { HOME: home } });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(fs.existsSync(path.join(skills, 'grill-me')), linksSkills);
      const settings = path.join(home, '.claude/settings.json');
      if (installsHook) assertFlowHookAdded(JSON.parse(fs.readFileSync(settings, 'utf8')));
      else assert.equal(fs.existsSync(settings), false);
    });
  }
  test('a full install over a settings file it cannot parse links every skill, leaves the file, says so, and exits 0', t => {
    const root = scratch(t), home = path.join(root, 'home'), skills = path.join(root, 'skills');
    const settings = path.join(home, '.claude/settings.json');
    fs.mkdirSync(path.dirname(settings), { recursive: true });
    fs.writeFileSync(settings, '{ not json');
    const r = run(INSTALLER, ['--target', skills], { cwd: root, more: { HOME: home } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fs.existsSync(path.join(skills, 'grill-me')), true);
    assert.equal(fs.readFileSync(settings, 'utf8'), '{ not json');
    assert.match(r.stdout, /skip {2}flow hook/);
  });
});
