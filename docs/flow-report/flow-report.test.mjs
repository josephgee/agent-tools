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
const SPEC_PLAN_FIXTURE = path.join(TOOL, 'fixtures/flow-observability-spec-plan.events.jsonl');
const NO_REAL_JUDGE = path.join(os.tmpdir(), 'flow-report-tests-never-run-the-real-judge');
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', FLOW_REPORT_JUDGE: NO_REAL_JUDGE };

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
const bashRan = (dir, command) => hook({ hook_event_name: 'PostToolUse', session_id: 's', cwd: dir, tool_name: 'Bash', tool_input: { command } });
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

const runReport = (args, { cwd, ceiling = cwd, tool = REPORT, more = {} }) => run(tool, args, { cwd, more: { GIT_CEILING_DIRECTORIES: ceiling, ...more } });
const writeLog = (file, events) => fs.writeFileSync(file, events.map(e => JSON.stringify(e)).join('\n') + '\n');
function reportOn(root, log, feature, { tool, more } = {}) {
  const out = path.join(root, 'out');
  const r = runReport([...feature ? [feature] : [], '--log', log, '--out', out], { cwd: root, tool, more });
  assert.equal(r.status, 0, r.stderr);
  return { out, data: readData(out), stdout: r.stdout, stderr: r.stderr };
}
function reportIn(root, events, feature, options) {
  const log = path.join(root, 'events.jsonl');
  writeLog(log, events);
  return { log, ...reportOn(root, log, feature, options) };
}

function reportOnFixture(t) {
  const root = scratch(t), cmux = fakeCmux(root);
  const { out, stdout } = reportOn(root, FIXTURE, 'flow-view-pr-link', { more: { PATH: cmux.PATH } });
  return { out, stdout, cmux };
}

const onDay = (day, time) => `2026-12-${day}T${time}:00.000Z`;
const nextDay = time => onDay(15, time);
const at = when => when.endsWith('Z') ? when : onDay(14, when);
const prompted = (when, branch, session = 's') => ({ v: 1, t: at(when), event: 'UserPromptSubmit', session, branch });
const said = (when, branch, prompt, session = 's') => ({ ...prompted(when, branch, session), prompt });
const stopped = (when, branch, session = 's') => ({ v: 1, t: at(when), event: 'Stop', session, branch });
const sessionStart = (when, branch, session = 's', source) => ({ v: 1, t: at(when), event: 'SessionStart', session, branch, ...source && { source } });
const sessionEnd = (when, branch, session = 's') => ({ v: 1, t: at(when), event: 'SessionEnd', session, branch });
const stoppedSaying = (when, branch, last_message, session = 's') => ({ ...stopped(when, branch, session), last_message });
const ranBash = (when, branch, command, { session = 's', ...more } = {}) => ({ v: 1, t: at(when), event: 'PostToolUse', session, branch, tool: 'Bash', command, ...more });
const committed = (when, branch, subject, sha = `${branch}@${when}`) => ranBash(when, branch, 'git commit -qam x', { commits: [{ sha, subject: `slice-tdd: ${subject}` }] });
const filesNamed = (when, files, session) => ranBash(when, 'main', 'git add -A', { session, files });
const plainCommit = (when, branch, subject) => ({ ...committed(when, branch, 'x'), commits: [{ sha: `${branch}@${when}`, subject }] });
const squashed = (when, branch, onto, more = {}) => ({ ...plainCommit(when, branch, 'X works.'), commits: [{ sha: `${branch}@${when}`, subject: 'X works.', reset: onto, ...more }] });
const published = (when, branch, acts = [`git push -u origin ${branch}`, `gh pr create --base main --head ${branch} --fill`]) =>
  ranBash(when, branch, 'git add -A', { acts });
const builtThroughSquash = (branch, times) => [...times.slice(0, -1).map(([when, subject]) => committed(when, branch, subject)),
  squashed(times.at(-1)[0], branch, 'main')];

describe('the report', () => {
  const FEAT_A = 'feat/01-a';
  const NOTIFIED = '<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n</task-notification>';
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

  test('on the real feature, phase times drop by the time not running and only by it', t => {
    const { out } = reportOnFixture(t);
    const data = readData(out);
    for (const pr of data.prs)
      for (const p of pr.phases) {
        assert.equal(p.ms + p.idleMs, Date.parse(p.end) - Date.parse(p.start), `${pr.nn} ${p.phase}: running time plus waits is its elapsed time`);
        assert.ok(p.idleMs >= 0, `${pr.nn} ${p.phase} idle ${p.idleMs}`);
      }
    const idle = data.prs.flatMap(pr => pr.phases.filter(p => p.idleMs > 0).map(p => `${pr.nn} ${p.phase}`));
    assert.deepEqual(idle, ['01 ACCEPT', '01 DESIGN', '02 DESIGN', '03 DESIGN']);
    const design = data.prs[0].phases.find(p => p.phase === 'DESIGN');
    const gateWait = Date.parse('2026-12-14T17:06:51.904Z') - Date.parse('2026-12-14T17:05:51.575Z');
    assert.equal(design.idleMs, gateWait, 'PR 01 DESIGN waited only for your answer at the design gate');
  });

  test('--out writes the page and its data there, prints its file:// URL, and opens nothing', t => {
    const { out, stdout, cmux } = reportOnFixture(t);
    assert.deepEqual(fs.readdirSync(out).sort(), ['data.js', 'index.html']);
    assert.equal(fs.readFileSync(path.join(out, 'index.html'), 'utf8'), fs.readFileSync(path.join(TOOL, 'flow-report.html'), 'utf8'));
    assert.match(stdout, new RegExp(`file://${out}/index\\.html`));
    assert.deepEqual(cmux.calls(), []);
  });

  const subagent = (from, to, branch, agent_id = 'a1', session = 's') => [
    ...from ? [{ v: 1, t: at(from), event: 'SubagentStart', session, agent_id, agent_type: 'general-purpose', branch }] : [],
    ...to ? [{ v: 1, t: at(to), event: 'SubagentStop', session, agent_id, agent_type: 'general-purpose', branch }] : []];

  const reportFor = (t, events, feature = 'feat') => reportIn(scratch(t), events, feature).data;
  const phasesIn = data => data.prs.map(pr => ({ pr: `${pr.nn} ${pr.slug}`, phases: pr.phases.map(p => [p.phase, minutes(p)]) }));
  const phasesFor = (t, events, feature) => phasesIn(reportFor(t, events, feature));
  const phaseCountsOf = pr => pr.phases.map(p => [p.phase, minutes(p), p.commits]);

  const OVERNIGHT = [prompted('17:30', FEAT_A), stopped('18:00', FEAT_A), prompted(nextDay('09:00'), FEAT_A),
    committed(nextDay('09:05'), FEAT_A, 'design for a'), committed(nextDay('09:30'), FEAT_A, 'tidy for a')];

  test('a phase left overnight shows its running time, and the time not running beside it', t => {
    const data = reportFor(t, OVERNIGHT);
    const design = data.prs[0].phases.find(p => p.phase === 'DESIGN'), tidy = data.prs[0].phases.find(p => p.phase === 'TIDY');
    assert.deepEqual([design.ms, design.idleMs, tidy.ms, tidy.idleMs], [35 * 60000, 900 * 60000, 25 * 60000, 0]);
    assert.match(openPage(data).text, /DESIGN 35m .* · 15h00m not running TIDY 25m /);
  });

  const MONITOR_EVENT = '<task-notification>\n<task-id>m1</task-id>\n<summary>Monitor "suite finished" fired</summary>\n<event>PASS</event>\n</task-notification>';
  const BACKGROUND_RUN = [prompted('10:00', FEAT_A), stopped('10:05', FEAT_A), said('10:20', FEAT_A, NOTIFIED)];

  test('the time the agent stopped while its background command ran shows in the phase on the page', t => {
    const data = reportFor(t, [...BACKGROUND_RUN, committed('10:25', FEAT_A, 'acceptance tests for a')]);
    assert.match(openPage(data).text, /ACCEPT 25m /);
  });

  test('only working time counts in a phase: turns, subagents, and background work until it reports back', async t => {
    const stillWorking = (when, session) => ranBash(when, FEAT_A, 'node --test', { session });
    const begun = (when, session) => sessionStart(when, FEAT_A, session, 'startup'), ended = (when, session) => sessionEnd(when, FEAT_A, session);
    const accepted = (when, session) => ({ ...committed(when, FEAT_A, 'acceptance tests for a'), session });
    const workedTillEnd = [prompted('17:30', FEAT_A, 'A'), stopped('17:55', FEAT_A, 'A'), ended('17:56', 'A')];
    const rows = [
      ['the agent stopped while its background command ran: running', [...BACKGROUND_RUN, committed('10:25', FEAT_A, 'acceptance tests for a')],
        [['ACCEPT', 25]]],
      ['the agent stopped while its Monitor watched: running', [
        prompted('10:00', FEAT_A), stopped('10:05', FEAT_A), said('10:20', FEAT_A, MONITOR_EVENT), committed('10:25', FEAT_A, 'acceptance tests for a')],
        [['ACCEPT', 25]]],
      ['once the background work reported back, the time after the next Stop is not running', [
        ...BACKGROUND_RUN, stopped('10:25', FEAT_A), prompted('10:35', FEAT_A), committed('10:40', FEAT_A, 'acceptance tests for a')],
        [['ACCEPT', 30]]],
      ['the time after a Stop with no background work is not running', [
        prompted('10:00', FEAT_A), stopped('10:05', FEAT_A), prompted('10:15', FEAT_A), committed('10:20', FEAT_A, 'acceptance tests for a')],
        [['ACCEPT', 10]]],
      ['you answered before the background work reported back: only the time before your answer is not running', [
        prompted('10:00', FEAT_A), stopped('10:05', FEAT_A), prompted('10:10', FEAT_A), stopped('10:12', FEAT_A), said('10:20', FEAT_A, NOTIFIED),
        committed('10:25', FEAT_A, 'acceptance tests for a')],
        [['ACCEPT', 20]]],
      ['a Stop that asked you something, with the background work reporting back before you answered: the gap to the report is the agent\'s', [
        prompted('10:00', FEAT_A), stoppedSaying('10:05', FEAT_A, 'Keep the timezone column?'), said('10:20', FEAT_A, NOTIFIED), stopped('10:22', FEAT_A),
        prompted('10:30', FEAT_A), committed('10:35', FEAT_A, 'acceptance tests for a')],
        [['ACCEPT', 27]]],
      ['a Stop while a subagent is still working is running until the subagent stops', [
        prompted('10:00', FEAT_A), ...subagent('10:05', '10:20', FEAT_A), stopped('10:06', FEAT_A), prompted('10:30', FEAT_A), committed('10:40', FEAT_A, 'design for a')],
        [['DESIGN', 30]]],
      ['the time not running starts at the last Stop before the prompt', [
        prompted('10:00', FEAT_A), ...subagent('10:04', '10:20', FEAT_A), stopped('10:05', FEAT_A), stopped('10:25', FEAT_A), prompted('10:30', FEAT_A), committed('10:40', FEAT_A, 'design for a')],
        [['DESIGN', 35]]],
      ['a second prompt with no Stop between adds nothing', [
        prompted('10:00', FEAT_A), stopped('10:05', FEAT_A), prompted('10:10', FEAT_A), prompted('10:15', FEAT_A), committed('10:20', FEAT_A, 'design for a')],
        [['DESIGN', 15]]],
      ['a SubagentStop with no SubagentStart is passed over', [
        prompted('10:00', FEAT_A), stopped('10:05', FEAT_A), ...subagent(null, '10:10', FEAT_A, 'lost'), prompted('10:30', FEAT_A), committed('10:40', FEAT_A, 'design for a')],
        [['DESIGN', 15]]],
      ['a session with no event on the branch adds no running time', [
        prompted('10:00', FEAT_A), stopped('10:01', FEAT_A), prompted('10:02', 'main', 'o'), stopped('10:12', 'main', 'o'), prompted('10:15', FEAT_A), committed('10:20', FEAT_A, 'design for a')],
        [['DESIGN', 6]]],
      ['another session\'s turn on the branch, up to its last Stop, is running', [
        prompted('09:50', FEAT_A), stopped('10:00', FEAT_A), prompted('10:10', FEAT_A, 'b'), stopped('10:20', FEAT_A, 'b'), stopped('10:40', FEAT_A, 'b'),
        prompted('10:50', FEAT_A), committed('11:00', FEAT_A, 'design for a')],
        [['DESIGN', 50]]],
      ['another session\'s turn that never stops runs to its last event', [
        prompted('09:50', FEAT_A), stopped('10:00', FEAT_A), prompted('10:10', FEAT_A, 'b'), prompted('10:50', FEAT_A), committed('11:00', FEAT_A, 'design for a'), stillWorking('11:00', 'b')],
        [['DESIGN', 60]]],
      ['time two sessions spend not running at once counts once', [
        prompted('09:50', FEAT_A), prompted('09:55', FEAT_A, 'b'), stopped('10:00', FEAT_A), stopped('10:00', FEAT_A, 'b'), prompted('10:30', FEAT_A), prompted('10:30', FEAT_A, 'b'),
        committed('10:40', FEAT_A, 'design for a'), stillWorking('10:40', 'b')],
        [['DESIGN', 20]]],
      ["time between a session's clean end and the next session's work is not running", [
        ...workedTillEnd, begun(nextDay('09:00'), 'C'), prompted(nextDay('09:00'), FEAT_A, 'C'), accepted(nextDay('09:25'), 'C')],
        [['ACCEPT', 50]], 905],
      ['a session opened before its first prompt adds nothing until the prompt', [
        ...workedTillEnd, begun(nextDay('07:00'), 'C'), prompted(nextDay('09:00'), FEAT_A, 'C'), accepted(nextDay('09:25'), 'C')],
        [['ACCEPT', 50]], 905],
      ['a turn interrupted with Esc and left alone counts only to its last activity', [
        prompted('10:00', FEAT_A, 'A'), ranBash('10:10', FEAT_A, 'node --test', { session: 'A' }), ended('11:10', 'A'),
        prompted('12:00', FEAT_A, 'C'), accepted('12:05', 'C')],
        [['ACCEPT', 15]], 110],
      ["another session's work on the branch counts, even while this one is not running", [
        ...workedTillEnd, prompted('20:00', FEAT_A, 'B'), stopped('20:20', FEAT_A, 'B'), ended('20:21', 'B'),
        prompted(nextDay('09:00'), FEAT_A, 'C'), accepted(nextDay('09:25'), 'C')],
        [['ACCEPT', 70]], 885],
    ];
    for (const [what, events, phases, notRunning] of rows)
      await t.test(what, t => {
        const data = reportFor(t, events);
        assert.deepEqual(phasesIn(data), [{ pr: '01 a', phases }]);
        if (notRunning !== undefined) assert.equal(data.prs[0].phases[0].idleMs, notRunning * 60000);
      });
  });

  test('phases come from the commits the hook recorded, each timed from the end of the phase before it and counting the commits made in it', async t => {
    const sessionTurnBegunOnMain = prompted('09:50', 'main');
    const rows = [
      ['each phase ends at its last commit; the first starts at the branch\'s first event, whoever sent it', [
        sessionTurnBegunOnMain, { ...prompted('09:55', FEAT_A), agent_id: 'sub', agent_type: 'general-purpose' }, committed('10:05', FEAT_A, 'acceptance tests for a'), committed('10:20', FEAT_A, 'design for a'),
        committed('10:30', FEAT_A, 'red for a'), committed('10:40', FEAT_A, 'green 3 for a'), committed('10:50', FEAT_A, 'green complete for a'), committed('11:00', FEAT_A, 'tidy for a'),
        committed('11:10', FEAT_A, 'start review of a'), committed('11:25', FEAT_A, 'review done for a'), committed('11:30', FEAT_A, 'ship a')],
        [['ACCEPT', 10, 1], ['DESIGN', 15, 1], ['RED', 10, 1], ['GREEN', 20, 2], ['TIDY', 10, 1], ['REVIEW', 25, 2], ['HAND BACK', 5, 1]]],
      ['a sha recorded again later counts only where it was first recorded', [
        prompted('10:00', FEAT_A), committed('10:05', FEAT_A, 'acceptance tests for a', 'x1'), committed('10:20', FEAT_A, 'design for a', 'x2'),
        committed('10:45', FEAT_A, 'design for a', 'x2'), committed('10:50', FEAT_A, 'red for a', 'x3')],
        [['ACCEPT', 5, 1], ['DESIGN', 15, 1], ['RED', 30, 1]]],
      ['a commit first recorded on another branch, such as the one the PR was cut from, is not the PR\'s', [
        committed('09:50', 'main', 'pin x before y', 'm1'), prompted('10:00', FEAT_A), committed('10:01', FEAT_A, 'pin x before y', 'm1'),
        committed('10:05', FEAT_A, 'acceptance tests for a'), committed('10:20', FEAT_A, 'design for a')],
        [['ACCEPT', 5, 1], ['DESIGN', 15, 1]]],
      ['each commit one command made counts', [
        prompted('10:00', FEAT_A), committed('10:05', FEAT_A, 'acceptance tests for a'),
        { ...committed('10:20', FEAT_A, 'x'), commits: [{ sha: 'd1', subject: 'slice-tdd: design for a' }, { sha: 'r1', subject: 'slice-tdd: red for a' }, { sha: 'u1', subject: 'slice-tdd: update x for a' }] },
        committed('10:30', FEAT_A, 'green complete for a')],
        [['ACCEPT', 5, 1], ['DESIGN', 15, 1], ['RED', 0, 1], ['GREEN', 10, 2]]],
      ['lines appended out of time order count in time order', [
        committed('10:20', FEAT_A, 'design for a'), prompted('10:00', FEAT_A), committed('10:05', FEAT_A, 'acceptance tests for a')],
        [['ACCEPT', 5, 1], ['DESIGN', 15, 1]]],
      ['a commit for a phase already passed changes no phase\'s time', [
        prompted('10:00', FEAT_A), committed('10:05', FEAT_A, 'acceptance tests for a'), committed('10:20', FEAT_A, 'design for a'), committed('10:30', FEAT_A, 'red for a'),
        committed('10:40', FEAT_A, 'amend — the test was wrong'), committed('10:50', FEAT_A, 'tidy for a'), committed('10:55', FEAT_A, 'red for a'),
        committed('11:00', FEAT_A, 'review fix — a name'), committed('11:10', FEAT_A, 'make room for a'), committed('11:20', FEAT_A, 'hand back a')],
        [['ACCEPT', 5, 1], ['DESIGN', 15, 1], ['RED', 10, 1], ['GREEN', 10, 1], ['TIDY', 10, 1], ['REVIEW', 10, 2], ['HAND BACK', 20, 2]]],
      ['commits that set no phase, and commits that are not slice-tdd\'s, change no phase\'s time', [
        prompted('10:00', FEAT_A), committed('10:05', FEAT_A, 'acceptance tests for a'), committed('10:10', FEAT_A, 'R7 laid for a'), committed('10:20', FEAT_A, 'design for a'),
        committed('10:25', FEAT_A, 'update the old test for a'), committed('10:30', FEAT_A, 'pin x'), committed('10:35', FEAT_A, 'blocked — too big'),
        plainCommit('10:40', FEAT_A, 'Add a thing'), committed('10:50', FEAT_A, 'implement a')],
        [['ACCEPT', 5, 1], ['DESIGN', 15, 2], ['IMPLEMENT', 30, 5]]],
      ['commits before the first phase-ending commit count in the first phase', [
        prompted('10:00', FEAT_A), plainCommit('10:01', FEAT_A, 'Add a thing'), committed('10:02', FEAT_A, 'R7 laid for a'), committed('10:05', FEAT_A, 'acceptance tests for a')],
        [['ACCEPT', 5, 3]]],
      ['a commit after the last phase ends is counted in no phase', [
        prompted('10:00', FEAT_A), committed('10:05', FEAT_A, 'acceptance tests for a'), committed('10:20', FEAT_A, 'design for a'), plainCommit('10:30', FEAT_A, 'fix typo')],
        [['ACCEPT', 5, 1], ['DESIGN', 15, 1]]],
      ['ship and hand back both count in HAND BACK', [
        prompted('10:00', FEAT_A), committed('10:05', FEAT_A, 'review done for a'), committed('10:10', FEAT_A, 'ship a'), committed('10:15', FEAT_A, 'hand back a')],
        [['REVIEW', 5, 1], ['HAND BACK', 10, 2]]],
    ];
    for (const [what, events, phases] of rows)
      await t.test(what, t => assert.deepEqual(reportFor(t, events).prs.map(phaseCountsOf), [phases]));
  });

  const DEMO = 'demo/01-x';
  const DEMO_TIDY = [prompted('10:00', DEMO), committed('10:10', DEMO, 'green complete for x'), committed('10:20', DEMO, 'tidy — one'),
    committed('10:25', DEMO, 'tidy — two'), committed('10:30', DEMO, 'tidy — three'), committed('10:38', DEMO, 'tidy for x')];

  test('a phase shows how many commits it was made of', t => {
    const data = reportFor(t, DEMO_TIDY, 'demo');
    assert.deepEqual(phaseCountsOf(data.prs[0]), [['GREEN', 10, 1], ['TIDY', 28, 4]]);
    const { text } = openPage(data);
    assert.match(text, /GREEN 10m 1 commit(?!s)/);
    assert.match(text, /TIDY 28m 4 commits/);
  });

  test('an update commit and a plain commit made during TIDY count in TIDY, and the counts sum to the log\'s 7 commits', t => {
    const demoWithStrays = [...DEMO_TIDY, committed('10:24', DEMO, 'update the old test for x'), plainCommit('10:26', DEMO, 'fix typo')];
    const data = reportFor(t, demoWithStrays, 'demo');
    assert.deepEqual(phaseCountsOf(data.prs[0]), [['GREEN', 10, 1], ['TIDY', 28, 6]]);
    assert.equal(data.prs[0].phases.reduce((sum, p) => sum + p.commits, 0), 7);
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

  const skillCalled = (when, branch, skill = 'slice-tdd', session = 's') => ({ v: 1, t: at(when), event: 'PreToolUse', session, branch, tool: 'Skill', skill });
  const step = (name, start, end, ms, idleMs, more = {}) => ({ step: name, start: at(start), end: at(end), ms, idleMs, ...more });
  const round = (start, end, ms, commits, startedBy) => ({ start: at(start), end: at(end), ms, idleMs: 0, commits, startedBy });
  const stepNames = pr => pr.steps?.map(s => s.step);
  function assertStepsCover(pr) {
    const lastEnd = Math.max(...pr.steps.map(s => Date.parse(s.end)));
    assert.equal(pr.steps.reduce((sum, s) => sum + s.ms + s.idleMs, 0), lastEnd - Date.parse(pr.start), `PR ${pr.nn}: its steps add up to its first event → its last step's end`);
  }

  const DEMO_Y = 'demo/02-y';
  const DEMO_BUILD = [prompted('10:00', DEMO), skillCalled('10:01', DEMO),
    ...[['10:10', 'acceptance tests for x'], ['10:20', 'design for x'], ['10:30', 'red for x'], ['10:40', 'green complete for x'], ['10:45', 'tidy for x'],
      ['10:55', 'review done for x'], ['11:00', 'hand back x']].map(([when, subject]) => committed(when, DEMO, subject)),
    squashed('11:06', DEMO, 'main'), stopped('11:07', DEMO)];
  const DEMO_BUILT = [step('build', '10:00', '11:00', 60 * 60000, 0), step('boundary', '11:00', '11:06', 6 * 60000, 0)];
  const DEMO_PUBLISHED = [...DEMO_BUILD, prompted('11:20', DEMO), published('11:22', DEMO), stopped('11:23', DEMO)];
  const FIX_IT = 'the empty state reads wrong', FIX_AGAIN = 'still wrong on a narrow screen';
  const DEMO_TWO_FIXES = [...DEMO_BUILD,
    said('11:20', DEMO, FIX_IT), plainCommit('11:35', DEMO, 'X works, fixed.'), stopped('11:40', DEMO),
    said('12:00', DEMO, FIX_AGAIN), plainCommit('12:08', DEMO, 'X works, fixed again.'), stopped('12:11', DEMO),
    prompted('12:30', DEMO), published('12:32', DEMO), stopped('12:33', DEMO)];

  test("each PR shows its slice-loop steps in order, each with its running time", t => {
    const data = reportFor(t, DEMO_PUBLISHED, 'demo');
    assert.deepEqual(data.prs[0].steps, [
      ...DEMO_BUILT, step('publish', '11:06', '11:22', 3 * 60000, 13 * 60000)]);
    assert.match(openPage(data).text, /build 1h00m .*ACCEPT 10m .*HAND BACK 5m .*boundary 6m .*publish 3m /);
  });

  test("the user's slice review sending fixes back shows as review-fix rounds with their time", t => {
    const data = reportFor(t, DEMO_TWO_FIXES, 'demo');
    const pr = data.prs[0];
    assert.deepEqual(pr.steps, [
      ...DEMO_BUILT, step('review fixes', '11:20', '12:11', 31 * 60000, 20 * 60000, { commits: 2, rounds: [
        round('11:20', '11:40', 20 * 60000, 1, FIX_IT),
        round('12:00', '12:11', 11 * 60000, 1, FIX_AGAIN)] }),
      step('publish', '11:06', '12:32', 3 * 60000, 32 * 60000)]);
    assertStepsCover(pr);
    assert.match(openPage(data).text, /review fixes 31m 2 rounds · 2 commits /);
  });

  test("the time not running at the review stop is in no loop step's time", t => {
    const data = reportFor(t, [prompted('17:00', DEMO), committed('17:50', DEMO, 'hand back x'), squashed('17:55', DEMO, 'main'), stopped('18:00', DEMO),
      prompted(nextDay('09:00'), DEMO), published(nextDay('09:03'), DEMO), stopped(nextDay('09:04'), DEMO)], 'demo');
    const pr = data.prs[0];
    assert.deepEqual(pr.steps, [
      step('build', '17:00', '17:50', 50 * 60000, 0), step('boundary', '17:50', '17:55', 5 * 60000, 0), step('publish', '17:55', nextDay('09:03'), 8 * 60000, 900 * 60000)]);
    assertStepsCover(pr);
  });

  test("a PR's page data carries only what the page reads", t => {
    const root = scratch(t), saying = DEMO_TWO_FIXES.map(e => e.event === 'Stop' ? { ...e, last_message: SLICE_MSG } : e);
    const { data } = judgedReport(root, saying, labellingJudge(root));
    const [pr] = data.prs, keysOf = objects => [...new Set(objects.map(o => Object.keys(o).sort().join(' ')))];
    assert.deepEqual(Object.keys(pr).sort(), ['branch', 'nn', 'phases', 'slug', 'start', 'steps']);
    assert.deepEqual(keysOf(pr.phases), ['commits end idleMs ms phase start']);
    assert.deepEqual(keysOf(pr.steps), ['end idleMs ms start step', 'commits end idleMs ms rounds start step']);
    assert.deepEqual(keysOf(pr.steps.flatMap(s => s.rounds ?? [])), ['commits end idleMs ms start startedBy']);
    assert.deepEqual(keysOf(data.cycles), ['delivered end ms start startedBy where']);
  });

  test('a step a PR never went through is absent, not zero', t => {
    const data = reportFor(t, DEMO_PUBLISHED, 'demo');
    assert.deepEqual(stepNames(data.prs[0]), ['build', 'boundary', 'publish']);
    const { text } = openPage(data);
    assert.match(text, /review fixes — /);
    assert.doesNotMatch(text, /0 rounds/);
  });

  test('a PR the user built by hand shows "by hand" with no figures', t => {
    const data = reportFor(t, [...DEMO_PUBLISHED, prompted('11:30', DEMO_Y), stopped('11:31', DEMO_Y), prompted('13:00', DEMO_Y),
      ranBash('13:01', DEMO_Y, 'git status --short'),
      squashed('13:02', DEMO_Y, DEMO), stopped('13:03', DEMO_Y), prompted('13:10', DEMO_Y), published('13:11', DEMO_Y)], 'demo');
    const pr02 = data.prs[1];
    assert.deepEqual([pr02.nn, pr02.byHand, pr02.steps, pr02.phases], ['02', true, [], []]);
    assert.equal(data.prs[0].byHand, undefined, 'PR 01 is not by hand');
    const { text } = openPage(data);
    assert.match(text, /PR 02 · by hand · y /);
    assert.doesNotMatch(text.split('PR 02')[1], /\d+m\b/, 'no minutes for PR 02');
  });

  test('on the real feature, each PR shows its loop steps in order, with times taken from the log', t => {
    const { out } = reportOnFixture(t);
    const data = readData(out);
    const STEP_TIMES_COUNTED_FROM_FIXTURE = [
      [[4782143, 502996], [310059, 0]], [[14336164, 255090], [291568, 0]], [[5527208, 356750], [324732, 0]], [[4635203, 0], [403594, 0]],
      [[2871558, 0], [59523, 0]], [[2262338, 0], [48938, 0]], [[2137734, 0], [76623, 0]]];
    assert.deepEqual(data.prs.map(stepNames), PR_LINK.map(() => ['build', 'boundary']), 'held until one combined PR, none publishes its own branch');
    assert.deepEqual(data.prs.map(pr => pr.steps.map(s => [s.ms, s.idleMs])), STEP_TIMES_COUNTED_FROM_FIXTURE);
    const [build, boundary] = data.prs[0].steps;
    assert.deepEqual([build.start, build.end, boundary.start, boundary.end],
      ['2026-12-14T16:16:23.929Z', '2026-12-14T17:44:29.068Z', '2026-12-14T17:44:29.068Z', '2026-12-14T17:49:39.127Z']);
    for (const pr of data.prs) assertStepsCover(pr);
    assert.match(openPage(data).text.split('PR 02')[0], /build 1h19m .*boundary 5m /);
  });

  test('loop steps open and close on the events the hook marked', async t => {
    const A = DEMO, ACT_AT = '11:22';
    const rows = [
      ['an amend in the turn that publishes is not a review-fix round', [
        ...DEMO_BUILD, prompted('11:20', A), plainCommit('11:21', A, 'X works, amended.'), published(ACT_AT, A), stopped('11:23', A)],
        [...DEMO_BUILT, step('publish', '11:06', ACT_AT, 3 * 60000, 13 * 60000)]],
      ['a round resumed after a Stop with no prompt between is one round', [
        ...DEMO_BUILD, said('11:20', A, FIX_IT), plainCommit('11:30', A, 'fix one'), stopped('11:35', A), plainCommit('11:40', A, 'fix two'), stopped('11:45', A),
        prompted('12:00', A), published('12:02', A), stopped('12:03', A)],
        [...DEMO_BUILT, step('review fixes', '11:20', '11:45', 25 * 60000, 0, { commits: 2, rounds: [round('11:20', '11:45', 25 * 60000, 2, FIX_IT)] }),
          step('publish', '11:06', '12:02', 3 * 60000, 28 * 60000)]],
      ['a held PR with rounds: review fixes runs from the squash to the end of its last round', [
        ...DEMO_BUILD, said('11:20', A, FIX_IT), plainCommit('11:30', A, 'fix'), stopped('11:35', A), prompted('11:50', A), stopped('11:51', A)],
        [...DEMO_BUILT, step('review fixes', '11:06', '11:35', 16 * 60000, 13 * 60000, { commits: 1, rounds: [round('11:20', '11:35', 15 * 60000, 1, FIX_IT)] })]],
      ['a reset onto HEAD~1 after hand back is not a squash', [
        prompted('10:00', A), committed('10:10', A, 'hand back x'), squashed('10:20', A, 'HEAD~1'), stopped('10:30', A)],
        [step('build', '10:00', '10:10', 10 * 60000, 0)]],
      ['a reset onto a sha is not a squash', [
        prompted('10:00', A), committed('10:10', A, 'hand back x'), squashed('10:20', A, '0123456789abcdef0123456789abcdef01234567')],
        [step('build', '10:00', '10:10', 10 * 60000, 0)]],
      ['a reset onto a branch before build ends is not a squash', [
        prompted('10:00', A), squashed('10:05', A, 'main'), committed('10:10', A, 'hand back x')],
        [step('build', '10:00', '10:10', 10 * 60000, 0)]],
      ['a squash logged on the next PR\'s branch cut is its own PR\'s', [
        prompted('10:00', A), committed('11:00', A, 'hand back x'), squashed('11:06', DEMO_Y, 'main', { branch: A })],
        DEMO_BUILT],
      ['an act naming another branch is not the PR\'s publish', [
        ...DEMO_BUILD, prompted('11:20', A), published(ACT_AT, A, ['git push -u origin demo/all-slices', 'gh pr create --base main --head demo/all-slices --fill'])],
        DEMO_BUILT],
      ['an act before the squash is not the publish', [...DEMO_BUILD, published('10:58', A)],
        DEMO_BUILT],
      ['a bare push on the PR\'s branch publishes it', [...DEMO_BUILD, prompted('11:20', A), published(ACT_AT, A, ['git push'])],
        [...DEMO_BUILT, step('publish', '11:06', ACT_AT, 3 * 60000, 13 * 60000)]],
      ['gh pr create with no --head on the PR\'s branch publishes it', [...DEMO_BUILD, prompted('11:20', A), published(ACT_AT, A, ['gh pr create --fill'])],
        [...DEMO_BUILT, step('publish', '11:06', ACT_AT, 3 * 60000, 13 * 60000)]],
      ['a push naming the PR\'s branch publishes it from any branch', [...DEMO_BUILD, prompted('11:20', A), published(ACT_AT, 'main', [`git push origin ${A}`])],
        [...DEMO_BUILT, step('publish', '11:06', ACT_AT, 3 * 60000, 13 * 60000)]],
      ['opening the PR, not an earlier push, ends publish', [
        ...DEMO_BUILD, prompted('11:20', A), published('11:21', A, [`git push -u origin ${A}`]), published('11:25', A, ['gh pr create --fill'])],
        [...DEMO_BUILT, step('publish', '11:06', '11:25', 6 * 60000, 13 * 60000)]],
      ['a bare push with its output redirected publishes it', [...DEMO_BUILD, prompted('11:20', A), published(ACT_AT, A, ['git push -u origin 2>&1'])],
        [...DEMO_BUILT, step('publish', '11:06', ACT_AT, 3 * 60000, 13 * 60000)]],
      ['a held PR whose turns opened on another branch counts each of them that commits to it as a round', [
        prompted('10:00', 'main'), committed('10:10', A, 'hand back x'), squashed('10:20', A, 'main'), stopped('10:25', 'main'),
        said('10:30', 'main', FIX_IT), plainCommit('10:40', A, 'fix'), stopped('10:45', 'main')],
        [step('build', '10:10', '10:10', 0, 0), step('boundary', '10:10', '10:20', 10 * 60000, 0),
          step('review fixes', '10:20', '10:45', 20 * 60000, 5 * 60000, { commits: 1, rounds: [round('10:30', '10:45', 15 * 60000, 1, FIX_IT)] })]],
      ['a PR the agent is building without slice-tdd, not yet squashed, shows build up to its last commit', [
        prompted('10:00', A), plainCommit('10:20', A, 'one'), stopped('10:30', A)],
        [step('build', '10:00', '10:20', 20 * 60000, 0)]],
      ['a PR with no commit yet shows no steps', [prompted('10:00', A), stopped('10:30', A)], []],
      ['a PR the agent built without slice-tdd keeps its steps, build ending at its last commit before the squash', [
        prompted('10:00', A), plainCommit('10:20', A, 'one'), plainCommit('10:40', A, 'two'), stopped('10:45', A),
        prompted('11:00', A), squashed('11:05', A, 'main'), published('11:06', A)],
        [step('build', '10:00', '10:40', 40 * 60000, 0), step('boundary', '10:40', '11:05', 10 * 60000, 15 * 60000), step('publish', '11:05', '11:06', 1 * 60000, 0)]],
    ];
    for (const [what, events, steps] of rows)
      await t.test(what, t => {
        const pr = reportFor(t, events, 'demo').prs[0];
        assert.deepEqual(pr.steps, steps);
        if (steps.length) assertStepsCover(pr);
      });
  });

  test('a PR is by hand when its first commit comes in the turn that squashes it, or it used navigator', async t => {
    const Y = DEMO_Y;
    const rows = [
      ["the loop commits the user's work and squashes it in one turn", [
        prompted('13:00', Y), stopped('13:01', Y), prompted('13:10', Y), plainCommit('13:11', Y, 'wip'), squashed('13:12', Y, DEMO), published('13:13', Y)], true],
      ['a navigator session marks it by hand whatever its commits', [
        prompted('13:00', Y), skillCalled('13:01', Y, 'navigator'), plainCommit('13:20', Y, 'step'), stopped('13:30', Y),
        prompted('14:00', Y), squashed('14:01', Y, DEMO), published('14:02', Y)], true],
      ['a navigator called by its plugin name marks it by hand too', [
        prompted('13:00', Y), skillCalled('13:01', Y, 'navigator:navigator'), plainCommit('13:20', Y, 'step'), stopped('13:30', Y),
        prompted('14:00', Y), squashed('14:01', Y, DEMO), published('14:02', Y)], true],
      ['commits in an earlier turn than the squash are the agent\'s', [
        prompted('13:00', Y), plainCommit('13:20', Y, 'step'), stopped('13:30', Y), prompted('14:00', Y), squashed('14:01', Y, DEMO), published('14:02', Y)], false],
      ['a slice-tdd skill call is never by hand', [
        prompted('13:00', Y), skillCalled('13:01', Y), committed('13:05', Y, 'hand back y'), squashed('13:06', Y, DEMO)], false],
    ];
    for (const [what, events, byHand] of rows)
      await t.test(what, t => {
        const pr = reportFor(t, events, 'demo').prs[0];
        assert.equal(pr.byHand === true, byHand);
        if (byHand) assert.deepEqual([pr.steps, pr.phases], [[], []]);
        else assert.ok(pr.steps?.length > 0, 'an agent-built PR keeps its steps');
      });
  });

  const pushed = (when, branch, act = 'git push') => published(when, branch, [act]);
  const SEND_BACK = 'reviewer says the retry loop swallows errors', CI_RED = 'CI fails on node 20';
  const SENT_BACK_ONCE = [said('13:00', DEMO, SEND_BACK), plainCommit('13:20', DEMO, 'one'), plainCommit('13:30', DEMO, 'two'), plainCommit('13:40', DEMO, 'three'),
    pushed('14:00', DEMO), stopped('14:01', DEMO)];
  const afterPublishOf = pr => pr.steps.find(s => s.step === 'after publish');
  const Y_PUBLISHED = [prompted('12:00', DEMO_Y), plainCommit('12:10', DEMO_Y, 'y works'), stopped('12:15', DEMO_Y),
    prompted('12:20', DEMO_Y), squashed('12:21', DEMO_Y, DEMO), published('12:22', DEMO_Y), stopped('12:23', DEMO_Y)];

  test('a PR sent back after publish shows its after-publish step, round by round', t => {
    const data = reportFor(t, [...DEMO_PUBLISHED, ...SENT_BACK_ONCE], 'demo');
    const span = { start: at('13:00'), end: at('14:00'), ms: 60 * 60000, idleMs: 0, commits: 3 };
    assert.deepEqual(afterPublishOf(data.prs[0]), { step: 'after publish', ...span, rounds: [{ ...span, startedBy: SEND_BACK }] });
    assert.deepEqual(stepNames(data.prs[0]), ['build', 'boundary', 'publish', 'after publish']);
    assert.match(openPage(data).text, /after publish 1h00m 1 round · 3 commits .*round 1 1h00m 3 commits .* · started by 'reviewer says the retry loop swallows errors'/);
  });

  test('after-publish rounds start at a send-back prompt and end when the agent comes back', async t => {
    const A = DEMO, B = DEMO_Y;
    const rows = [
      ['ends at the push', [...DEMO_PUBLISHED, ...SENT_BACK_ONCE], [[SEND_BACK, 60, 3]]],
      ['two send-backs give 2 rounds', [...DEMO_PUBLISHED, ...SENT_BACK_ONCE,
        said('15:00', A, CI_RED), plainCommit('15:10', A, 'node 20'), pushed('15:20', A), stopped('15:21', A)],
        [[SEND_BACK, 60, 3], [CI_RED, 20, 1]]],
      ['a no-commit round ends at its Stop', [...DEMO_PUBLISHED,
        said('13:00', A, 'is the retry bounded?'), stopped('13:05', A), said('14:00', B, 'start the next one'), stopped('14:30', B)],
        [['is the retry bounded?', 5, 0]]],
      ['a red suite fixed and pushed', [...DEMO_PUBLISHED,
        said('13:00', A, 'suite went red, fix it'), plainCommit('13:15', A, 'fix the suite'), pushed('13:20', A), stopped('13:21', A)],
        [['suite went red, fix it', 20, 1]]],
      ['nothing after publish → absent', DEMO_PUBLISHED, undefined],
      ['held → absent', [...DEMO_BUILD, said('13:00', A, SEND_BACK), plainCommit('13:20', A, 'one'), stopped('13:21', A)], undefined],
      ['by hand → absent', [prompted('13:00', B), skillCalled('13:01', B, 'navigator'), plainCommit('13:20', B, 'step'), stopped('13:30', B),
        prompted('14:00', B), squashed('14:01', B, A), published('14:02', B), stopped('14:03', B),
        said('15:00', B, SEND_BACK), plainCommit('15:10', B, 'fix'), pushed('15:20', B), stopped('15:21', B)], undefined, '02'],
      ['a "go on" turn that stops on the next branch is not a round', [...DEMO_PUBLISHED, ...SENT_BACK_ONCE,
        said('15:00', A, 'go on'), plainCommit('15:10', B, 'y work'), stopped('15:30', B)],
        [[SEND_BACK, 60, 3]]],
      ['a force-push restack is not a round', [...DEMO_PUBLISHED,
        said('13:00', B, 'restack the stack'), pushed('13:04', A, 'git push -f'), pushed('13:05', A, 'git push --force-with-lease'), pushed('13:06', A, `git push origin +${A}`),
        pushed('13:07', B, 'git push -f'), stopped('13:08', B)],
        undefined],
      ['a restack ending on a published last branch is not that PR\'s round', [...DEMO_PUBLISHED, ...Y_PUBLISHED,
        said('14:00', B, 'reviewer on PR 01 says rename x'), plainCommit('14:10', A, 'rename x'), pushed('14:15', A),
        pushed('14:20', B, 'git push --force-with-lease'), stopped('14:21', B)],
        undefined, '02'],
      ['a force-push-only restack ending on a published last branch is not that PR\'s round', [...DEMO_PUBLISHED, ...Y_PUBLISHED,
        said('14:00', B, 'restack the stack'), pushed('14:05', A, 'git push --force-with-lease'), stopped('14:06', B)],
        undefined, '02'],
      ['a round the log ends inside closes at its last Stop', [...DEMO_PUBLISHED,
        said('13:00', A, SEND_BACK), plainCommit('13:10', A, 'one'), stopped('13:15', A)],
        [[SEND_BACK, 15, 1]]],
      ['a harness message opens no round', [...DEMO_PUBLISHED,
        said('13:00', A, NOTIFIED), plainCommit('13:10', A, 'fix'), pushed('13:15', A), stopped('13:16', A)],
        undefined],
    ];
    for (const [what, events, rounds, nn = '01'] of rows)
      await t.test(what, t => {
        const step = afterPublishOf(reportFor(t, events, 'demo').prs.find(pr => pr.nn === nn));
        assert.deepEqual(step?.rounds.map(r => [r.startedBy, minutes(r), r.commits]), rounds);
        if (step) assert.deepEqual([step.ms, step.idleMs, step.commits], ['ms', 'idleMs', 'commits'].map(key => step.rounds.reduce((sum, r) => sum + r[key], 0)));
      });
  });

  const inSession = (session, events) => events.map(e => ({ ...e, session }));

  test('with two sessions on a PR, by hand and round ends read as they do in one', async t => {
    const X = DEMO, Y = DEMO_Y, FIRST = 'the column names are wrong';
    const later = inSession('o', [prompted('15:00', Y), stopped('15:05', Y)]);
    const byHandRows = [
      ['a by-hand turn with no Stop stays by hand when another session works on the branch later', [
        ...inSession('b', [prompted('13:00', Y), stopped('13:01', Y), prompted('13:10', Y), plainCommit('13:11', Y, 'wip'), squashed('13:12', Y, X), published('13:13', Y)]),
        ...later], true],
      ['commits in one session squashed in another, in a turn with no Stop, are the agent\'s', [
        ...inSession('a', [prompted('13:00', Y), plainCommit('13:20', Y, 'step'), stopped('13:30', Y)]),
        ...inSession('b', [prompted('14:00', Y), squashed('14:01', Y, X), published('14:02', Y)]), ...later], false],
    ];
    for (const [what, events, byHand] of byHandRows)
      await t.test(what, t => assert.equal(reportFor(t, events, 'demo').prs[0].byHand === true, byHand));
    await t.test('an after-publish round in a second session ends at its push, whatever comes later', t => {
      const pr = reportFor(t, [...DEMO_PUBLISHED, ...inSession('b', [said('13:00', X, SEND_BACK), plainCommit('13:20', X, 'one'), pushed('14:00', X)]),
        stopped('15:00', X)], 'demo').prs[0];
      assert.deepEqual(afterPublishOf(pr).rounds.map(r => [r.startedBy, minutes(r), r.commits]), [[SEND_BACK, 60, 1]]);
    });
    await t.test('a review round in a second session ends at its own Stop, not at the first session\'s later events', t => {
      const pr = reportFor(t, [...DEMO_BUILD, ...inSession('b', [said('12:05', X, FIRST), plainCommit('12:10', X, 'X works, renamed.'), stopped('12:12', X),
        prompted('12:40', X), published('12:42', X), stopped('12:43', X)]), prompted('13:00', X), stopped('13:05', X)], 'demo').prs[0];
      assert.deepEqual(reviewFixesOf(pr).rounds.map(r => [r.startedBy, minutes(r), r.commits]), [[FIRST, 7, 1]]);
    });
  });

  const SPLIT = 'the timing table is unreadable, split it', KEEP_HEADER = 'no, keep the header', BOLD_HEADER = 'no, the header stays bold';
  const SENT_BACK_AT_REVIEW = [...DEMO_BUILD,
    said('12:05', DEMO, SPLIT), stopped('12:15', DEMO), said('12:15', DEMO, KEEP_HEADER), stopped('12:30', DEMO), said('12:30', DEMO, BOLD_HEADER),
    plainCommit('12:44', DEMO, 'X works, split.'), plainCommit('12:45', DEMO, 'X works, header kept.'), stopped('12:45', DEMO),
    prompted('13:00', DEMO), published('13:02', DEMO), stopped('13:03', DEMO)];
  const reviewFixesOf = pr => pr.steps.find(s => s.step === 'review fixes');

  test("review fixes count rounds from the user's send-back prompt, not the round's first commit", t => {
    const pr = reportFor(t, SENT_BACK_AT_REVIEW, 'demo').prs[0];
    const span = { start: at('12:05'), end: at('12:45'), ms: 40 * 60000, idleMs: 0, commits: 2 };
    const { rounds: [{ unjudged, ...round }], ...step } = reviewFixesOf(pr);
    assert.deepEqual({ ...step, rounds: [round] }, { step: 'review fixes', ...span, rounds: [{ ...span, startedBy: SPLIT }] });
    assertStepsCover(pr);
  });

  test('review rounds start at a send-back prompt and end when the agent re-presents', async t => {
    const A = DEMO, FIRST = 'the column names are wrong', RENAME = 'also rename the column', WHY = 'why is boundary 0m here?';
    const approved = (when, publishAt, stopAt) => [prompted(when, A), published(publishAt, A), stopped(stopAt, A)];
    const ONE_ROUND = [said('12:05', A, FIRST), plainCommit('12:10', A, 'X works, renamed.'), stopped('12:12', A)];
    const rows = [
      ['the send-back row', SENT_BACK_AT_REVIEW, [[SPLIT, 40, 2]]],
      ['a second send-back after a re-presentation starts a second round', [...DEMO_BUILD, ...ONE_ROUND,
        said('12:20', A, RENAME), plainCommit('12:25', A, 'X works, column renamed.'), stopped('12:27', A), ...approved('12:40', '12:42', '12:43')],
        [[FIRST, 7, 1], [RENAME, 7, 1]]],
      ['a round with no commits still counts', [...DEMO_BUILD, said('12:05', A, WHY), stopped('12:10', A), ...approved('12:20', '12:22', '12:23')],
        [[WHY, 5, 0]]],
      ['approved without a send-back → absent', DEMO_PUBLISHED, undefined],
      ['a task-notification at the review stop opens no round', [...DEMO_BUILD,
        said('12:05', A, NOTIFIED), plainCommit('12:06', A, 'X works, fixed.'), stopped('12:07', A),
        ...approved('12:20', '12:22', '12:23')],
        undefined],
    ];
    for (const [what, events, rounds] of rows)
      await t.test(what, t => {
        const pr = reportFor(t, events, 'demo').prs[0];
        const step = reviewFixesOf(pr);
        assert.deepEqual(step?.rounds.map(r => [r.startedBy, minutes(r), r.commits]), rounds);
        if (step) assert.deepEqual([step.end, step.commits], [step.rounds.at(-1).end, step.rounds.reduce((sum, r) => sum + r.commits, 0)]);
        assertStepsCover(pr);
      });
  });

  test('work after publish stays out of review fixes', t => {
    const A = DEMO, FIRST = 'the column names are wrong';
    const pr = reportFor(t, [...DEMO_BUILD, said('12:05', A, FIRST), plainCommit('12:10', A, 'X works, renamed.'), stopped('12:12', A),
      prompted('12:20', A), published('12:22', A), stopped('12:23', A), ...SENT_BACK_ONCE], 'demo').prs[0];
    const roundRows = step => step.rounds.map(r => [r.startedBy, minutes(r), r.commits]);
    assert.deepEqual(roundRows(reviewFixesOf(pr)), [[FIRST, 7, 1]]);
    assert.deepEqual(roundRows(afterPublishOf(pr)), [[SEND_BACK, 60, 3]]);
  });

  test('work before publish reads the same with or without what follows it', t => {
    const before = reportFor(t, DEMO_TWO_FIXES, 'demo').prs[0];
    const after = reportFor(t, [...DEMO_TWO_FIXES, ...SENT_BACK_ONCE], 'demo').prs[0];
    assert.deepEqual(stepNames(after), [...stepNames(before), 'after publish']);
    assert.deepEqual(after.steps.slice(0, -1), before.steps);
    assert.deepEqual(after.phases, before.phases);
  });

  const onDay13 = time => onDay(13, time);
  const invoked = (when, skill, session) => ({ ...prompted(when, 'main', session), prompt: `/${skill} demo` });
  const SPEC_SESSION = [invoked(onDay13('09:00'), 'feature-spec', 'spec'), filesNamed(onDay13('09:01'), ['spec-demo.md'], 'spec'), stopped(onDay13('09:10'), 'main', 'spec'),
    prompted(onDay13('11:10'), 'main', 'spec'), stopped(onDay13('11:30'), 'main', 'spec')];
  const PLAN_SESSION = [invoked(onDay13('13:00'), 'slice-plan', 'plan'), filesNamed(onDay13('13:01'), ['spec-demo.md'], 'plan'), filesNamed(onDay13('13:05'), ['slices-demo.md'], 'plan'),
    stopped(onDay13('13:15'), 'main', 'plan'), prompted(onDay13('13:45'), 'main', 'plan'), stopped(onDay13('13:50'), 'main', 'plan')];
  const SPEC = step('spec', onDay13('09:00'), onDay13('11:30'), 30 * 60000, 120 * 60000);
  const PLAN = step('plan', onDay13('13:00'), onDay13('13:50'), 20 * 60000, 30 * 60000);
  const specPlanSteps = (t, events, feature = 'demo') => reportFor(t, events, feature).featureSteps;

  test('the feature view shows a spec step with its running time, before the plan and the PRs', t => {
    const data = reportFor(t, [...SPEC_SESSION, ...PLAN_SESSION, ...DEMO_BUILD], 'demo');
    assert.deepEqual(data.featureSteps.map(s => s.step), ['spec', 'plan']);
    assert.deepEqual(data.featureSteps[0], SPEC, 'its 2h wait on you is in idleMs, not ms');
    assert.match(openPage(data).text, /spec 30m .*plan 20m .*PR 01 /);
  });

  test('the plan step shows its running time, the time not running at the alignment gate left out', t => {
    const data = reportFor(t, [...SPEC_SESSION, ...PLAN_SESSION, ...DEMO_BUILD], 'demo');
    assert.deepEqual(data.featureSteps[1], PLAN);
    assert.match(openPage(data).text, /plan 20m /);
  });

  test('a feature that started at slice-plan shows its spec step as absent', t => {
    const planOnly = PLAN_SESSION.filter(e => !e.files?.includes('spec-demo.md'));
    const data = reportFor(t, [...planOnly, ...DEMO_BUILD], 'demo');
    assert.deepEqual(data.featureSteps, [PLAN]);
    const { text } = openPage(data);
    assert.match(text, /spec — /);
    assert.doesNotMatch(text, /spec 0m/);
  });

  test("another feature's spec session does not appear in this feature", t => {
    const OTHER = [invoked(onDay13('09:30'), 'feature-spec', 'other'), filesNamed(onDay13('09:31'), ['spec-other.md'], 'other'), stopped(onDay13('09:45'), 'main', 'other')];
    const events = [...SPEC_SESSION, ...OTHER, ...PLAN_SESSION, ...DEMO_BUILD];
    assert.deepEqual(specPlanSteps(t, events), [SPEC, PLAN], "other's 15m inside demo's wait leave demo's spec as it was");
    assert.deepEqual(specPlanSteps(t, events, 'other'), [step('spec', onDay13('09:30'), onDay13('09:45'), 15 * 60000, 0)]);
  });

  test('on the real feature, the spec and plan steps appear with times from the log', t => {
    const { data } = reportOn(scratch(t), SPEC_PLAN_FIXTURE, 'flow-observability');
    const COUNTED_FROM_TRANSCRIPT = [
      { step: 'spec', start: '2026-12-17T21:58:10.895Z', end: '2026-12-17T22:20:06.291Z', ms: 253862, idleMs: 1061534 },
      { step: 'plan', start: '2026-12-17T22:20:32.521Z', end: '2026-12-17T23:14:44.595Z', ms: 533988, idleMs: 2718086 }];
    assert.deepEqual(data.featureSteps, COUNTED_FROM_TRANSCRIPT);
    assert.match(openPage(data).text, /spec 4m .*plan 8m /);
  });

  test('spec and plan steps open at their skill and close at the last turn end before the next one', async t => {
    const S = 'one';
    const rows = [
      ['in one session: spec closes before /slice-plan, plan before /slice-loop', [
        invoked(onDay13('09:00'), 'feature-spec', S), filesNamed(onDay13('09:05'), ['spec-demo.md'], S), stopped(onDay13('09:20'), 'main', S),
        prompted(onDay13('09:50'), 'main', S), stopped(onDay13('10:00'), 'main', S),
        invoked(onDay13('10:30'), 'slice-plan', S), filesNamed(onDay13('10:35'), ['slices-demo.md'], S), stopped(onDay13('10:50'), 'main', S),
        invoked(onDay13('11:00'), 'slice-loop', S), stopped(onDay13('11:05'), 'main', S)],
        [step('spec', onDay13('09:00'), onDay13('10:00'), 30 * 60000, 30 * 60000), step('plan', onDay13('10:30'), onDay13('10:50'), 20 * 60000, 0)]],
      ['a spec resumed in a second session sums both', [
        invoked(onDay13('09:00'), 'feature-spec', 'a'), filesNamed(onDay13('09:01'), ['spec-demo.md'], 'a'), stopped(onDay13('09:20'), 'main', 'a'),
        invoked(onDay13('14:00'), 'feature-spec', 'b'), filesNamed(onDay13('14:01'), ['spec-demo.md'], 'b'), stopped(onDay13('14:10'), 'main', 'b')],
        [step('spec', onDay13('09:00'), onDay13('14:10'), 30 * 60000, 0)]],
      ['a spec of another name counts when one command of the plan session names it beside the plan', [
        invoked(onDay13('09:00'), 'feature-spec', 'a'), filesNamed(onDay13('09:01'), ['spec-csv.md'], 'a'), stopped(onDay13('09:10'), 'main', 'a'),
        invoked(onDay13('10:00'), 'slice-plan', 'b'), filesNamed(onDay13('10:01'), ['spec-csv.md', 'slices-demo.md'], 'b'), stopped(onDay13('10:20'), 'main', 'b')],
        [step('spec', onDay13('09:00'), onDay13('09:10'), 10 * 60000, 0), step('plan', onDay13('10:00'), onDay13('10:20'), 20 * 60000, 0)]],
      ['a spec of another name the plan only looked at is not this feature\'s', [
        invoked(onDay13('09:00'), 'feature-spec', 'a'), filesNamed(onDay13('09:01'), ['spec-csv.md'], 'a'), stopped(onDay13('09:10'), 'main', 'a'),
        invoked(onDay13('10:00'), 'slice-plan', 'b'), filesNamed(onDay13('10:01'), ['spec-csv.md'], 'b'), filesNamed(onDay13('10:02'), ['slices-demo.md'], 'b'),
        stopped(onDay13('10:20'), 'main', 'b')],
        [step('plan', onDay13('10:00'), onDay13('10:20'), 20 * 60000, 0)]],
      ['a spec of another name named beside the plan outside the plan session is not this feature\'s', [
        invoked(onDay13('09:00'), 'feature-spec', 'a'), filesNamed(onDay13('09:01'), ['spec-csv.md'], 'a'), stopped(onDay13('09:10'), 'main', 'a'),
        invoked(onDay13('10:00'), 'slice-plan', 'b'), filesNamed(onDay13('10:02'), ['slices-demo.md'], 'b'),
        stopped(onDay13('10:20'), 'main', 'b'), invoked(onDay13('10:30'), 'slice-loop', 'b'), filesNamed(onDay13('10:31'), ['spec-csv.md', 'slices-demo.md'], 'b'),
        stopped(onDay13('10:40'), 'main', 'b')],
        [step('plan', onDay13('10:00'), onDay13('10:20'), 20 * 60000, 0)]],
      ['a step its session leaves in the same turn ends at the next invocation', [
        invoked(onDay13('09:00'), 'feature-spec', S), filesNamed(onDay13('09:05'), ['spec-demo.md'], S),
        skillCalled(onDay13('09:10'), 'main', 'slice-plan', S), filesNamed(onDay13('09:15'), ['slices-demo.md'], S), stopped(onDay13('09:30'), 'main', S)],
        [step('spec', onDay13('09:00'), onDay13('09:10'), 10 * 60000, 0), step('plan', onDay13('09:10'), onDay13('09:30'), 20 * 60000, 0)]],
      ['invoking an open step again, typed or by a Skill call, changes nothing', [
        invoked(onDay13('09:00'), 'feature-spec', S), skillCalled(onDay13('09:01'), 'main', 'agent-tools:feature-spec', S),
        filesNamed(onDay13('09:02'), ['spec-demo.md'], S), stopped(onDay13('09:10'), 'main', S),
        invoked(onDay13('09:40'), 'feature-spec', S), stopped(onDay13('09:50'), 'main', S)],
        [step('spec', onDay13('09:00'), onDay13('09:50'), 20 * 60000, 30 * 60000)]],
      ['a Skill call opens a step as a typed command does; a subagent\'s does not', [
        prompted(onDay13('09:00'), 'main', S), skillCalled(onDay13('09:01'), 'main', 'agent-tools:slice-plan', S),
        filesNamed(onDay13('09:02'), ['slices-demo.md'], S), stopped(onDay13('09:20'), 'main', S),
        prompted(onDay13('10:00'), 'main', 'c'), { ...skillCalled(onDay13('10:01'), 'main', 'feature-spec', 'c'), agent_id: 'a1' },
        filesNamed(onDay13('10:02'), ['spec-demo.md'], 'c'), stopped(onDay13('10:10'), 'main', 'c')],
        [step('plan', onDay13('09:01'), onDay13('09:20'), 19 * 60000, 0)]],
    ];
    for (const [what, events, steps] of rows)
      await t.test(what, t => assert.deepEqual(specPlanSteps(t, events), steps));
  });

  const atSecond = (time, second) => `${at(time).slice(0, 17)}${second}.000Z`;
  const cycle = (where, start, end, ms, startedBy, delivered = 'no message logged') => ({ where, start: at(start), end: at(end), ms, startedBy, delivered });
  const labelled = (delivered, shown) => ({ ...shown, delivered });
  const SLICE_MSG = 'PR 03 is ready for your review: the CSV export, squashed onto its base.';
  const GATE_MSG = 'Here is the design for the CSV export. Agree to it, or tell me what to change?';
  const QUESTION_MSG = 'Should the timezone column go last, or stay where it is?';
  const PLAN_MSG = 'Here is the plan: three PRs, the export first. Agree to it?';
  const DONE_MSG = 'Published: the PR is open.';
  const LABELS = { [SLICE_MSG]: 'slice review', [GATE_MSG]: 'gate', [QUESTION_MSG]: 'question', [PLAN_MSG]: 'plan to agree', [DONE_MSG]: 'other' };
  const labellingJudge = (dir, more = {}, options) => workingJudge(dir, { ...LABELS, ...more }, options);
  const PEER_DONE = 'Another Claude session sent a message:\n<agent-message from="fork">done</agent-message>';
  const DEMO_C = 'demo/03-c';

  test('the feature view lists a feature\'s cycles in order, each with its label and time', t => {
    const ANSWER = 'CSV only', root = scratch(t);
    const { data } = judgedReport(root, [
      invoked('08:50', 'feature-spec', 'a'), filesNamed('08:51', ['spec-demo.md'], 'a'), stoppedSaying('08:55', 'main', QUESTION_MSG, 'a'),
      said(atSecond('09:00', '00'), 'main', ANSWER, 'a'), stoppedSaying(atSecond('09:00', '20'), 'main', QUESTION_MSG, 'a'),
      invoked('10:00', 'slice-plan', 'b'), filesNamed('10:05', ['slices-demo.md'], 'b'), stoppedSaying('10:12', 'main', PLAN_MSG, 'b'),
      said('11:00', DEMO, 'build PR 01'), skillCalled('11:01', DEMO),
      ...builtThroughSquash(DEMO, [['11:10', 'acceptance tests for x'], ['11:20', 'design for x'], ['11:35', 'hand back x'], ['11:40']]), stoppedSaying('11:41', DEMO, SLICE_MSG)],
    labellingJudge(root));
    assert.deepEqual(data.cycles?.map(c => [c.where, c.delivered, c.ms]), [
      ['spec', 'question', 5 * 60000], ['spec', 'question', 20000], ['plan', 'plan to agree', 12 * 60000], ['PR 01', 'slice review', 41 * 60000]]);
    assert.match(openPage(data).text, /spec → question 5m .*spec → question 20s .*plan → plan to agree 12m .*PR 01 → slice review 41m .*PR 01 · /);
    assert.match(openPage(data).text, /wall-clock time, not-running time included, unlike the steps' running time/);
  });

  test('a cycle runs from a request to the Stop it ends at', async t => {
    const A = DEMO, Y = DEMO_Y;
    const rows = [
      ['a request runs to the Stop it ends at, subagents and all', [
        said('10:02', DEMO_C, 'build PR 03'), skillCalled('10:03', DEMO_C), ...subagent('10:05', '10:30', DEMO_C),
        ...builtThroughSquash(DEMO_C, [['10:10', 'acceptance tests for c'], ['10:20', 'design for c'], ['10:35', 'green complete for c'], ['10:45', 'hand back c'], ['10:48']]),
        stopped('10:49', DEMO_C)],
        [cycle('PR 03', '10:02', '10:49', 47 * 60000, 'build PR 03')]],
      ['an answer in a spec step runs to the Stop it ends at', [
        invoked('08:50', 'feature-spec'), filesNamed('08:51', ['spec-demo.md'], 's'), stopped('08:55', 'main'),
        said(atSecond('09:00', '00'), 'main', 'CSV only'), stopped(atSecond('09:00', '20'), 'main')],
        [cycle('spec', '08:50', '08:55', 5 * 60000, '/feature-spec demo'),
          cycle('spec', atSecond('09:00', '00'), atSecond('09:00', '20'), 20000, 'CSV only')]],
      ['background work: a Stop while a subagent runs stays inside the cycle', [
        said('10:00', A, 'run it in the background'), ...subagent('10:01', '10:18', A), stopped('10:05', A),
        said('10:20', A, NOTIFIED), stopped('10:30', A), said('10:40', A, 'next'), stopped('10:41', A)],
        [cycle('PR 01', '10:00', '10:30', 30 * 60000, 'run it in the background'), cycle('PR 01', '10:40', '10:41', 60000, 'next')]],
      ['a harness-opened turn opens no cycle, and one after a request stays in its cycle', [
        said('09:50', A, NOTIFIED), stopped('09:55', A),
        said('10:00', A, 'build it'), stopped('10:10', A), said('10:12', A, PEER_DONE), stopped('10:15', A)],
        [cycle('PR 01', '10:00', '10:15', 15 * 60000, 'build it')]],
      ['a by-hand PR\'s cycles are dropped', [
        said('10:00', A, 'build PR 01'), stopped('10:05', A),
        said('13:00', Y, 'drive with me'), skillCalled('13:01', Y, 'navigator'), plainCommit('13:20', Y, 'step'), stopped('13:30', Y)],
        [cycle('PR 01', '10:00', '10:05', 5 * 60000, 'build PR 01')]],
      ['a plain-text request before the Skill call is still the spec\'s or the plan\'s', [
        said('09:00', 'main', 'spec the csv export'), skillCalled('09:01', 'main', 'feature-spec'), filesNamed('09:02', ['spec-demo.md'], 's'), stopped('09:10', 'main'),
        said('10:00', 'main', 'now plan it'), skillCalled('10:01', 'main', 'slice-plan'), filesNamed('10:05', ['slices-demo.md'], 's'), stopped('10:20', 'main')],
        [cycle('spec', '09:00', '09:10', 10 * 60000, 'spec the csv export'),
          cycle('plan', '10:00', '10:20', 20 * 60000, 'now plan it')]],
      ['a request on a PR\'s branch that stops off every PR\'s branch stays that PR\'s', [
        said('10:00', A, 'check out main'), stopped('10:05', 'main')],
        [cycle('PR 01', '10:00', '10:05', 5 * 60000, 'check out main')]],
      ['a request on one PR\'s branch that stops on another\'s is the Stop\'s PR', [
        said('10:00', A, 'switch to PR 03'), stopped('10:05', DEMO_C)],
        [cycle('PR 03', '10:00', '10:05', 5 * 60000, 'switch to PR 03')]],
      ['a cycle in none of the feature\'s steps is not listed', [
        said('09:00', 'main', 'what next?'), stopped('09:01', 'main'), said('09:10', 'other/01-z', 'fix z'), stopped('09:20', 'other/01-z'),
        said('10:00', A, 'build PR 01'), stopped('10:05', A)],
        [cycle('PR 01', '10:00', '10:05', 5 * 60000, 'build PR 01')]],
      ['a request closed by its session\'s end ends at its last activity', [
        said('10:00', A, 'build PR 01'), ranBash('10:10', A, 'node --test'), sessionEnd('11:10', A)],
        [cycle('PR 01', '10:00', '10:10', 10 * 60000, 'build PR 01')]],
      ['a request with no Stop after it is not listed', [
        said('10:00', A, 'build PR 01'), stopped('10:05', A), said('10:10', A, 'and then?')],
        [cycle('PR 01', '10:00', '10:05', 5 * 60000, 'build PR 01')]],
      ['a cycle in another session during a spec run is not the spec\'s', [
        invoked('09:00', 'feature-spec', 'a'), filesNamed('09:01', ['spec-demo.md'], 'a'), stopped('09:05', 'main', 'a'),
        said('09:10', 'main', 'unrelated', 'o'), stopped('09:12', 'main', 'o'),
        said('09:20', 'main', 'CSV only', 'a'), stopped('09:30', 'main', 'a')],
        [cycle('spec', '09:00', '09:05', 5 * 60000, '/feature-spec demo'), cycle('spec', '09:20', '09:30', 10 * 60000, 'CSV only')]],
    ];
    for (const [what, events, cycles] of rows)
      await t.test(what, t => assert.deepEqual(reportFor(t, events, 'demo').cycles, cycles));
  });

  const CALLS_FILE = 'judge-calls', KINDS_FILE = 'judge-kinds.json';
  function writeJudge(dir, answer) {
    const file = path.join(dir, 'judge');
    fs.writeFileSync(file, `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path');
const here = ${JSON.stringify(dir)}, input = fs.readFileSync(0, 'utf8');
fs.appendFileSync(path.join(here, '${CALLS_FILE}'), input.trim() + '\\n');
${answer}
`);
    fs.chmodSync(file, 0o755);
    return file;
  }
  const ANSWER_BY_KINDS = `const { prompts, messages } = JSON.parse(input), { kinds, omit } = JSON.parse(fs.readFileSync(path.join(here, '${KINDS_FILE}'), 'utf8'));
process.stdout.write(JSON.stringify({ verdicts: (prompts ?? messages).filter(p => !omit.includes(p.text)).map(p => ({ id: p.id, kind: kinds[p.text] ?? (prompts ? 'none' : 'other') })) }));`;
  const failWith = stderr => `process.stderr.write(${JSON.stringify(stderr)}); process.exit(1);`;
  function workingJudge(dir, kinds = {}, { omit = [] } = {}) {
    fs.writeFileSync(path.join(dir, KINDS_FILE), JSON.stringify({ kinds, omit }));
    return writeJudge(dir, ANSWER_BY_KINDS);
  }
  const failingJudge = (dir, stderr = 'judge broke\nand more\n') => writeJudge(dir, failWith(stderr));
  const rawJudge = (dir, stdout) => writeJudge(dir, `process.stdout.write(${JSON.stringify(stdout)});`);
  function judgeFailingOnCall(dir, call, kinds) {
    workingJudge(dir, kinds);
    return writeJudge(dir, `if (fs.readFileSync(path.join(here, '${CALLS_FILE}'), 'utf8').trim().split('\\n').length === ${call}) { ${failWith('judge broke\n')} }
${ANSWER_BY_KINDS}`);
  }
  const changedBytes = judge => { fs.appendFileSync(judge, '// a changed judge\n'); return judge; };
  const judgeCalls = (dir, input = 'prompts') => {
    try { return fs.readFileSync(path.join(dir, CALLS_FILE), 'utf8').trim().split('\n').map(line => JSON.parse(line)[input]).filter(Boolean); } catch { return []; }
  };
  const forgetCalls = dir => fs.rmSync(path.join(dir, CALLS_FILE), { force: true });
  const judgedTexts = dir => judgeCalls(dir).flat().map(p => [p.step, p.text]);
  const judgedReport = (root, events, judge, feature = 'demo') => reportIn(root, events, feature, { more: { FLOW_REPORT_JUDGE: judge } });
  const stepsOf = data => [
    ...(data.featureSteps ?? []).map(s => [s.step, s]),
    ...data.prs.flatMap(pr => [...pr.phases.map(p => [p.phase, p]),
      ...(pr.steps ?? []).flatMap(s => [[s.step, s], ...(s.rounds ?? []).map((r, i) => [`${s.step} round ${i + 1}`, r])])])];
  const listed = data => stepsOf(data).flatMap(([name, s]) => (s.interventions ?? []).map(i => [name, i.kind, i.text]));
  const unjudged = data => stepsOf(data).filter(([, s]) => s.unjudged !== undefined).map(([name, s]) => [name, s.unjudged]);
  const cacheIn = root => path.join(root, 'verdicts.jsonl');
  const CLI = 'test it through the CLI, not the function';

  test('a step lists each intervention with what the user said', t => {
    const root = scratch(t), judge = workingJudge(root, { [CLI]: 'correction' });
    const { data } = judgedReport(root, [...DEMO_BUILD, stopped('10:14', DEMO), said('10:15', DEMO, CLI)], judge);
    const design = data.prs[0].phases.find(p => p.phase === 'DESIGN');
    assert.deepEqual(design.interventions, [{ kind: 'correction', text: CLI, t: at('10:15') }]);
    assert.match(openPage(data).text, new RegExp(`DESIGN \\d+m 1 commit [^']*? 1 intervention 1 correction: '${CLI}' RED `));
  });

  test('each step shows its intervention count', t => {
    const [NAME, LAST] = ['keep the old name', 'the timezone column goes last'];
    const root = scratch(t), judge = workingJudge(root, { [CLI]: 'correction', [NAME]: 'correction', [LAST]: 'correction' });
    const { data } = judgedReport(root, [...DEMO_BUILD, said('10:15', DEMO, CLI), said('10:41', DEMO, NAME), said('10:43', DEMO, LAST)], judge);
    assert.deepEqual(listed(data), [['DESIGN', 'correction', CLI], ['TIDY', 'correction', NAME], ['TIDY', 'correction', LAST]]);
    const { text } = openPage(data);
    assert.match(text, new RegExp(`TIDY \\d+m [^']*? 2 interventions 2 corrections: '${NAME}'; '${LAST}' REVIEW `));
    assert.match(text, /DESIGN \d+m [^']*? 1 intervention 1 correction: /);
    assert.deepEqual([...text.matchAll(/(\d+) interventions?\b/g)].map(([, n]) => n), ['1', '2'], 'the other steps show no count, not 0');
  });

  test('an answer to a gate question as asked is not an intervention', t => {
    const root = scratch(t), judge = workingJudge(root);
    const { data } = judgedReport(root, [...DEMO_BUILD, stopped('10:14', DEMO), said('10:15', DEMO, 'approved'),
      said('11:20', DEMO, 'publish'), published('11:22', DEMO), stopped('11:23', DEMO)], judge);
    assert.deepEqual(judgedTexts(root), [['slice-tdd · DESIGN', 'approved'], ['slice-loop · publish', 'publish']]);
    assert.deepEqual(listed(data), []);
    const { html, text } = openPage(data);
    assert.doesNotMatch(html.match(/<section class="pr">.*?<\/section>/s)[0], /approved/, 'no step of the PR shows it');
    assert.doesNotMatch(text, /\d+ interventions?\b/);
  });

  test("a message that isn't the user's is never judged", async t => {
    const rows = [
      ['a task notification', said('10:35', DEMO, NOTIFIED), false],
      ['a peer message', said('10:35', DEMO, '<agent-message from="fork">done</agent-message>'), false],
      ['a peer message under its lead-in line', said('10:35', DEMO, 'Another Claude session sent a message:\n<agent-message from="fork">done</agent-message>'), false],
      ['a harness tag after leading whitespace', said('10:35', DEMO, '  \n<system-reminder>x</system-reminder>'), false],
      ['a slash command', said('10:35', DEMO, '/slice-tdd carry on'), false],
      ['a namespaced slash command alone', said('10:35', DEMO, '/agent-tools:slice-loop'), false],
      ["a subagent's prompt", { ...said('10:35', DEMO, 'fix the test'), agent_id: 'a1' }, false],
      ['a blank prompt', said('10:35', DEMO, ' \n '), false],
      ['a path the user typed', said('10:35', DEMO, '/tmp/x is wrong'), true],
      ['an HTML tag the user typed', said('10:35', DEMO, '<details> should stay closed'), true],
    ];
    for (const [what, event, judged] of rows)
      await t.test(what, t => {
        const root = scratch(t), judge = workingJudge(root, { [event.prompt]: 'correction' });
        const { data } = judgedReport(root, [...DEMO_BUILD, event], judge);
        assert.deepEqual(judgedTexts(root), judged ? [['slice-tdd · GREEN', event.prompt]] : []);
        assert.deepEqual(listed(data), judged ? [['GREEN', 'correction', event.prompt]] : []);
      });
  });

  test('a log with no prompt text asks the judge nothing and writes no verdicts', async t => {
    for (const [feature, fixture] of [['flow-view-pr-link', FIXTURE], ['flow-observability', SPEC_PLAN_FIXTURE]])
      await t.test(feature, t => {
        const root = scratch(t), judge = workingJudge(root);
        judgedReport(root, fs.readFileSync(fixture, 'utf8').trim().split('\n').map(line => JSON.parse(line)), judge, feature);
        assert.deepEqual(judgeCalls(root), []);
        assert.ok(!fs.existsSync(cacheIn(root)), 'no verdicts file beside the log');
      });
  });

  test("the judge sees each prompt's step and the user's previous prompt in that session", t => {
    const root = scratch(t), judge = workingJudge(root);
    judgedReport(root, [...DEMO_BUILD, said('10:15', DEMO, 'first'), said('10:16', DEMO, 'from another session', 'o'),
      said('10:35', DEMO, '/slice-tdd go'), said('10:36', DEMO, 'second')], judge);
    const asked = judgeCalls(root).flat();
    assert.deepEqual(asked.map(({ id, ...shown }) => shown), [
      { step: 'slice-tdd · DESIGN', text: 'first', previous: '' },
      { step: 'slice-tdd · DESIGN', text: 'from another session', previous: '' },
      { step: 'slice-tdd · GREEN', text: 'second', previous: 'first' }]);
    assert.equal(new Set(asked.map(p => p.id)).size, 3, 'each prompt has its own id');
  });

  test('a prompt is placed in the smallest step containing it', async t => {
    const S = 'one';
    const rows = [
      ['a phase, not build, holds a prompt made in it; another session\'s at that time is in no PR step', [
        ...DEMO_BUILD, said('10:15', DEMO, 'in design'), said('10:15', 'main', 'elsewhere', 'other')],
        [['slice-tdd · DESIGN', 'in design']], [['DESIGN', 'correction', 'in design']]],
      ["a prompt at a phase's last commit is the next phase's", [...DEMO_BUILD, said('10:20', DEMO, 'at the edge')],
        [['slice-tdd · RED', 'at the edge']], [['RED', 'correction', 'at the edge']]],
      ['a prompt between build and the squash is the boundary\'s', [...DEMO_BUILD, said('11:03', DEMO, 'squash it')],
        [['slice-loop · boundary', 'squash it']], [['boundary', 'correction', 'squash it']]],
      ['a prompt in a review-fix round is review fixes\', not publish\'s', [
        ...DEMO_BUILD, said('11:20', DEMO, FIX_IT), stopped('11:25', DEMO),
        said('11:30', DEMO, 'redo the fix'), plainCommit('11:35', DEMO, 'X works, fixed.'), stopped('11:40', DEMO),
        prompted('12:30', DEMO), published('12:32', DEMO), stopped('12:33', DEMO)],
        [['slice-loop · review fixes', 'redo the fix']], [['review fixes round 1', 'correction', 'redo the fix']]],
      ['a correction in an after-publish round is after publish\'s, and the send-back is never judged', [
        ...DEMO_PUBLISHED, said('13:00', DEMO, SEND_BACK), stopped('13:05', DEMO),
        said('13:10', DEMO, 'no, keep the retry count'), plainCommit('13:20', DEMO, 'fix'), pushed('14:00', DEMO), stopped('14:01', DEMO)],
        [['slice-loop · after publish', 'no, keep the retry count']], [['after publish round 1', 'correction', 'no, keep the retry count']]],
      ['corrections in a review round sit under that round, and the send-back is never judged', SENT_BACK_AT_REVIEW,
        [['slice-loop · review fixes', KEEP_HEADER], ['slice-loop · review fixes', BOLD_HEADER]],
        [['review fixes round 1', 'correction', KEEP_HEADER], ['review fixes round 1', 'correction', BOLD_HEADER]]],
      ['spec and plan prompts are placed by run; one between the runs is in neither', [
        invoked(onDay13('09:00'), 'feature-spec', S), filesNamed(onDay13('09:05'), ['spec-demo.md'], S), stopped(onDay13('09:20'), 'main', S),
        said(onDay13('09:50'), 'main', 'spec wording', S), stopped(onDay13('10:00'), 'main', S),
        said(onDay13('10:20'), 'main', 'between runs', S),
        invoked(onDay13('10:30'), 'slice-plan', S), filesNamed(onDay13('10:35'), ['slices-demo.md'], S), said(onDay13('10:40'), 'main', 'plan wording', S),
        stopped(onDay13('10:50'), 'main', S), invoked(onDay13('11:00'), 'slice-loop', S), stopped(onDay13('11:05'), 'main', S)],
        [['feature-spec', 'spec wording'], ['slice-plan', 'plan wording']], [['spec', 'correction', 'spec wording'], ['plan', 'correction', 'plan wording']]],
    ];
    for (const [what, events, asked, shown] of rows)
      await t.test(what, t => {
        const root = scratch(t), judge = workingJudge(root, Object.fromEntries(asked.map(([, text]) => [text, 'correction'])));
        const { data } = judgedReport(root, events, judge);
        assert.deepEqual(judgedTexts(root), asked);
        assert.deepEqual(listed(data), shown);
      });
  });

  test('a rerun reuses earlier verdicts instead of judging again', t => {
    const root = scratch(t), judge = workingJudge(root, { [CLI]: 'correction' });
    const events = [...DEMO_BUILD, said('10:15', DEMO, CLI), said('10:35', DEMO, 'carry on')];
    const first = judgedReport(root, events, judge);
    assert.equal(judgeCalls(root).length, 1);
    forgetCalls(root);
    const second = judgedReport(root, events, judge);
    assert.deepEqual(judgeCalls(root), [], 'the second run asks the judge nothing');
    assert.deepEqual({ ...second.data, generated: '' }, { ...first.data, generated: '' });
    assert.deepEqual(listed(second.data), [['DESIGN', 'correction', CLI]]);
  });

  test('a changed judge, or a prompt shown it differently, is judged again', async t => {
    const once = [...DEMO_BUILD, said('10:14', DEMO, 'before'), said('10:15', DEMO, CLI)];
    const sameJudge = root => workingJudge(root, { [CLI]: 'correction' });
    const rows = [
      ['a changed judge', once, root => changedBytes(workingJudge(root, { [CLI]: 'rework' })), [['slice-tdd · DESIGN', 'before'], ['slice-tdd · DESIGN', CLI]], [['DESIGN', 'rework', CLI]]],
      ['the same words in another step', [...DEMO_BUILD, said('10:14', DEMO, 'before'), said('10:35', DEMO, CLI)], sameJudge,
        [['slice-tdd · GREEN', CLI]], [['GREEN', 'correction', CLI]]],
      ['the same words after another previous prompt', [...DEMO_BUILD, said('10:14', DEMO, 'other before'), said('10:15', DEMO, CLI)], sameJudge,
        [['slice-tdd · DESIGN', 'other before'], ['slice-tdd · DESIGN', CLI]], [['DESIGN', 'correction', CLI]]],
    ];
    for (const [what, again, secondJudge, asked, shown] of rows)
      await t.test(what, t => {
        const root = scratch(t);
        judgedReport(root, once, sameJudge(root));
        forgetCalls(root);
        const { data } = judgedReport(root, again, secondJudge(root));
        assert.deepEqual(judgedTexts(root), asked);
        assert.deepEqual(listed(data), shown);
      });
  });

  const FAILED_JUDGE_EVENTS = [...DEMO_BUILD.map(e => e.event === 'Stop' ? { ...e, last_message: GATE_MSG } : e), stopped('10:14', DEMO), said('10:15', DEMO, CLI)];

  test('a failed judge leaves prompts and cycles unjudged, caches nothing, and a rerun judges them', async t => {
    const rows = [
      ['the judge exits non-zero', root => failingJudge(root), /judge broke/],
      ['the judge answers an unknown kind', root => workingJudge(root, { [CLI]: 'nonsense', [GATE_MSG]: 'correction' }), undefined],
      ['the judge leaves a prompt and a message out of its answer', root => workingJudge(root, {}, { omit: [CLI, GATE_MSG] }), undefined],
      ['the judge exits non-zero saying nothing', root => failingJudge(root, ''), /exit 1/],
      ['the judge answers no JSON', root => rawJudge(root, 'Sure! Here are the verdicts.'), /no verdicts/],
      ['the judge cannot be run', root => { const judge = workingJudge(root); fs.chmodSync(judge, 0o644); return judge; }, /EACCES/],
      ['there is no judge at that path', root => path.join(root, 'nowhere'), /no judge at .*nowhere/],
    ];
    const failedCycle = cycle('PR 01', '10:15', '11:07', 52 * 60000, CLI, 'unjudged');
    for (const [what, badJudge, problem] of rows)
      await t.test(what, t => {
        const root = scratch(t);
        const { data, stderr } = judgedReport(root, FAILED_JUDGE_EVENTS, badJudge(root));
        assert.deepEqual([listed(data), unjudged(data)], [[], [['DESIGN', 1]]]);
        assert.deepEqual(data.cycles, [failedCycle], 'an unjudged cycle carries only the fields the page reads');
        assert.ok(!fs.existsSync(cacheIn(root)) || fs.readFileSync(cacheIn(root), 'utf8') === '', 'nothing cached');
        const { text } = openPage(data);
        assert.match(text, /DESIGN \d+m [^']*? 1 unjudged RED /);
        assert.match(text, /PR 01 → unjudged 52m /);
        if (problem) {
          assert.match(data.judgeProblem, problem);
          assert.match(stderr, new RegExp(`^flow-report: some prompts or cycles went unjudged: .*${problem.source}.*\n$`), 'a one-line warning');
          assert.doesNotMatch(data.judgeProblem, /and more/, "the judge's first stderr line only");
          assert.match(text, new RegExp(`Some prompts or cycles went unjudged: .*${problem.source}`));
        } else assert.deepEqual([data.judgeProblem, stderr], [undefined, ''], 'an answer missing a verdict is no judge problem');
        forgetCalls(root);
        const rerun = judgedReport(root, FAILED_JUDGE_EVENTS, labellingJudge(root, { [CLI]: 'correction' }));
        assert.deepEqual([listed(rerun.data), unjudged(rerun.data), rerun.data.judgeProblem], [[['DESIGN', 'correction', CLI]], [], undefined]);
        assert.deepEqual(rerun.data.cycles, [labelled('gate', failedCycle)]);
      });
  });

  test('a judge that fails on both a prompt and a cycle names the problem once', async t => {
    const rows = [
      ['the judge exits non-zero', root => failingJudge(root), () => 'judge failed: judge broke'],
      ['there is no judge at that path', root => path.join(root, 'nowhere'), root => `no judge at ${path.join(root, 'nowhere')}`],
    ];
    for (const [what, badJudge, problem] of rows)
      await t.test(what, t => {
        const root = scratch(t);
        assert.equal(judgedReport(root, FAILED_JUDGE_EVENTS, badJudge(root)).data.judgeProblem, problem(root));
      });
  });

  test('the judge is asked at most 25 prompts at a time, and nothing more once a batch fails', async t => {
    const many = Array.from({ length: 26 }, (_, i) => said(`2026-12-14T10:31:${String(i).padStart(2, '0')}.000Z`, DEMO, `prompt ${i}`));
    await t.test('a working judge is asked 25, then 1', t => {
      const root = scratch(t);
      const { data } = judgedReport(root, [...DEMO_BUILD, ...many], workingJudge(root, { 'prompt 25': 'retry' }));
      assert.deepEqual(judgeCalls(root).map(batch => batch.length), [25, 1]);
      assert.deepEqual(listed(data), [['GREEN', 'retry', 'prompt 25']]);
    });
    await t.test("a batch that fails keeps the verdicts of the batches before it", t => {
      const root = scratch(t), judge = judgeFailingOnCall(root, 2, { 'prompt 0': 'retry' });
      const first = judgedReport(root, [...DEMO_BUILD, ...many], judge);
      assert.deepEqual([listed(first.data), unjudged(first.data)], [[['GREEN', 'retry', 'prompt 0']], [['GREEN', 1]]]);
      forgetCalls(root);
      const rerun = judgedReport(root, [...DEMO_BUILD, ...many], judge);
      assert.deepEqual(judgedTexts(root), [['slice-tdd · GREEN', 'prompt 25']], 'only the prompt the failed batch held is asked again');
      assert.deepEqual(unjudged(rerun.data), []);
    });
    await t.test('a failing judge is asked once', t => {
      const root = scratch(t);
      const { data } = judgedReport(root, [...DEMO_BUILD, ...many], failingJudge(root));
      assert.deepEqual(judgeCalls(root).map(batch => batch.length), [25]);
      assert.deepEqual(unjudged(data), [['GREEN', 26]]);
    });
  });

  test('a damaged line in the verdicts file is passed over, and its prompt judged again', t => {
    const root = scratch(t), judge = workingJudge(root, { [CLI]: 'correction' }), events = [...DEMO_BUILD, said('10:15', DEMO, CLI)];
    judgedReport(root, events, judge);
    const [line] = fs.readFileSync(cacheIn(root), 'utf8').trim().split('\n');
    fs.writeFileSync(cacheIn(root), `{"key": "cut off mid-wr\n${line.replace('"correction"', '"bogus"')}\n`);
    forgetCalls(root);
    const { data } = judgedReport(root, events, judge);
    assert.deepEqual(judgedTexts(root), [['slice-tdd · DESIGN', CLI]]);
    assert.deepEqual(listed(data), [['DESIGN', 'correction', CLI]]);
  });

  test('with no judge named, the report asks the flow-judge beside it', t => {
    const root = scratch(t), tool = path.join(root, 'tool');
    fs.mkdirSync(tool);
    for (const file of ['flow-report', 'flow-report.html']) fs.copyFileSync(path.join(TOOL, file), path.join(tool, file));
    fs.chmodSync(path.join(tool, 'flow-report'), 0o755);
    fs.renameSync(workingJudge(root, { [CLI]: 'correction' }), path.join(tool, 'flow-judge'));
    const { data } = reportIn(root, [...DEMO_BUILD, said('10:15', DEMO, CLI)], 'demo', { tool: path.join(tool, 'flow-report'), more: { FLOW_REPORT_JUDGE: '' } });
    assert.deepEqual(judgedTexts(root), [['slice-tdd · DESIGN', CLI]]);
    assert.deepEqual(listed(data), [['DESIGN', 'correction', CLI]]);
  });

  test("a verdict file it cannot write shows a problem, and the page still lists this run's verdicts", t => {
    const root = scratch(t);
    fs.mkdirSync(cacheIn(root));
    const { data, stderr } = judgedReport(root, [...DEMO_BUILD, said('10:15', DEMO, CLI)], workingJudge(root, { [CLI]: 'correction' }));
    assert.deepEqual(listed(data), [['DESIGN', 'correction', CLI]]);
    assert.match(data.judgeProblem, /verdicts\.jsonl/);
    assert.match(stderr, /^flow-report: .*verdicts\.jsonl.*\n$/);
  });

  test('a judge that fails after verdicts it cannot save shows both problems', t => {
    const root = scratch(t), many = Array.from({ length: 26 }, (_, i) => said(`2026-12-14T10:31:${String(i).padStart(2, '0')}.000Z`, DEMO, `prompt ${i}`));
    fs.mkdirSync(cacheIn(root));
    const { data, stderr } = judgedReport(root, [...DEMO_BUILD, ...many], judgeFailingOnCall(root, 2, { 'prompt 0': 'retry' }));
    assert.deepEqual(listed(data), [['GREEN', 'retry', 'prompt 0']]);
    assert.match(data.judgeProblem, /judge broke.*verdicts\.jsonl/);
    assert.match(stderr, /^flow-report: .*judge broke.*verdicts\.jsonl.*\n$/);
  });

  test('a cycle is labelled by what its last message delivered, whatever the phase', async t => {
    const rows = [
      ['slice review: a slice presented with no squash in the log', [
        said('10:02', DEMO_C, 'build PR 03'), skillCalled('10:03', DEMO_C),
        committed('10:10', DEMO_C, 'acceptance tests for c'), committed('10:20', DEMO_C, 'design for c'), committed('10:45', DEMO_C, 'hand back c'),
        stoppedSaying('10:49', DEMO_C, SLICE_MSG)],
        [labelled('slice review', cycle('PR 03', '10:02', '10:49', 47 * 60000, 'build PR 03'))], /PR 03 → slice review 47m /],
      ['gate: the design question after the design commit', [
        committed('09:50', DEMO_C, 'acceptance tests for c'), committed('10:00', DEMO_C, 'design for c'),
        said('10:10', DEMO_C, 'go on'), stoppedSaying('10:20', DEMO_C, GATE_MSG)],
        [labelled('gate', cycle('PR 03', '10:10', '10:20', 10 * 60000, 'go on'))], /PR 03 → gate 10m /],
      ['question: a side question after the plan file is named', [
        invoked('08:00', 'slice-plan'), filesNamed('08:05', ['slices-demo.md'], 's'), stoppedSaying('08:12', 'main', QUESTION_MSG)],
        [labelled('question', cycle('plan', '08:00', '08:12', 12 * 60000, '/slice-plan demo'))], /plan → question 12m /],
      ['plan to agree: the plan presented before its file is named', [
        invoked('08:00', 'slice-plan'), stoppedSaying('08:12', 'main', PLAN_MSG),
        said('08:30', 'main', 'agreed'), filesNamed('08:31', ['slices-demo.md'], 's'), stoppedSaying('08:35', 'main', DONE_MSG)],
        [labelled('plan to agree', cycle('plan', '08:00', '08:12', 12 * 60000, '/slice-plan demo')),
          labelled('other', cycle('plan', '08:30', '08:35', 5 * 60000, 'agreed'))], /plan → plan to agree 12m .*plan → other 5m /],
      ['other: a status report after publish', [
        said('10:00', DEMO, 'build PR 01'), skillCalled('10:01', DEMO),
        ...builtThroughSquash(DEMO, [['10:10', 'acceptance tests for x'], ['10:20', 'design for x'], ['11:00', 'hand back x'], ['11:06']]), stoppedSaying('11:07', DEMO, SLICE_MSG),
        said('11:20', DEMO, 'publish'), published('11:22', DEMO), stoppedSaying('11:23', DEMO, DONE_MSG)],
        [labelled('slice review', cycle('PR 01', '10:00', '11:07', 67 * 60000, 'build PR 01')),
          labelled('other', cycle('PR 01', '11:20', '11:23', 3 * 60000, 'publish'))], /PR 01 → slice review 1h07m .*PR 01 → other 3m /],
    ];
    for (const [what, events, cycles, shown] of rows)
      await t.test(what, t => {
        const root = scratch(t);
        const { data } = judgedReport(root, events, labellingJudge(root));
        assert.deepEqual(data.cycles, cycles);
        assert.match(openPage(data).text, shown);
      });
  });

  test("the judge sees only the cycle-ending Stop's last message", t => {
    const root = scratch(t), LONG_MESSAGE = `Which column goes last? ${'x'.repeat(976)}`, judge = labellingJudge(root, { [LONG_MESSAGE]: 'question' });
    const events = [said('10:00', DEMO, 'run it in the background'), stoppedSaying('10:05', DEMO, 'Running it in the background.'),
      said('10:20', DEMO, NOTIFIED), stoppedSaying('10:30', DEMO, LONG_MESSAGE)];
    const first = judgedReport(root, events, judge);
    assert.deepEqual(judgeCalls(root, 'messages').flat().map(({ id, ...shown }) => shown), [{ text: LONG_MESSAGE }]);
    assert.deepEqual(first.data.cycles, [labelled('question', cycle('PR 01', '10:00', '10:30', 30 * 60000, 'run it in the background'))]);
    forgetCalls(root);
    const rerun = judgedReport(root, events, judge);
    assert.deepEqual(judgeCalls(root, 'messages'), [], 'a rerun asks the judge no cycle again');
    assert.deepEqual(rerun.data.cycles, first.data.cycles);
  });

  test('a Stop with no last message gives a cycle with no label, and the judge is not asked', async t => {
    for (const [what, stop] of [['a Stop logged before the hook recorded it', stopped('10:05', DEMO)], ['an empty last message', stoppedSaying('10:05', DEMO, '')]])
      await t.test(what, t => {
        const root = scratch(t);
        const { data } = judgedReport(root, [said('10:00', DEMO, 'build PR 01'), stop], labellingJudge(root));
        assert.deepEqual(judgeCalls(root, 'messages'), []);
        assert.deepEqual(data.cycles, [cycle('PR 01', '10:00', '10:05', 5 * 60000, 'build PR 01')]);
        assert.match(openPage(data).text, /PR 01 → no message logged 5m /);
      });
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
      ['two features named', ['a', 'b'], bare, /usage/i],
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
        const r = runReport(args, { cwd, ceiling: root });
        assert.equal(r.status, 1);
        assert.match(r.stderr, says);
      });
    assert.deepEqual(fs.readdirSync(root).sort(), ['nolog', 'outside'], 'no page was written anywhere');
    assert.deepEqual(fs.readdirSync(outside), []);
    assert.ok(!fs.existsSync(path.join(bare, '.git/flow-log')), 'nothing written into the repo');
  });

  const MIN = 60000;
  const SUBJECT = { ACCEPT: 'acceptance tests for x', DESIGN: 'design for x', 'MAKE ROOM': 'make room for x', RED: 'red for x',
    GREEN: 'green complete for x', TIDY: 'tidy for x', REVIEW: 'review done for x', 'HAND BACK': 'hand back x' };
  const slashed = (when, skill, slug, session) => said(when, 'main', `/${skill} ${slug}`, session);

  const MINUTES_BETWEEN_TURNS = 1, HOLD_TURN_MINUTES = 1;
  function featureEvents(slug, { start = '2026-12-14T09:00:00.000Z', spec, plan = 10, prs = [] } = {}) {
    let now = Date.parse(start), made = 0;
    const iso = () => new Date(now).toISOString(), wait = m => { now += m * MIN; return iso(); }, nextTurn = () => wait(MINUTES_BETWEEN_TURNS);
    const talk = slug, loop = `${slug}-loop`, events = [], planOnlyNamedBySpec = plan === 'named by the spec';
    if (spec !== undefined) events.push(slashed(iso(), 'feature-spec', slug, talk),
      filesNamed(iso(), [`spec-${slug}.md`, ...planOnlyNamedBySpec ? [`slices-${slug}.md`] : []], talk), stopped(wait(spec), 'main', talk));
    if (!planOnlyNamedBySpec) {
      nextTurn();
      events.push(slashed(iso(), 'slice-plan', slug, talk), filesNamed(iso(), [`slices-${slug}.md`], talk), stopped(wait(plan), 'main', talk));
    }
    prs.forEach(({ asked, delivered, navigator, phases, prompts = {}, squash, reviews = [], publish = 'none', afterPublish = [] }, i) => {
      const nn = String(i + 1).padStart(2, '0'), branch = `${slug}/${nn}-p${nn}`, sha = () => `${branch}#${made++}`;
      const commitsAt = (count, subject) => Array.from({ length: count }, () => ({ ...plainCommit(iso(), branch, subject), commits: [{ sha: sha(), subject }] }));
      const endTurn = () => stopped(iso(), branch), prEvents = [];
      nextTurn();
      prEvents.push(asked ? said(iso(), branch, `build PR ${nn}`) : prompted(iso(), branch));
      if (navigator) prEvents.push(skillCalled(iso(), branch, 'navigator'));
      for (const { phase, minutes, commits = 1 } of phases) {
        (prompts[phase] ?? []).forEach((text, k) => prEvents.push(said(new Date(now + (k + 1) * 1000).toISOString(), branch, text)));
        wait(minutes);
        prEvents.push(...commitsAt(commits, `slice-tdd: ${SUBJECT[phase]}`));
      }
      if (squash !== 'not yet') {
        wait(squash);
        prEvents.push({ ...squashed(iso(), branch, 'main'), commits: [{ sha: sha(), subject: 'X works.', reset: 'main' }] });
      }
      prEvents.push(delivered ? stoppedSaying(iso(), branch, delivered) : endTurn());
      reviews.forEach(({ minutes, commits = 1 }, k) => {
        nextTurn();
        prEvents.push(said(iso(), branch, `fix ${nn}.${k}`));
        wait(minutes);
        prEvents.push(...commitsAt(commits, 'X works, fixed.'), endTurn());
      });
      if (publish === 'held') {
        nextTurn();
        prEvents.push(prompted(iso(), branch));
        wait(HOLD_TURN_MINUTES);
        prEvents.push(endTurn());
      } else if (publish !== 'none') {
        nextTurn();
        prEvents.push(prompted(iso(), branch));
        wait(publish);
        prEvents.push(published(iso(), branch), endTurn());
      }
      afterPublish.forEach(({ minutes, commits = 1, running = false }, k) => {
        nextTurn();
        prEvents.push(said(iso(), branch, `send back ${nn}.${k}`));
        wait(minutes);
        prEvents.push(...commitsAt(commits, 'X works, again.'), published(iso(), branch, ['git push']));
        if (!running) prEvents.push(endTurn());
      });
      events.push(...prEvents.map(e => ({ ...e, session: loop })));
    });
    return events;
  }

  const DONE = { phases: [{ phase: 'ACCEPT', minutes: 10 }, { phase: 'DESIGN', minutes: 10 }, { phase: 'RED', minutes: 5 }, { phase: 'GREEN', minutes: 10 }, { phase: 'HAND BACK', minutes: 5 }], squash: 5, publish: 3 };
  function across(t, events, { judge, root = scratch(t) } = {}) {
    const { log, out, data } = reportIn(root, events, undefined, { more: judge ? { FLOW_REPORT_JUDGE: judge } : {} });
    return { root, log, out, data, page: openPage(data) };
  }
  const rowOf = (data, key, name) => data[key].find(row => row.name === name);
  const ownPage = (t, events, feature = 'feat') => {
    const data = reportFor(t, events, feature);
    return { data, text: openPage(data).text };
  };
  const figure = (median, max = median) => ({ median, max });

  describe('across features', () => {
    const midGreen = { squash: 'not yet', phases: [{ phase: 'ACCEPT', minutes: 200 }, { phase: 'DESIGN', minutes: 5 }, { phase: 'RED', minutes: 5 }, { phase: 'GREEN', minutes: 100, commits: 2 }] };
    const inProgress = t => across(t, [
      ...featureEvents('a', { spec: 10, plan: 10, prs: [DONE, DONE] }),
      ...featureEvents('b', { spec: 20, plan: 20, prs: [DONE, DONE] }),
      ...featureEvents('c', { spec: 30, plan: 30, prs: [DONE, DONE, midGreen] })]);

    test('the report across features lists every feature in the log, counts them, and links each to its own page', t => {
      const { out, data, page } = inProgress(t);
      assert.deepEqual(data.features, ['a', 'b', 'c']);
      assert.match(page.text, /\b3 features\b/);
      for (const slug of ['a', 'b', 'c']) {
        assert.match(page.html, new RegExp(`<a href="${slug}/index\\.html">${slug}</a>`));
        assert.ok(fs.existsSync(path.join(out, slug, 'index.html')), `${slug}'s own page`);
      }
    });

    test('across features, a step counts once it has ended, and a step still running is left out', t => {
      const { data } = inProgress(t);
      assert.deepEqual(rowOf(data, 'phases', 'ACCEPT').ms, figure(10 * MIN, 200 * MIN), "c's PR 03 ACCEPT has ended, so it counts");
      assert.deepEqual([rowOf(data, 'phases', 'GREEN').ms, rowOf(data, 'phases', 'GREEN').featureCount], [figure(10 * MIN), 3], "c's PR 03 GREEN is still running");
      assert.deepEqual(rowOf(data, 'steps', 'build').ms, figure(40 * MIN), "c's PR 03 build is still running");
    });

    test('a feature still in progress opens on its own, with its running PR so far', t => {
      const { root, log } = inProgress(t);
      const own = reportOn(root, log, 'c').data;
      assert.deepEqual(own.prs.map(pr => pr.nn), ['01', '02', '03']);
      assert.match(openPage(own).text, /PR 03 · .*GREEN 1h40m 2 commits/);
    });

    test('each step shows its running time across features, as a median and a max over the features that went through it', t => {
      const pr = (accept, squash) => ({ phases: [{ phase: 'ACCEPT', minutes: accept }, { phase: 'HAND BACK', minutes: 5 }], squash });
      const { data, page } = across(t, [
        ...featureEvents('a', { spec: 30, plan: 12, prs: [pr(10, 4)] }),
        ...featureEvents('b', { spec: 20, plan: 18, prs: [pr(22, 6)] }),
        ...featureEvents('c', { spec: 40, plan: 25, prs: [pr(51, 9)] })]);
      const accept = rowOf(data, 'phases', 'ACCEPT');
      assert.deepEqual([accept.featureCount, accept.ms], [3, figure(22 * MIN, 51 * MIN)]);
      assert.match(page.text, /ACCEPT: median 22m, max 51m \(3 features\)/);
      assert.match(page.text, /each step's running time, the time the agent was working in it, over the features that went through it/);
      const FIGURES = [['featureSteps', 'spec', 30, 40], ['featureSteps', 'plan', 18, 25], ['steps', 'build', 27, 56], ['steps', 'boundary', 6, 9]];
      for (const [key, name, median, max] of FIGURES) {
        assert.deepEqual([rowOf(data, key, name).featureCount, rowOf(data, key, name).ms], [3, figure(median * MIN, max * MIN)], name);
        assert.match(page.text, new RegExp(`${name}: median ${median}m, max ${max}m \\(3 features\\)`));
      }
    });

    test('each step shows its intervention count across features and how many features had any', t => {
      const root = scratch(t);
      const five = ['d1', 'd2', 'd3', 'd4', 'd5'], four = ['e1', 'e2', 'e3', 'e4'];
      const judge = workingJudge(root, Object.fromEntries([...five, ...four].map(text => [text, 'correction'])));
      const withPrompts = prompts => ({ ...DONE, prompts: { DESIGN: prompts } });
      const { data, page } = across(t, [
        ...featureEvents('a', { prs: [withPrompts(five)] }), ...featureEvents('b', { prs: [withPrompts(four)] }), ...featureEvents('c', { prs: [DONE] })],
      { root, judge });
      assert.deepEqual(rowOf(data, 'phases', 'DESIGN').interventions, { count: 9, features: 2 });
      assert.match(page.text, /DESIGN: [^:]*9 interventions in 2 of 3 features/);
      assert.equal(rowOf(data, 'phases', 'RED').interventions, undefined, 'a step with none shows no count, not 0');
    });

    test('each slice-tdd phase shows its commit count across features as a median and a max', t => {
      const makeRoom = commits => ({ ...DONE, phases: [{ phase: 'ACCEPT', minutes: 10 }, { phase: 'MAKE ROOM', minutes: 6, commits }, { phase: 'HAND BACK', minutes: 5 }] });
      const { data, page } = across(t, [
        ...featureEvents('a', { prs: [makeRoom(2)] }), ...featureEvents('b', { prs: [makeRoom(4)] }), ...featureEvents('c', { prs: [makeRoom(11)] })]);
      assert.deepEqual(rowOf(data, 'phases', 'MAKE ROOM').commits, figure(4, 11));
      assert.match(page.text, /MAKE ROOM: median 6m \(3 features\) median 4 commits, max 11/);
    });

    const askedFor = (accept, delivered) => ({ asked: true, delivered, phases: [{ phase: 'ACCEPT', minutes: accept }], squash: 5 });

    test('cycle times show across features, grouped by what was delivered, in hours once they pass an hour', t => {
      const root = scratch(t), asked = accept => askedFor(accept, SLICE_MSG);
      const { data, page } = across(t, [
        ...featureEvents('a', { prs: [asked(25)] }), ...featureEvents('b', { prs: [asked(36)] }), ...featureEvents('c', { prs: [asked(125)] })],
      { root, judge: labellingJudge(root) });
      const review = rowOf(data, 'cycles', 'slice review');
      assert.deepEqual([review.featureCount, review.ms], [3, figure(41 * MIN, 130 * MIN)]);
      assert.match(page.text, /request → slice review: median 41m, max 2h10m/);
      assert.match(page.text, /each request to what it delivered: wall-clock time, not-running time included/);
    });

    test('across features, cycle rows group by the judged label', t => {
      const root = scratch(t);
      const { data, page } = across(t, [...featureEvents('a', { prs: [askedFor(25, GATE_MSG)] }), ...featureEvents('b', { prs: [askedFor(36, SLICE_MSG)] })],
        { root, judge: labellingJudge(root) });
      assert.deepEqual(['gate', 'slice review'].map(name => [rowOf(data, 'cycles', name).featureCount, rowOf(data, 'cycles', name).ms]), [[1, figure(30 * MIN)], [1, figure(41 * MIN)]]);
      assert.match(page.text, /request → gate: median 30m \(1 of 2 features\) .*request → slice review: median 41m \(1 of 2 features\)/);
    });

    test('across features, a cycle the judge left unlabelled groups as unjudged, and one with no message logged groups as that, neither with a tally', t => {
      const root = scratch(t);
      const { data, page } = across(t, [...featureEvents('a', { prs: [askedFor(25)] }), ...featureEvents('b', { prs: [askedFor(36, GATE_MSG)] })],
        { root, judge: labellingJudge(root, {}, { omit: [GATE_MSG] }) });
      const [noMessage, unjudged] = ['no message logged', 'unjudged'].map(name => rowOf(data, 'cycles', name));
      assert.deepEqual([noMessage.ms, noMessage.featureCount, noMessage.unjudged], [figure(10 * MIN, 30 * MIN), 2, undefined], "a's PR cycle, and both plan steps' cycles, logged no message");
      assert.deepEqual([unjudged.ms, unjudged.featureCount, unjudged.unjudged], [figure(41 * MIN), 1, undefined], 'the row\'s name already says unjudged');
      assert.match(page.text, /request → no message logged: median 10m, max 30m \(2 features\) .*request → unjudged: median 41m \(1 of 2 features\)/);
      assert.doesNotMatch(page.text, /request → unjudged:[^\n]*\d+ unjudged/, 'no doubled tally');
    });

    test('a step some features never went through counts only the features that did, with no zeros', t => {
      const { data, page } = across(t, [
        ...featureEvents('a', { spec: 35, prs: [DONE] }), ...featureEvents('b', { prs: [DONE] }), ...featureEvents('c', { prs: [DONE] })]);
      const spec = rowOf(data, 'featureSteps', 'spec');
      assert.deepEqual([spec.featureCount, spec.ms], [1, figure(35 * MIN)]);
      assert.match(page.text, /spec: median 35m \(1 of 3 features\)/);
    });

    test('after-publish rounds show across features, counting only the features that had any', t => {
      const sentBack = minutes => ({ ...DONE, afterPublish: [{ minutes }] });
      const { data, page } = across(t, [
        ...featureEvents('a', { prs: [sentBack(10)] }), ...featureEvents('b', { prs: [sentBack(15)] }), ...featureEvents('c', { prs: [sentBack(20)] }),
        ...featureEvents('d', { prs: [sentBack(30)] }), ...featureEvents('e', { prs: [DONE] }), ...featureEvents('f', { prs: [DONE] })]);
      const after = rowOf(data, 'steps', 'after publish');
      assert.deepEqual([after.featureCount, after.rounds, after.ms], [4, figure(1), figure(15 * MIN, 30 * MIN)]);
      assert.match(page.text, /after publish: median 1 round, 15m \(4 of 6 features\)/);
    });

    test('review-fix rounds show across features', t => {
      const fixed = reviews => ({ ...DONE, reviews });
      const { data, page } = across(t, [
        ...featureEvents('a', { prs: [fixed([{ minutes: 20 }])] }), ...featureEvents('b', { prs: [fixed([{ minutes: 15 }])] }),
        ...featureEvents('c', { prs: [fixed([{ minutes: 10 }, { minutes: 10 }, { minutes: 10 }, { minutes: 10 }])] })]);
      const fixes = rowOf(data, 'steps', 'review fixes');
      assert.deepEqual([fixes.featureCount, fixes.rounds, fixes.ms.median], [3, figure(1, 4), 20 * MIN]);
      assert.match(page.text, /review fixes: median 1 round, 20m; max 4 rounds/);
    });

    test("phases read in slice-tdd's order, whichever feature first went through each", t => {
      const { data, page } = across(t, [
        ...featureEvents('a', { prs: [{ ...DONE, phases: [{ phase: 'ACCEPT', minutes: 10 }, { phase: 'GREEN', minutes: 10 }] }] }),
        ...featureEvents('b', { prs: [{ ...DONE, phases: [{ phase: 'ACCEPT', minutes: 10 }, { phase: 'MAKE ROOM', minutes: 5 }, { phase: 'GREEN', minutes: 10 }] }] })]);
      assert.deepEqual(data.phases.map(p => p.name), ['ACCEPT', 'MAKE ROOM', 'GREEN']);
      assert.match(page.text, /build: .*ACCEPT: .*MAKE ROOM: .*GREEN: .*boundary: /);
    });

    test('spec counts once its plan has started, and plan once the first PR branch appears', t => {
      const { data } = across(t, [
        ...featureEvents('x', { spec: 10, plan: 'named by the spec' }),
        ...featureEvents('y', { spec: 20, plan: 15 }),
        ...featureEvents('z', { spec: 30, plan: 25, prs: [DONE] })]);
      assert.deepEqual(data.features, ['x', 'y', 'z']);
      assert.deepEqual(['spec', 'plan'].map(step => [rowOf(data, 'featureSteps', step).featureCount, rowOf(data, 'featureSteps', step).ms]),
        [[2, figure(20 * MIN, 30 * MIN)], [1, figure(25 * MIN)]]);
    });

    test("a held PR's review fixes are running until it is published", t => {
      const { data } = across(t, [
        ...featureEvents('a', { prs: [{ ...DONE, reviews: [{ minutes: 20 }] }] }), ...featureEvents('b', { prs: [{ ...DONE, reviews: [{ minutes: 30 }], publish: 'held' }] })]);
      const fixes = rowOf(data, 'steps', 'review fixes');
      assert.deepEqual([fixes.featureCount, fixes.ms], [1, figure(20 * MIN)]);
    });

    test('an after-publish round whose last turn has no Stop leaves the step out', t => {
      const { data } = across(t, [
        ...featureEvents('a', { prs: [{ ...DONE, afterPublish: [{ minutes: 10 }] }] }),
        ...featureEvents('b', { prs: [{ ...DONE, afterPublish: [{ minutes: 30, running: true }] }] })]);
      const after = rowOf(data, 'steps', 'after publish');
      assert.deepEqual([after.featureCount, after.ms], [1, figure(10 * MIN)]);
    });

    test('an even count of samples takes the lower middle one as its median', t => {
      const accept = minutes => ({ ...DONE, phases: [{ phase: 'ACCEPT', minutes }] });
      const { data } = across(t, [...featureEvents('a', { prs: [accept(10)] }), ...featureEvents('b', { prs: [accept(20)] })]);
      assert.deepEqual(rowOf(data, 'phases', 'ACCEPT').ms, figure(10 * MIN, 20 * MIN));
    });

    test('prompts the judge could not judge show as unjudged beside the figure', t => {
      const { data, page } = across(t, [...featureEvents('a', { prs: [{ ...DONE, prompts: { DESIGN: ['p1', 'p2'] } }] }), ...featureEvents('b', { prs: [DONE] })]);
      assert.deepEqual([rowOf(data, 'phases', 'DESIGN').unjudged, rowOf(data, 'phases', 'DESIGN').interventions], [2, undefined]);
      assert.match(data.judgeProblem, /no judge at/);
      assert.match(page.text, /DESIGN: [^:]*2 unjudged/);
    });

    test("each feature's page from the run across features is the one its own run writes", t => {
      const root = scratch(t), judge = workingJudge(root, { d1: 'correction', e1: 'rework' });
      const events = [...featureEvents('a', { spec: 10, prs: [{ ...DONE, prompts: { DESIGN: ['d1'] } }, DONE] }),
        ...featureEvents('b', { prs: [{ ...DONE, prompts: { RED: ['e1'] }, afterPublish: [{ minutes: 10 }] }] })];
      const { out, log } = across(t, events, { root, judge });
      for (const slug of ['a', 'b']) {
        const ownOut = path.join(root, `own-${slug}`);
        const r = runReport([slug, '--log', log, '--out', ownOut], { cwd: root, more: { FLOW_REPORT_JUDGE: judge } });
        assert.equal(r.status, 0, r.stderr);
        assert.deepEqual({ ...readData(path.join(out, slug)), generated: '' }, { ...readData(ownOut), generated: '' }, slug);
      }
      assert.deepEqual(listed(readData(path.join(out, 'a'))), [['DESIGN', 'correction', 'd1']]);
    });

    test('a plan file named outside any plan run, on no PR, is not a feature', t => {
      const { data } = across(t, [...featureEvents('a', { prs: [DONE] }), filesNamed('12:00', ['slices-x.md'], 'other'), stopped('12:01', 'main', 'other')]);
      assert.deepEqual(data.features, ['a']);
    });

    test("run from the repo with no --out, the report across features goes beside the feature pages, and opens", t => {
      const root = scratch(t), dir = repo(path.join(root, 'r')), cmux = fakeCmux(root), reports = path.join(dir, '.git/flow-log/report');
      fs.mkdirSync(path.join(dir, '.git/flow-log'));
      writeLog(path.join(dir, '.git/flow-log/events.jsonl'), featureEvents('a', { prs: [DONE] }));
      const r = runReport([], { cwd: dir, ceiling: root, more: { PATH: cmux.PATH } });
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual([readData(reports).features, readData(path.join(reports, 'a')).feature], [['a'], 'a']);
      assert.deepEqual(cmux.calls(), [`browser open file://${reports}/index.html`]);
    });

    test('a log with no feature in it says so instead of writing a page', t => {
      const root = scratch(t), log = path.join(root, 'events.jsonl'), out = path.join(root, 'out');
      writeLog(log, [prompted('10:00', 'main'), stopped('10:01', 'main')]);
      const r = runReport(['--log', log, '--out', out], { cwd: root });
      assert.deepEqual([r.status, fs.existsSync(out)], [1, false]);
      assert.match(r.stderr, /no features in the log/);
    });
  });

  describe('lead time', () => {
    const built = accept => ({ phases: [{ phase: 'ACCEPT', minutes: accept }, { phase: 'DESIGN', minutes: 10 }, { phase: 'RED', minutes: 5 },
      { phase: 'GREEN', minutes: 20 }, { phase: 'HAND BACK', minutes: 5 }], squash: 5, publish: 3 });
    const PR_01 = built(120), PR_02 = built(72), FIXED_52 = { reviews: [{ minutes: 52 }] };

    test("a feature's page shows its lead time, the sum of its plan's and its PRs' slice-loop steps, review fixes included", t => {
      const { data, text } = ownPage(t, featureEvents('feat', { plan: 24, prs: [PR_01, { ...PR_02, ...FIXED_52 }] }));
      assert.deepEqual(data.leadTime, { ms: 364 * MIN });
      assert.match(text, /lead time 6h04m(?! \()/);
    });

    test('the spec is left out of lead time, and still shows as its own step', t => {
      const { data, text } = ownPage(t, featureEvents('feat', { spec: 40, plan: 24, prs: [PR_01, { ...PR_02, ...FIXED_52 }] }));
      assert.equal(data.leadTime?.ms, 364 * MIN);
      assert.match(text, /lead time 6h04m .*spec 40m /);
    });

    test('a feature whose last PR has not reached its end shows no lead time, and says it is still open', async t => {
      const rows = [
        ['held', { ...PR_02, publish: 'held' }],
        ['not published', { ...PR_02, publish: 'none' }],
        ['not squashed', { ...PR_02, squash: 'not yet' }],
        ['an after-publish round running', { ...PR_02, afterPublish: [{ minutes: 10, running: true }] }],
      ];
      for (const [what, last] of rows)
        await t.test(what, t => {
          const { data, text } = ownPage(t, featureEvents('feat', { plan: 24, prs: [PR_01, last] }));
          assert.deepEqual(data.leadTime, { open: true });
          assert.match(text, /lead time — \(still open\)/);
        });
    });

    test('a feature whose plan has cut no PR yet is still open', t => {
      const { data, text } = ownPage(t, featureEvents('feat', { plan: 24 }));
      assert.deepEqual(data.leadTime, { open: true });
      assert.match(text, /lead time — \(still open\)/);
    });

    test('a feature still open notes the by-hand PRs its lead time will leave out', t => {
      const { text } = ownPage(t, featureEvents('feat', { plan: 24, prs: [{ ...built(30), navigator: true }, { ...PR_02, publish: 'held' }] }));
      assert.match(text, /lead time — \(still open\) \(excludes 1 by-hand PR\)/);
    });

    test('time two PRs spend at once counts once: an after-publish round on PR 01 while PR 02 builds', t => {
      const B = 'feat/02-b';
      const { data, text } = ownPage(t, [...featureEvents('feat', { plan: 24 }),
        prompted('10:00', FEAT_A), committed('10:20', FEAT_A, 'acceptance tests for x'), committed('10:30', FEAT_A, 'hand back x'), squashed('10:35', FEAT_A, 'main'), stopped('10:36', FEAT_A),
        prompted('10:40', FEAT_A), published('10:42', FEAT_A), stopped('10:43', FEAT_A),
        prompted('11:00', B), committed('11:20', B, 'acceptance tests for x'), stopped('11:21', B),
        said('11:30', FEAT_A, 'reviewer says rename x'), plainCommit('11:40', FEAT_A, 'rename x'), published('11:45', FEAT_A, ['git push']), stopped('11:46', FEAT_A),
        prompted('11:50', B), committed('12:10', B, 'hand back x'), squashed('12:15', B, FEAT_A), stopped('12:16', B),
        prompted('12:20', B), published('12:22', B), stopped('12:23', B)]);
      assert.deepEqual(data.prs.map(pr => pr.steps.map(s => [s.step, s.ms / MIN])), [
        [['build', 30], ['boundary', 5], ['publish', 3], ['after publish', 15]],
        [['build', 57], ['boundary', 5], ['publish', 3]]], 'the log is what the test means it to be');
      assert.equal(data.leadTime?.ms, (24 + 38 + 65) * MIN, 'the 15m round falls inside PR 02 build and is not added again');
      assert.match(text, /lead time 2h07m/);
    });

    test('a feature with no plan step shows its lead time as —, not as still open', t => {
      const { data, text } = ownPage(t, DEMO_PUBLISHED, 'demo');
      assert.equal(data.leadTime, undefined);
      assert.match(text, /lead time —(?! \()/);
    });

    test('a by-hand PR is left out of lead time, and the lead time says so', t => {
      const { data, text } = ownPage(t, featureEvents('feat', { plan: 24, prs: [PR_01, PR_02, { ...built(30), navigator: true }] }));
      assert.deepEqual(data.leadTime, { ms: 312 * MIN, excludesByHand: 1 });
      assert.match(text, /lead time 5h12m \(excludes 1 by-hand PR\)/);
      assert.match(text, /PR 03 · by hand/);
    });

    const SIX = [['a', 92, 15], ['b', 152], ['c', 212, 25], ['d', 242], ['e', 272, 35], ['f', 332]];
    const sixFeatures = (extra = {}) => SIX.flatMap(([slug, accept, spec]) => featureEvents(slug, { spec, prs: [built(accept), ...extra[slug] ?? []] }));

    test('the page across features shows lead time as a median and a max over the features that have one', t => {
      const { data, page } = across(t, sixFeatures());
      assert.deepEqual(data.leadTime, { featureCount: 6, ms: figure(270 * MIN, 390 * MIN) });
      assert.match(page.text, /plan → merged: median 4h30m, max 6h30m \(6 features\)/);
    });

    test('across features, a feature still open is not counted, and a by-hand PR left out is noted', t => {
      const { data, page } = across(t, [...sixFeatures({ f: [{ ...built(30), navigator: true }] }),
        ...featureEvents('g', { prs: [{ ...built(10), publish: 'held' }] })]);
      assert.deepEqual(data.leadTime, { featureCount: 6, ms: figure(270 * MIN, 390 * MIN), excludesByHand: 1 });
      assert.match(page.text, /plan → merged: median 4h30m, max 6h30m \(6 of 7 features\) excludes 1 by-hand PR/);
    });

    test('across features, with every feature still open, lead time reads —', t => {
      const { data, page } = across(t, [...featureEvents('a', { prs: [{ ...built(10), publish: 'held' }] }), ...featureEvents('b', { prs: [{ ...built(10), squash: 'not yet' }] })]);
      assert.equal(data.leadTime, undefined);
      assert.match(page.text, /lead time plan → merged — spec /);
    });
  });

  describe('incomplete data', () => {
    const S1 = 'crashed', S2 = 'resumed', CRASHED = 'f/02-crash';
    const on16 = time => onDay(16, time), on17 = time => onDay(17, time);
    const ran = (when, branch, session) => ranBash(when, branch, 'node --test', { session });
    const throughGreen = (branch, session) => inSession(session, [prompted(on16('10:00'), branch), committed(on16('10:10'), branch, 'acceptance tests for x'),
      committed(on16('10:20'), branch, 'design for x'), committed(on16('10:30'), branch, 'red for x'), committed(on16('10:40'), branch, 'green complete for x'),
      stopped(on16('10:41'), branch), prompted(on16('10:45'), branch)]);
    const crashMidTidy = branch => [...throughGreen(branch, S1), ran(on16('10:50'), branch, S1)];
    const finishedFromTidy = (branch, session, { tidy = true } = {}) => inSession(session, [prompted(on17('09:00'), branch),
      ...tidy ? [committed(on17('09:20'), branch, 'tidy for x')] : [], committed(on17('09:30'), branch, 'start review of x'), stopped(on17('09:35'), branch),
      prompted(on17('09:40'), branch), committed(on17('09:50'), branch, 'review done for x'), committed(on17('09:55'), branch, 'hand back x'),
      squashed(on17('10:00'), branch, 'main'), stopped(on17('10:01'), branch), prompted(on17('10:10'), branch), published(on17('10:12'), branch), stopped(on17('10:13'), branch)]);
    const crashedFeature = options => [...featureEvents('f', { prs: [DONE] }), ...crashMidTidy(CRASHED), ...finishedFromTidy(CRASHED, S2, options)];
    const tidied = minutes => ({ ...DONE, phases: DONE.phases.flatMap(p => p.phase === 'HAND BACK' ? [{ phase: 'TIDY', minutes }, p] : [p]) });
    const SIX_WITH_CRASH = [...[['a', 10], ['b', 15], ['c', 18], ['d', 20], ['e', 25]].flatMap(([slug, minutes]) => featureEvents(slug, { prs: [tidied(minutes)] })),
      ...crashedFeature()];
    const phaseOf = (pr, name) => pr.phases.find(p => p.phase === name);
    const assertNothingIncomplete = (data, what) => {
      const prItems = (data.prs ?? []).flatMap(pr => [...pr.phases, ...pr.steps, ...pr.steps.flatMap(step => step.rounds ?? [])]);
      const items = [...data.featureSteps, ...data.phases ?? [], ...data.steps ?? [], ...data.cycles, ...prItems, data.leadTime].filter(Boolean);
      assert.deepEqual(items.filter(item => item.incomplete || item.incompleteCount), [], what);
    };

    test('six features, one whose PR 02 crashed mid-TIDY: its page reads "TIDY incomplete data", and across features TIDY covers the other five, "(5 of 6 features, 1 incomplete)"', t => {
      const { root, log, page } = across(t, SIX_WITH_CRASH);
      assert.match(page.text, /TIDY: median 18m, max 25m \(5 of 6 features, 1 incomplete\)/);
      const own = openPage(reportOn(root, log, 'f').data).text;
      assert.match(own.split('PR 02')[1], /TIDY incomplete data /);
    });

    test('a crashed step reads "incomplete data" with no time', t => {
      const { data, text } = ownPage(t, crashedFeature(), 'f');
      const pr02 = data.prs[1];
      assert.deepEqual(phaseOf(pr02, 'TIDY'), { phase: 'TIDY', start: on16('10:40'), end: on17('09:20'), incomplete: true });
      assert.deepEqual(pr02.steps[0], { step: 'build', start: on16('10:00'), end: on17('09:55'), incomplete: true }, 'the build the crash fell in is incomplete too');
      assert.deepEqual([phaseOf(pr02, 'GREEN').ms, phaseOf(pr02, 'GREEN').incomplete], [10 * MIN, undefined], 'the phase before the crash keeps its time');
      assert.match(text.split('PR 02')[1], /build incomplete data .*GREEN 10m 1 commit .*TIDY incomplete data .*REVIEW 25m /);
    });

    test('the next phase shows its own time, its time not running no longer cancelled by the crashed turn', t => {
      const review = phaseOf(reportFor(t, crashedFeature(), 'f').prs[1], 'REVIEW');
      assert.deepEqual([review.ms, review.idleMs, review.commits, review.incomplete], [25 * MIN, 5 * MIN, 2, undefined]);
    });

    test('a lost phase commit folds into the next phase, which is marked incomplete', t => {
      const { data, text } = ownPage(t, crashedFeature({ tidy: false }), 'f');
      const pr02 = data.prs[1];
      assert.deepEqual(pr02.phases.map(p => p.phase), ['ACCEPT', 'DESIGN', 'RED', 'GREEN', 'REVIEW', 'HAND BACK']);
      assert.deepEqual(phaseOf(pr02, 'REVIEW'), { phase: 'REVIEW', start: on16('10:40'), end: on17('09:50'), incomplete: true });
      assert.match(text.split('PR 02')[1], /REVIEW incomplete data .*HAND BACK 5m /);
      assert.doesNotMatch(text.split('PR 02')[1], /TIDY/);
    });

    test('excluded and counted across features: "(5 of 6 features, 1 incomplete)"', t => {
      const { data } = across(t, SIX_WITH_CRASH);
      assert.deepEqual(rowOf(data, 'phases', 'TIDY'), { name: 'TIDY', featureCount: 5, ms: figure(18 * MIN, 25 * MIN), commits: figure(1), incompleteCount: 1 });
      assert.deepEqual(rowOf(data, 'steps', 'build'), { name: 'build', featureCount: 6, ms: figure(55 * MIN, 65 * MIN), incompleteCount: 1 },
        "f's PR 01 build is complete, but f's PR 02 build is not");
      assert.equal(rowOf(data, 'phases', 'GREEN').incompleteCount, undefined, 'a row with nothing left out notes nothing');
    });

    test('a step or lead time whose every sample is incomplete reads — across features, with the count', t => {
      const { data, page } = across(t, crashedFeature());
      assert.deepEqual([rowOf(data, 'phases', 'TIDY'), data.leadTime], [{ name: 'TIDY', featureCount: 0, incompleteCount: 1 }, { featureCount: 0, incompleteCount: 1 }]);
      assert.match(page.text, /plan → merged: — \(0 of 1 feature, 1 incomplete\)/);
      assert.match(page.text, /TIDY: — \(0 of 1 feature, 1 incomplete\)/);
    });

    test('a running step is not incomplete', t => {
      const live = { squash: 'not yet', phases: [{ phase: 'ACCEPT', minutes: 20 }, { phase: 'GREEN', minutes: 100, commits: 2 }] };
      const events = [...featureEvents('a', { prs: [DONE] }), ...featureEvents('b', { prs: [DONE] }), ...featureEvents('c', { prs: [DONE, live] }).slice(0, -1)];
      const { root, log, data } = across(t, events);
      assert.deepEqual([rowOf(data, 'phases', 'GREEN').featureCount, rowOf(data, 'phases', 'GREEN').ms], [3, figure(10 * MIN)], "c's PR 02 GREEN is left out silently");
      assertNothingIncomplete(data, 'across features');
      const own = reportOn(root, log, 'c').data;
      assertNothingIncomplete(own, "c's page");
      assert.equal(phaseOf(own.prs[1], 'GREEN').ms, 100 * MIN);
    });

    test('a live build plus a plan run of the same feature in another session marks nothing incomplete', t => {
      const data = reportFor(t, [...inSession('build', [prompted('10:00', FEAT_A), committed('10:20', FEAT_A, 'acceptance tests for x'), committed('10:40', FEAT_A, 'red for x')]),
        slashed('11:00', 'slice-plan', 'feat', 'plan'), filesNamed('11:05', ['slices-feat.md'], 'plan'), stopped('11:20', 'main', 'plan')]);
      assertNothingIncomplete(data);
      assert.deepEqual(data.prs[0].phases.map(p => [p.phase, minutes(p)]), [['ACCEPT', 20], ['RED', 20]]);
    });

    test('lead time reads "incomplete data", and is left out across features with incompleteCount: 1', t => {
      const { root, log, data, page } = across(t, SIX_WITH_CRASH);
      assert.deepEqual(data.leadTime, { featureCount: 5, ms: figure(76 * MIN, 83 * MIN), incompleteCount: 1 });
      assert.match(page.text, /plan → merged: median 1h16m, max 1h23m \(5 of 6 features, 1 incomplete\)/);
      const own = reportOn(root, log, 'f').data;
      assert.deepEqual(own.leadTime, { incomplete: true });
      assert.match(openPage(own).text, /lead time incomplete data /);
    });

    test('a feature from before observability is absent', t => {
      const { root, log, data } = across(t, featureEvents('a', { prs: [DONE] }));
      assert.deepEqual(data.features, ['a']);
      const r = runReport(['old', '--log', log, '--out', path.join(root, 'old')], { cwd: root });
      assert.equal(r.status, 1);
      assert.match(r.stderr, /no events for old/);
      assert.ok(!fs.existsSync(path.join(root, 'old')), 'no page for it');
    });

    test('compaction mid-step marks nothing', async t => {
      for (const source of ['compact', undefined])
        await t.test(`SessionStart ${source ?? 'with no source'}`, t => {
          const data = reportFor(t, [...throughGreen(FEAT_A, S1), ...inSession(S1, [{ v: 1, t: on16('10:48'), event: 'PreCompact', session: S1, branch: FEAT_A },
            sessionStart(on16('10:50'), FEAT_A, S1, source), ran(on16('10:55'), FEAT_A, S1), committed(on16('11:00'), FEAT_A, 'tidy for x'), stopped(on16('11:01'), FEAT_A)]),
            ...inSession(S2, [prompted(on16('11:10'), FEAT_A), stopped(on16('11:12'), FEAT_A)])]);
          assertNothingIncomplete(data);
          assert.deepEqual([minutes(phaseOf(data.prs[0], 'TIDY')), phaseOf(data.prs[0], 'TIDY').idleMs], [16, 4 * MIN]);
        });
    });

    test('a clean SessionEnd mid-step marks nothing', t => {
      const data = reportFor(t, [...throughGreen(CRASHED, S1), ran(on16('10:50'), CRASHED, S1), sessionEnd(on16('10:52'), CRASHED, S1),
        ...finishedFromTidy(CRASHED, S2)], 'f');
      assertNothingIncomplete(data);
      assert.equal(minutes(phaseOf(data.prs[0], 'REVIEW')), 25, 'the SessionEnd closed its turn, so it no longer runs over the next session\'s wait');
    });

    test('a same-session SessionStart(resume) during an open turn marks the step incomplete', t => {
      const pr = reportFor(t, [...throughGreen(FEAT_A, S1), ...inSession(S1, [ran(on16('10:50'), FEAT_A, S1), sessionStart(on16('11:30'), FEAT_A, S1, 'resume'),
        prompted(on16('11:31'), FEAT_A), committed(on16('11:40'), FEAT_A, 'tidy for x'), stopped(on16('11:41'), FEAT_A)])]).prs[0];
      assert.deepEqual(phaseOf(pr, 'TIDY'), { phase: 'TIDY', start: on16('10:40'), end: on16('11:40'), incomplete: true });
      assert.equal(phaseOf(pr, 'GREEN').incomplete, undefined);
    });

    test('a plan run resumed after a crash in its own session reads incomplete, and so does lead time', t => {
      const { data, text } = ownPage(t, [slashed('09:00', 'slice-plan', 'feat', 'plan'), filesNamed('09:05', ['slices-feat.md'], 'plan'), stopped('09:10', 'main', 'plan'),
        prompted('09:15', 'main', 'plan'), ran('09:20', 'main', 'plan'), sessionStart('09:50', 'main', 'plan', 'resume'), prompted('09:51', 'main', 'plan'), stopped('10:00', 'main', 'plan'),
        prompted('11:00', FEAT_A), committed('11:30', FEAT_A, 'hand back x'), squashed('11:35', FEAT_A, 'main'), stopped('11:36', FEAT_A), prompted('11:40', FEAT_A), published('11:42', FEAT_A), stopped('11:43', FEAT_A)]);
      assert.deepEqual(data.featureSteps, [{ step: 'plan', start: at('09:00'), end: at('10:00'), incomplete: true }]);
      assert.deepEqual(data.leadTime, { incomplete: true });
      assert.match(text, /lead time incomplete data .*plan incomplete data /);
    });

    test('an after-publish round resumed after a crash in its session marks after publish incomplete', t => {
      const X = DEMO;
      const pr = reportFor(t, [...DEMO_PUBLISHED, said('13:00', X, SEND_BACK), plainCommit('13:20', X, 'one'), ran('13:25', X, 's'), sessionStart('13:40', X, 's', 'resume'),
        prompted('13:41', X), pushed('13:50', X), stopped('13:51', X)], 'demo').prs[0];
      assert.deepEqual(pr.steps.slice(2), [step('publish', '11:06', '11:22', 3 * MIN, 13 * MIN),
        { step: 'after publish', start: at('13:00'), end: at('13:50'), incomplete: true, unjudged: 1 }], "the resumed round's prompt stays on the step, as on an incomplete phase");
    });

    test("a crash during a subagent marks nothing whose commit landed before the subagent's last event", t => {
      const B = CRASHED, sub = event => ({ ...event, agent_id: 'a1' });
      const pr = reportFor(t, [...inSession(S1, [prompted(on16('10:00'), B), committed(on16('10:10'), B, 'acceptance tests for x'), committed(on16('10:20'), B, 'design for x'),
        committed(on16('10:30'), B, 'red for x'), ...subagent(on16('10:31'), null, B, 'a1', S1), sub(committed(on16('10:40'), B, 'green complete for x')),
        sub(ran(on16('10:55'), B, S1))]), ...finishedFromTidy(B, S2)], 'f').prs[0];
      assert.deepEqual([phaseOf(pr, 'GREEN').ms, phaseOf(pr, 'GREEN').incomplete], [10 * MIN, undefined]);
      assert.equal(phaseOf(pr, 'TIDY').incomplete, true);
    });

    test("a crashed session's open subagent no longer runs over the next session's time not running", t => {
      const pr = reportFor(t, [...throughGreen(CRASHED, S1), ...subagent(on16('10:46'), null, CRASHED, 'a1', S1), ...finishedFromTidy(CRASHED, S2)], 'f').prs[0];
      assert.deepEqual([phaseOf(pr, 'REVIEW').ms, phaseOf(pr, 'REVIEW').idleMs], [25 * MIN, 5 * MIN]);
    });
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

  test("a phase's time is its running time, with the time not running beside its range", () => {
    const page = openPage({ v: 1, feature: 'feat', generated: local(12, 0), prs: [
      { nn: '01', slug: 'a', branch: 'feat/01-a', start: local(9, 5), phases: [
        { phase: 'ACCEPT', start: local(9, 5), end: local(9, 30), ms: 25 * 60000, idleMs: 0, commits: 1 },
        { phase: 'DESIGN', start: local(9, 30), end: local(9, 58), ms: 12 * 60000 + 1, idleMs: 15 * 60000 + 59999, commits: 1 },
        { phase: 'TIDY', start: local(9, 58), end: local(10, 0), ms: 2 * 60000, commits: 4 }] }] });
    assert.match(page.text, /the time the agent was working in each, and each phase's commit count · written/);
    assert.match(page.text, /ACCEPT 25m 1 commit Dec 14 09:05 → Dec 14 09:30 DESIGN 12m 1 commit Dec 14 09:30 → Dec 14 09:58 · 15m not running TIDY 2m 4 commits Dec 14 09:58 → Dec 14 10:00 boundary — review fixes — publish — after publish — ?$/);
  });
  test("each PR lists its loop steps with slice-tdd's phases inside build, an absent step as —, and a by-hand PR with no figures", () => {
    const page = openPage({ v: 1, feature: 'feat', generated: local(12, 0), prs: [
      { nn: '01', slug: 'a', branch: 'feat/01-a', start: local(9, 0),
        phases: [{ phase: 'ACCEPT', start: local(9, 0), end: local(9, 20), ms: 20 * 60000, idleMs: 0, commits: 1 }],
        steps: [{ step: 'build', start: local(9, 0), end: local(9, 20), ms: 20 * 60000, idleMs: 0 },
          { step: 'boundary', start: local(9, 20), end: local(9, 26), ms: 6 * 60000, idleMs: 0 },
          { step: 'review fixes', start: local(9, 30), end: local(9, 41), ms: 11 * 60000, idleMs: 0, commits: 1,
            rounds: [{ start: local(9, 30), end: local(9, 41), ms: 11 * 60000, idleMs: 0, commits: 1, startedBy: 'fix it' }] }] },
      { nn: '02', slug: 'b', branch: 'feat/02-b', start: local(10, 0), byHand: true, phases: [], steps: [] }] });
    assert.match(page.text, /each PR's slice-loop steps, slice-tdd's phases inside build: the time the agent was working in each, and each phase's commit count · written/);
    assert.match(page.text, /build 20m Dec 14 09:00 → Dec 14 09:20 ACCEPT 20m 1 commit .*boundary 6m .*review fixes 11m 1 round(?!s) .*publish — /);
    assert.match(page.text, /PR 02 · by hand · b /);
    assert.doesNotMatch(page.text.split('PR 02')[1], /\d+m\b/);
  });
  test('the page shows the spec and plan steps before the PRs, an absent one as —, and renders a page written before them', () => {
    const PR = { nn: '01', slug: 'a', branch: 'feat/01-a', start: local(11, 0), phases: [], steps: [] };
    const page = openPage({ v: 1, feature: 'feat', generated: local(12, 0), prs: [PR],
      featureSteps: [{ step: 'plan', start: local(9, 0), end: local(9, 50), ms: 20 * 60000 + 59999, idleMs: 30 * 60000 }] });
    assert.match(page.text, /spec — plan 20m Dec 14 09:00 → Dec 14 09:50 · 30m not running .*PR 01 /);
    assert.match(openPage({ v: 1, feature: 'feat', generated: local(12, 0), prs: [PR] }).text, /spec — plan — .*PR 01 /);
  });
  test('under each step the page lists its interventions by kind, its unjudged prompts, and what went wrong with the judge', () => {
    const at = (hh, mm) => local(hh, mm);
    const said = (kind, text) => ({ kind, text, t: at(9, 1) });
    const page = openPage({ v: 1, feature: 'feat', generated: at(12, 0), judgeProblem: 'judge failed: judge broke',
      featureSteps: [{ step: 'spec', start: at(8, 0), end: at(8, 5), ms: 5 * 60000, idleMs: 0, interventions: [said('retry', 'again please'), said('retry', 'once more')] }],
      prs: [{ nn: '01', slug: 'a', branch: 'feat/01-a', start: at(9, 0),
        phases: [
          { phase: 'DESIGN', start: at(9, 0), end: at(9, 9), ms: 9 * 60000, idleMs: 0, commits: 1, unjudged: 2,
            interventions: [said('rework', 'redo it'), said('correction', 'not <that>'), said('correction', 'b')] },
          { phase: 'TIDY', start: at(9, 9), end: at(9, 10), ms: 60000, idleMs: 0, commits: 1, unjudged: 1 }],
        steps: [{ step: 'build', start: at(9, 0), end: at(9, 10), ms: 10 * 60000, idleMs: 0 },
          { step: 'publish', start: at(9, 10), end: at(9, 13), ms: 3 * 60000, idleMs: 0, interventions: [said('correction', 'push it')] }] }] });
    assert.match(page.text, /judge failed: judge broke/);
    assert.match(page.text, /spec 5m [^']*? 2 interventions 2 retries: 'again please'; 'once more' plan — /);
    assert.match(page.text, /DESIGN 9m [^']*? 3 interventions 2 corrections: 'not &lt;that&gt;'; 'b' 1 rework: 'redo it' 2 unjudged TIDY 1m [^']*? 1 unjudged boundary — /);
    assert.match(page.text, /publish 3m [^']*? 1 intervention 1 correction: 'push it' after publish — ?$/);
    assert.doesNotMatch(page.html, /<that>/);
    assert.doesNotMatch(page.text, /\b0 (interventions?|unjudged)\b/);
  });

  test('the page shows after publish round by round, each with its commits and the prompt that started it, and — when there is none', () => {
    const span = (from, to, ms, commits, more = {}) => ({ start: local(...from), end: local(...to), ms, idleMs: 0, commits, ...more });
    const rounds = [span([13, 0], [14, 0], 60 * 60000, 3, { startedBy: 'reviewer says <the>\n retry loop swallows errors' }),
      span([15, 0], [15, 20], 20 * 60000, 0, { startedBy: 'is it bounded?' })];
    const pr = (nn, steps) => ({ nn, slug: nn, branch: `feat/${nn}`, start: local(9, 0), phases: [], steps });
    const page = openPage({ v: 1, feature: 'feat', generated: local(16, 0), prs: [
      pr('01', [{ step: 'after publish', ...span([13, 0], [15, 20], 80 * 60000, 3), rounds }]), pr('02', [])] });
    const [first, second] = page.text.split('PR 02');
    assert.match(first, /publish — after publish 1h20m 2 rounds · 3 commits Dec 14 13:00 → Dec 14 15:20 round 1 1h00m 3 commits Dec 14 13:00 → Dec 14 14:00 · started by 'reviewer says &lt;the&gt; retry loop swallows errors' round 2 20m 0 commits Dec 14 15:00 → Dec 14 15:20 · started by 'is it bounded\?' ?$/);
    assert.match(second, /publish — after publish — ?$/);
    assert.doesNotMatch(page.html, /<the>/);
  });

  test('the page shows review fixes round by round, with corrections under their round', () => {
    const span = (from, to, ms, commits, more = {}) => ({ start: local(...from), end: local(...to), ms, idleMs: 0, commits, ...more });
    const corrected = text => ({ kind: 'correction', text, t: local(12, 15) });
    const rounds = [span([12, 5], [12, 45], 40 * 60000, 2, { startedBy: 'split it', interventions: [corrected('no, keep the header')] }),
      span([13, 0], [13, 10], 10 * 60000, 1, { startedBy: 'rename it' })];
    const page = openPage({ v: 1, feature: 'feat', generated: local(16, 0), prs: [{ nn: '01', slug: 'a', branch: 'feat/01-a', start: local(9, 0), phases: [],
      steps: [{ step: 'review fixes', ...span([12, 5], [13, 10], 65 * 60000, 3), rounds }] }] });
    assert.match(page.text, /review fixes 1h05m 2 rounds · 3 commits Dec 14 12:05 → Dec 14 13:10 round 1 40m 2 commits Dec 14 12:05 → Dec 14 12:45 · started by 'split it' 1 intervention 1 correction: 'no, keep the header' round 2 10m 1 commit Dec 14 13:00 → Dec 14 13:10 · started by 'rename it' publish — /);
  });

  test('the page lists the cycles after spec and plan, before the PRs, as wall-clock times, and none when there are none', () => {
    const pageCycle = (where, delivered, from, to, ms, startedBy) => ({ where, delivered, start: local(...from), end: local(...to), ms, startedBy });
    const PR = { nn: '01', slug: 'a', branch: 'feat/01-a', start: local(10, 0), phases: [], steps: [] };
    const page = openPage({ v: 1, feature: 'feat', generated: local(12, 0), prs: [PR], cycles: [
      pageCycle('spec', 'question', [9, 0], [9, 0], 20999, 'CSV <only>'),
      pageCycle('PR 03', 'slice review', [10, 2], [10, 49], 47 * 60000 + 59999, 'build PR 03')] });
    assert.match(page.text, /spec — plan — .*wall-clock.* spec → question 20s Dec 14 09:00 → Dec 14 09:00 · asked 'CSV &lt;only&gt;' PR 03 → slice review 47m Dec 14 10:02 → Dec 14 10:49 · asked 'build PR 03' PR 01 · a /);
    assert.doesNotMatch(page.html, /<only>/);
    assert.doesNotMatch(openPage({ v: 1, feature: 'feat', generated: local(12, 0), prs: [PR] }).text, /wall-clock|→ question/);
  });

  test("a step past an hour reads in hours on a feature's page", () => {
    const { text } = openPage({ v: 1, feature: 'feat', generated: local(12, 0), prs: [
      { nn: '01', slug: 'a', branch: 'feat/01-a', start: local(9, 0), phases: [
        { phase: 'ACCEPT', start: local(9, 0), end: local(10, 15), ms: 75 * 60000, idleMs: 0, commits: 1 }] }] });
    assert.match(text, /ACCEPT 1h15m /);
  });

  test('a cycle of an hour or more reads in hours and minutes', () => {
    const cycle = ms => ({ where: 'PR 01', delivered: 'slice review', start: local(9, 0), end: local(10, 5), ms, startedBy: 'build it' });
    const page = openPage({ v: 1, feature: 'feat', generated: local(12, 0), prs: [], cycles: [cycle(65 * 60000 + 59999), cycle(59 * 60000 + 59999), cycle(130 * 60000)] });
    assert.match(page.text, /PR 01 → slice review 1h05m .*PR 01 → slice review 59m .*PR 01 → slice review 2h10m /);
  });

  test('the page across features shows a step no feature went through as —, and no cycles section when there are none', () => {
    const ms = { median: 10 * 60000, max: 10 * 60000 };
    const page = openPage({ v: 1, generated: local(12, 0), features: ['a', 'b'], cycles: [],
      featureSteps: [{ name: 'plan', featureCount: 2, ms }], phases: [], steps: [{ name: 'build', featureCount: 1, ms }] });
    assert.equal(page.title, 'across features');
    assert.match(page.text, /spec — plan: median 10m \(2 features\) .*build: median 10m \(1 of 2 features\) boundary — review fixes — publish — after publish — ?$/);
    assert.doesNotMatch(page.text, /cycles|request →/);
  });

  test('a long quote is cut at 200 characters, its whitespace collapsed', () => {
    const step = interventions => ({ step: 'plan', start: local(9, 0), end: local(9, 5), ms: 5 * 60000, idleMs: 0, interventions });
    const quoted = text => openPage({ v: 1, feature: 'feat', generated: local(12, 0), prs: [], featureSteps: [step([{ kind: 'correction', text, t: local(9, 1) }])] }).text;
    assert.match(quoted(`a\n\n  b ${'x'.repeat(300)}`), new RegExp(`1 correction: 'a b ${'x'.repeat(196)}…'`));
    assert.match(quoted('y'.repeat(200)), new RegExp(`1 correction: '${'y'.repeat(200)}'`), 'exactly 200 is shown whole');
  });

});

describe('the hook', () => {
  test("a session in a linked worktree appends its events to the main repo's log, and the worktree stays clean", t => {
    const root = scratch(t), main = repo(path.join(root, 'main')), wt = path.join(root, 'wt');
    git(main, 'worktree', 'add', '-q', '--detach', wt); git(wt, 'switch', '-qc', 'demo/01-first');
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
        { tool: 'Agent', description: 'build 01', subagent_type: 'general-purpose', agent_prompt: 'long' }],
      [{ hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { prompt: 'q'.repeat(1000) + 'cut' } }, { tool: 'Agent', agent_prompt: 'q'.repeat(1000) }],
      [{ hook_event_name: 'Stop', last_assistant_message: 'cut' + 'm'.repeat(1000) }, { last_message: 'm'.repeat(1000) }],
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
    const commitOnce = () => bashRan(dir, command);
    assert.equal(commitOnce().status, 0);
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'one'); const one = git(dir, 'rev-parse', 'HEAD');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'two'); const two = git(dir, 'rev-parse', 'HEAD');
    assert.equal(commitOnce().status, 0);
    assert.deepEqual(logOf(dir).map(line => line.commits), [undefined, [{ sha: one, subject: 'one' }, { sha: two, subject: 'two' }]]);
  });

  test('a squash records the ref it reset onto on its commit, and a squash with a branch cut records the branch it was made on', async t => {
    const squashOn = (t, cutAfter) => {
      const root = scratch(t), dir = repo(path.join(root, 'r'), 'demo/01-x');
      git(dir, 'commit', '-q', '--allow-empty', '-m', 'slice-tdd: hand back x');
      git(dir, 'reset', '-q', '--soft', 'main'); git(dir, 'commit', '-q', '--allow-empty', '-m', 'X works.');
      const sha = git(dir, 'rev-parse', 'HEAD');
      if (cutAfter) git(dir, 'switch', '-qc', 'demo/02-y');
      const command = `git reset -q --soft main && git commit -qm "X works."${cutAfter ? ' && git switch -qc demo/02-y' : ''}`;
      assert.equal(bashRan(dir, command).status, 0);
      return { line: logOf(dir)[0], sha };
    };
    await t.test('squash alone', t => {
      const { line, sha } = squashOn(t, false);
      assert.deepEqual([line.branch, line.commits], ['demo/01-x', [{ sha, subject: 'X works.', reset: 'main' }]]);
    });
    await t.test('squash, then cut the next branch, in one command', t => {
      const { line, sha } = squashOn(t, true);
      assert.deepEqual([line.branch, line.commits], ['demo/02-y', [{ sha, subject: 'X works.', branch: 'demo/01-x', reset: 'main' }]]);
    });
  });

  test('a reset onto any target is recorded as it was, on the oldest commit of the run above it', t => {
    const root = scratch(t), dir = repo(path.join(root, 'r'), 'demo/01-x');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'wrong');
    git(dir, 'reset', '-q', 'HEAD~1');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'one'); const one = git(dir, 'rev-parse', 'HEAD');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'two'); const two = git(dir, 'rev-parse', 'HEAD');
    assert.equal(bashRan(dir, 'git reset HEAD~1 && git commit -qm one && git commit -qm two').status, 0);
    assert.deepEqual(logOf(dir)[0].commits, [{ sha: one, subject: 'one', reset: 'HEAD~1' }, { sha: two, subject: 'two' }]);
  });

  test('a Bash command logs each push and PR opening it starts, on any line, and nothing that only mentions one', async t => {
    const root = scratch(t), dir = repo(path.join(root, 'r'), 'demo/01-x');
    const long = `gh pr create --base main --head demo/01-x --title "${'t'.repeat(300)}"`;
    const cases = [
      ['on later lines', 'git add -A\ngit push -u origin demo/01-x\ngh pr create --base main --head demo/01-x --fill',
        ['git push -u origin demo/01-x', 'gh pr create --base main --head demo/01-x --fill']],
      ['after &&, ||, ; and |, with git -C', 'cd x && git -C /r push origin demo/01-x || true; echo | gh pr create --fill',
        ['git -C /r push origin demo/01-x', 'gh pr create --fill']],
      ['trimmed to 200 characters', `  ${long}  `, [long.slice(0, 200)]],
      ['quoted in a commit message', 'git commit -qm "then gh pr create and git push"', undefined],
      ['git stash push', 'git stash push -m wip', undefined],
    ];
    for (const [what, command, acts] of cases)
      await t.test(what, () => {
        fs.rmSync(path.join(dir, '.git/flow-log'), { recursive: true, force: true });
        assert.equal(bashRan(dir, command).status, 0);
        assert.deepEqual(logOf(dir)[0].acts, acts);
      });
  });

  test('a Bash command logs the spec and plan files it names, on any line, once each', async t => {
    const root = scratch(t), dir = repo(path.join(root, 'r'));
    const rows = [
      ['a name on a later line', "git add -A\nprintf 'plans/spec-demo.md\\n' >> .git/info/exclude", ['spec-demo.md']],
      ['plan and spec on one line, each once', 'cat plans/slices-demo.md plans/spec-demo.md && head "plans/slices-demo.md"', ['slices-demo.md', 'spec-demo.md']],
    ];
    for (const [what, command, files] of rows)
      await t.test(what, () => {
        assert.equal(bashRan(dir, command).status, 0);
        assert.deepEqual(logOf(dir).at(-1).files, files);
      });
  });

  test('a commit command that made no commit after a reset logs its line, without commits', t => {
    const root = scratch(t), dir = repo(path.join(root, 'r'), 'demo/01-x');
    git(dir, 'reset', '-q', '--soft', 'main');
    assert.equal(bashRan(dir, 'git reset --soft main && git commit -qm x').status, 0);
    assert.deepEqual(logOf(dir).map(({ t, ...rest }) => rest), [{ v: 1, event: 'PostToolUse', session: 's', branch: 'demo/01-x', tool: 'Bash', command: 'git reset --soft main && git commit -qm x' }]);
  });

  test('a commit command with no commit run to read still logs its line, without commits', t => {
    const root = scratch(t), unborn = path.join(root, 'unborn'), expired = repo(path.join(root, 'expired'));
    fs.mkdirSync(unborn); git(unborn, 'init', '-q', '-b', 'main');
    git(expired, 'reflog', 'expire', '--expire=now', '--all');
    for (const dir of [unborn, expired]) {
      assert.equal(bashRan(dir, 'git commit -qm x').status, 0);
      assert.deepEqual(logOf(dir).map(({ t, ...rest }) => rest), [{ v: 1, event: 'PostToolUse', session: 's', branch: 'main', tool: 'Bash', command: 'git commit -qm x' }], dir);
    }
  });

  test('the hook keeps source on SessionStart lines', t => {
    const root = scratch(t), dir = repo(path.join(root, 'r'), 'demo/01-x');
    for (const payload of [{ hook_event_name: 'SessionStart', source: 'resume' }, { hook_event_name: 'SessionStart', source: 'compact' },
      { hook_event_name: 'Stop', source: 'resume' }])
      assert.equal(hook({ session_id: 's', cwd: dir, ...payload }).status, 0);
    assert.deepEqual(logOf(dir).map(line => [line.event, line.source]), [['SessionStart', 'resume'], ['SessionStart', 'compact'], ['Stop', undefined]]);
  });

  test("a Stop without the last message in its payload logs the transcript's last assistant text, and nothing when it can't be read", t => {
    const root = scratch(t), dir = repo(path.join(root, 'r'), 'demo/01-x'), transcript = path.join(root, 'transcript.jsonl');
    const said = (type, content) => JSON.stringify({ type, message: { role: type, content } });
    fs.writeFileSync(transcript, [said('assistant', [{ type: 'text', text: 'earlier' }]), said('user', 'go'),
      said('assistant', [{ type: 'text', text: 'Agree to the design?' }, { type: 'tool_use', name: 'Bash', input: {} }]), said('user', [{ type: 'tool_result', content: 'ok' }]), ''].join('\n'));
    for (const transcript_path of [transcript, path.join(root, 'missing.jsonl')]) {
      const r = hook({ hook_event_name: 'Stop', session_id: 's', cwd: dir, transcript_path });
      assert.deepEqual([r.status, r.stdout], [0, ''], r.stderr);
    }
    assert.deepEqual(logOf(dir).map(line => line.last_message), ['Agree to the design?', undefined]);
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
    { name: 'with nothing selected, it installs every skill and the flow hook', args: [], linksSkills: true, installsHook: true },
    { name: '--skills installs every skill and leaves the flow hook out', args: ['--skills'], linksSkills: true, installsHook: false },
    { name: '--hooks alone installs only the flow hook', args: ['--hooks'], linksSkills: false, installsHook: true },
    { name: 'naming skills leaves the flow hook out', args: ['grill-me'], linksSkills: true, installsHook: false },
    { name: 'naming skills with --hooks installs both', args: ['--hooks', 'grill-me'], linksSkills: true, installsHook: true },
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
  for (const { name, node, says } of [
    { name: 'a node that cannot run, such as a broken version-manager shim, skips the hook with its error',
      node: `#!/bin/sh\necho 'mise ERROR no version set for node' >&2\nexit 1\n`, says: /skip {2}flow hook — node on PATH \(.*\) does not run: mise ERROR no version set for node/ },
    { name: 'a node older than 18 skips the hook and names its version',
      node: `#!/bin/sh\ncase "$1" in --version) echo v16.20.0 ;; *) exit 3 ;; esac\n`, says: /skip {2}flow hook — node v16\.20\.0 is older than 18/ },
  ]) {
    test(name, t => {
      const root = scratch(t), home = path.join(root, 'home'), bin = path.join(root, 'bin'), skills = path.join(root, 'skills');
      fs.mkdirSync(home);
      fs.mkdirSync(bin);
      fs.writeFileSync(path.join(bin, 'node'), node, { mode: 0o755 });
      const r = run(INSTALLER, ['--target', skills, '--hooks', 'grill-me'], { cwd: root, more: { HOME: home, PATH: `${bin}:${process.env.PATH}` } });
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stdout, says);
      assert.equal(fs.existsSync(path.join(home, '.claude/settings.json')), false);
      assert.equal(fs.existsSync(path.join(skills, 'grill-me')), true);
    });
  }
  test('without the claude CLI, the hook installs and the installer says the report will leave prompts unjudged', t => {
    const root = scratch(t), home = path.join(root, 'home'), bin = path.join(root, 'bin');
    fs.mkdirSync(home);
    fs.mkdirSync(bin);
    for (const tool of ['bash', 'node', 'git', 'dirname', 'cat', 'sed', 'awk', 'grep', 'ln', 'mkdir', 'readlink', 'printf'])
      { const found = spawnSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim(); if (found.startsWith('/')) fs.symlinkSync(found, path.join(bin, tool)); }
    const r = run(INSTALLER, ['--hooks'], { cwd: root, more: { HOME: home, PATH: bin } });
    assert.equal(r.status, 0, r.stderr);
    assertFlowHookAdded(JSON.parse(fs.readFileSync(path.join(home, '.claude/settings.json'), 'utf8')));
    assert.match(r.stdout, /note {2}claude CLI not found on PATH — flow-report will leave interventions and cycles unjudged/);
  });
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
