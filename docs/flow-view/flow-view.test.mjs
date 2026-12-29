// The real launcher in a throwaway repo, and the real page script with a small fake document.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { describe } from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const TOOL = path.dirname(fileURLToPath(import.meta.url));

async function until(read, what) {
  const end = performance.now() + 120000;                     // only ever stops a hung test
  for (;;) {
    const value = read();
    if (value) return value;
    if (performance.now() > end) throw new Error(`waited two minutes for ${what}`);
    await new Promise(r => setTimeout(r, 20));
  }
}

const readOr = (file, fallback) => { try { return fs.readFileSync(file, 'utf8'); } catch { return fallback; } };
const isRunning = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const startedBy = pid => spawnSync('pgrep', ['-P', `${pid}`], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map(Number);

// ---------- the launcher ----------
const ORIGIN = 'https://github.com/o-1/r.e_p', OTHER_REPO = 'https://github.com/o-1/other.git';
const pull = (number, headRefName, more) => ({ number, url: `${ORIGIN}/pull/${number}`, isCrossRepository: false, headRefName, state: 'OPEN', ...more });

// The modes of the fake `gh` below in which it never exits: a tick is settled with it still running.
const NEVER_EXITS = ['hang', 'hang, leaving a child that prints late', 'hang once it has answered'];

// Runs as `gh`, not here: answers the query as GitHub does, from the slices' GitHub PRs, and rejects one GitHub would reject.
function fakeGh(require) {
  const fs = require('node:fs'), root = require('node:path').dirname(__dirname);
  const { does, takes, pulls } = JSON.parse(fs.readFileSync(root + '/github.json', 'utf8'));
  fs.writeFileSync(root + '/call', JSON.stringify({ at: +fs.readFileSync(root + '/now', 'utf8'), does, args: process.argv.slice(2) }));
  fs.renameSync(root + '/call', root + '/calls/' + process.pid);
  if (takes) require('node:child_process').execFileSync('sleep', [`${takes}`]);
  if (does === 'hang, leaving a child that prints late') require('node:child_process').spawn('sh', ['-c', `
    PATH="\${PATH#*:}"
    while [ -d calls ] && [ ! -e print-late ]; do sleep 0.1; done
    [ -d calls ] || exit; printf '{"data":{"repository":{}}}'; : > printed-late`], { cwd: root, stdio: ['ignore', 'inherit', 'ignore'] });
  if (['hang', 'hang, leaving a child that prints late'].includes(does)) return setInterval(() => {}, 60000);
  if (does === 'fail') { console.error('error connecting to api.github.com'); process.exitCode = 1; return; }
  if (does === 'say it is logged out') { console.error('To get started with GitHub CLI, please run:  gh auth login'); process.exitCode = 4; return; }
  if (does === 'print nothing') return;
  if (does === 'print garbage') return console.log('<html>');
  if (does === 'find no repository') return console.log('{"data":{"repository":null}}');

  const reject = why => { throw new Error(why); };
  function parse(query) {
    const tokens = query.match(/"(?:[^"\\]|\\.)*"|\w+|[^\s,]/g);
    const take = wanted => wanted.test(tokens[0] ?? '') ? tokens.shift() : reject(`unexpected ${tokens[0] ?? 'end of query'}`);
    const name = () => take(/^\w+$/);
    const list = (open, item, close) => {
      const items = [];
      take(open);
      do items.push(item()); while (!close.test(tokens[0] ?? ''));
      take(close);
      return items;
    };
    const value = () => tokens[0] === '{' ? Object.fromEntries(list(/^{$/, pair, /^}$/))
      : tokens[0] === '[' ? list(/^\[$/, value, /^]$/)
      : tokens[0]?.startsWith('"') || /^(true|false)$/.test(tokens[0]) ? JSON.parse(tokens.shift()) : name();
    const pair = () => { const key = name(); take(/^:$/); return [key, value()]; };
    const field = () => {
      const alias = name();
      const called = tokens[0] === ':' ? (take(/^:$/), name()) : alias;
      const args = tokens[0] === '(' ? Object.fromEntries(list(/^\($/, pair, /^\)$/)) : {};
      return { alias, called, args, fields: tokens[0] === '{' ? fieldsIn() : null };
    };
    const fieldsIn = () => list(/^{$/, field, /^}$/);
    take(/^query$/);
    const fields = fieldsIn();
    return tokens.length ? reject(`unexpected ${tokens[0]}`) : fields;
  }
  function select(fields, from) {
    const selected = {};
    for (const { alias, called, args, fields: inner } of fields) {
      if (!(called in from)) reject(`no field ${called}`);
      if (alias in selected) reject(`${alias} selected twice`);
      const value = typeof from[called] === 'function' ? from[called](args) : from[called];
      if ((typeof value === 'object' && value !== null) !== !!inner) reject(`wrong selection on ${called}`);
      selected[alias] = !inner ? value : Array.isArray(value) ? value.map(v => select(inner, v)) : select(inner, value);
    }
    return selected;
  }
  function pullRequests({ headRefName, states, first, orderBy = { field: 'CREATED_AT', direction: 'ASC' }, ...others }) {
    if (!(first >= 1 && first <= 100)) reject('first must be 1 to 100');
    if (orderBy.field !== 'CREATED_AT' || Object.keys(others).length) reject('not something this fake knows');
    const oldestFirst = pulls.filter(p => p.headRefName === headRefName && (!states || [states].flat().includes(p.state))).sort((a, b) => a.number - b.number);
    return { nodes: (orderBy.direction === 'DESC' ? oldestFirst.reverse() : oldestFirst).slice(0, first).map(asNode) };
  }
  // A PR as GitHub answers for it: `reviews`, each reviewer's latest approving or changes-requesting one, newest last; `writer` when they can push to the repo.
  function asNode({ reviews = [], reviewDecision = null, ...pr }) {
    function latestOpinionatedReviews({ first, writersOnly = false, ...others }) {
      if (!(first >= 1 && first <= 100)) reject('first must be 1 to 100');
      if (![true, false].includes(writersOnly) || Object.keys(others).length) reject('not something this fake knows');
      return { nodes: reviews.filter(review => review.writer || !writersOnly).slice(0, first) };
    }
    return { ...pr, reviewDecision, latestOpinionatedReviews };
  }

  let answer;
  try { answer = { data: select(parse(process.argv.find(arg => arg.startsWith('query=')).slice('query='.length)), { repository: () => ({ pullRequests }) }) }; }
  catch (e) { answer = { errors: [{ message: e.message }] }; process.exitCode = 1; }
  if (does === 'answer in part') { answer.data.repository.b1 = null; process.exitCode = 1; }
  const json = JSON.stringify(answer);
  if (does === 'break off halfway') { process.stdout.write(json.slice(0, json.length / 2)); process.exitCode = 1; return; }
  console.log(process.env.CLICOLOR_FORCE || process.env.GH_FORCE_TTY ? `\x1b[1;37m${json}\x1b[m` : json);
  if (does === 'hang once it has answered') setInterval(() => {}, 60000);
}

// Time in a worktree stands still until the test moves it on. These run as `sleep`, which ends when the test says so, and as `date`, which the test can set back.
const START = 2e9;
const fakeSleep = root => `#!/bin/sh
PATH='${process.env.PATH}' nap='${root}/naps/'$$
mkfifo "$nap.end" && echo "{\\"seconds\\":$1,\\"parent\\":$PPID,\\"end\\":$(($(cat '${root}/now') + $1))}" > "$nap.new" && mv "$nap.new" "$nap.json"
read _ < "$nap.end"
exit 0
`;
const fakeDate = root => `#!/bin/sh
PATH='${process.env.PATH}'
if [ "$*" = +%s ]; then echo $(($(cat '${root}/now') - $(cat '${root}/behind'))); else exec date "$@"; fi
`;

// Moves one worktree's time, and with it its flow-view, on from tick to tick.
// Of sleeps over in the same second the tick's is the last, or with `tickFirst` the first: the others are then found over a tick later.
function fakeTime({ root, interval, tickFirst, install, loopPid, lookups }) {
  const naps = path.join(root, 'naps');
  let now;
  const setNow = time => { now = time; fs.writeFileSync(path.join(root, 'now'), `${now}\n`); };
  const asleep = () => fs.readdirSync(naps).filter(name => name.endsWith('.json')).map(name => ({ pid: parseInt(name), ...JSON.parse(fs.readFileSync(path.join(naps, name), 'utf8')) }))
    .filter(nap => isRunning(nap.pid));
  const betweenTicks = () => until(() => {                    // the loop sleeps, and all it started is asleep or waiting for a sleep too, done or hung
    const loop = loopPid(), sleeping = asleep(), tick = sleeping.find(nap => nap.parent === loop && nap.seconds === interval);
    if (!isRunning(loop)) throw new Error('flow-view ended by itself');
    if (!tick) return null;
    const settled = new Set([...sleeping.flatMap(nap => [nap.pid, nap.parent]), ...lookups().filter(call => NEVER_EXITS.includes(call.does)).map(call => call.pid)]);
    return startedBy(loop).every(pid => settled.has(pid)) && tick;
  }, 'flow-view to finish its tick');
  const wake = async nap => {
    await until(() => {
      try { fs.closeSync(fs.openSync(path.join(naps, `${nap.pid}.end`), fs.constants.O_WRONLY | fs.constants.O_NONBLOCK)); return true; }
      catch (e) { if (e.code === 'ENXIO') return !isRunning(nap.pid); throw e; }   // not reading yet
    }, 'a sleep to listen');
    await until(() => !isRunning(nap.pid), 'a sleep to end');
  };
  const endTick = async () => {                               // and, in order, every sleep over by then
    const tick = await betweenTicks();
    for (const nap of asleep().filter(nap => nap.pid !== tick.pid && (nap.end < tick.end || nap.end === tick.end && !tickFirst)).sort((a, b) => a.end - b.end)) {
      setNow(nap.end);
      await wake(nap);
      await betweenTicks();                                   // what waited for it goes on
    }
    setNow(tick.end);
    await wake(tick);
  };
  const writes = async count => { for (let i = 0; i < count; i++) { await endTick(); await betweenTicks(); } };
  const writesUntil = async (done, what) => {
    for (let i = 0; !done(); i++) {
      if (i === 200) throw new Error(`${i} writes without ${what}`);
      await writes(1);
    }
  };
  const endTickOf = async loop => { for (const nap of asleep().filter(nap => nap.parent === loop && nap.seconds === interval)) await wake(nap); };

  fs.mkdirSync(naps);
  install('sleep', fakeSleep(root));
  install('date', fakeDate(root));
  const setDateBack = seconds => fs.writeFileSync(path.join(root, 'behind'), `${seconds}\n`);
  setDateBack(0);
  setNow(START);
  return { now: () => now, setDateBack, asleep, betweenTicks, endTickOf, writes, writesUntil };
}

// A repo on plan `demo`: 01 and 02 approved, 03 being built, 04 with no branch yet.
function worktree(t, { branches = ['demo/01-first', 'demo/02-second', 'demo/03-third'], plan = PLAN, origin = ORIGIN, github: atFirst = {}, interval = 3, tickFirst = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-view-test-'));
  const repo = path.join(root, 'repo'), bin = path.join(root, 'bin'), calls = path.join(root, 'calls'), view = path.join(repo, '.git/flow-view');
  for (const dir of [repo, bin, calls]) fs.mkdirSync(dir);
  const env = {
    PATH: `${bin}:${process.env.PATH}`, HOME: root, XDG_CACHE_HOME: path.join(root, 'cache'), LANG: 'C.UTF-8', FLOW_VIEW_INTERVAL: `${interval}`,
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
  };
  const run = (cmd, ...args) => {
    const r = spawnSync(cmd, args, { cwd: repo, env, encoding: 'utf8' });
    assert.equal(r.status, 0, `${cmd} ${args.join(' ')}: ${r.error ?? r.stderr}`);
    return r.stdout;
  };
  const git = (...args) => run('git', ...args);
  const install = (name, script) => fs.writeFileSync(path.join(bin, name), script, { mode: 0o755 });
  const commit = subject => git('commit', '-q', '--allow-empty', '-m', subject);
  const cut = branch => { git('checkout', '-q', '-b', branch); commit(`begin ${branch}`); };
  const github = now => {                                     // what GitHub has from now on, and what `gh` does
    fs.writeFileSync(path.join(root, 'github.next'), JSON.stringify({ does: 'answer', pulls: [], ...now }));
    fs.renameSync(path.join(root, 'github.next'), path.join(root, 'github.json'));
  };
  const loopPid = () => +readOr(path.join(view, 'pid'), 0);
  const lookups = () => fs.readdirSync(calls).map(pid => ({ pid: +pid, ...JSON.parse(fs.readFileSync(path.join(calls, pid), 'utf8')) })).sort((a, b) => a.at - b.at);

  const { now, setDateBack, asleep, betweenTicks, endTickOf, writes, writesUntil } = fakeTime({ root, interval, tickFirst, install, loopPid, lookups });

  const stop = async () => {
    const pid = loopPid();
    run(path.join(TOOL, 'flow-view'), 'stop');
    if (!pid) return;
    await endTickOf(pid);
    await until(() => !isRunning(pid), 'the loop to end');
  };
  t.after(async () => {
    try { if (isRunning(loopPid() || NaN)) { await betweenTicks(); await stop(); } }
    finally {
      for (const { pid } of [...lookups(), ...asleep()]) try { process.kill(pid); } catch { /* gone */ }
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  install('cmux', '#!/bin/sh\n');
  install('gh', `#!${process.execPath}\n(${fakeGh})(require);\n`);
  github(atFirst);
  git('init', '-q', '-b', 'main');
  if (origin) git('remote', 'add', 'origin', origin);
  commit('base');
  branches.forEach(cut);
  fs.mkdirSync(path.join(repo, '.agent-plans'));
  fs.mkdirSync(path.join(repo, 'plans'));                     // the project's own, which flow-view leaves alone
  if (plan) fs.writeFileSync(path.join(repo, '.agent-plans/slices-demo.md'), plan);

  const dataFile = path.join(view, 'data.js');
  return {
    root, view, env, git, commit, cut, github, loopPid, stop, writes, writesUntil, lookups, now, setDateBack,
    running: () => startedBy(loopPid()),
    start: async () => {
      const older = loopPid();
      run(path.join(TOOL, 'flow-view'));
      await until(() => ![0, older].includes(loopPid()), 'flow-view to start');
      await betweenTicks();
    },
    lookup: () => until(() => lookups()[0], 'flow-view to ask GitHub'),
    lookupsAfter: count => writesUntil(() => lookups().length > count, `lookup ${count + 1}`),
    answer: () => writesUntil(() => /"github":"[^"]/.test(fs.readFileSync(dataFile, 'utf8')), "GitHub's answer in the page's data"),
    data: () => fs.readFileSync(dataFile, 'utf8'),
  };
}

const slice = (nn, name) => `### ${nn} — ${name}\n- **Behavior**: The ${name} thing works.\n- **Depends on**: none\n- **Advances**: AC1\n`;
const NAMES = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth'];
const planOf = (count, slug = 'demo') => `# Slice Plan\n
- **Feature slug**: ${slug}\n- **Status**: agreed\n- **Spec**: none\n
## Acceptance Criteria\n\n- AC1 — It works (user)\n
## PRs\n\n${NAMES.slice(0, count).map((name, i) => slice(`0${i + 1}`, name)).join('\n')}`;
const PLAN = planOf(4);

// ---------- the page ----------
function openPage(now = () => START) {
  const elements = {}, seen = { renders: 0, html: '', scrolled: [], blocks: [] };
  const element = () => ({ classList: { toggle() {}, add() {} } });
  const app = {
    set innerHTML(html) { seen.html = html; seen.renders++; tabs = null; },
    querySelectorAll: () => tabs ??= [...seen.html.matchAll(/<\w+ class="(step|tab)\b[^"]*"([^>]*)>([^<]*)/g)]   // [data-tab]: the flow chart's steps and the tab buttons
      .map(([, kind, attrs, text]) => ({ kind, text, dataset: Object.fromEntries([...attrs.matchAll(/data-(tab|card)="(\w+)"/g)].map(([, k, v]) => [k, v])) }))
      .filter(e => e.dataset.tab),
  };
  let tabs, script, readsEvery = Infinity;
  const context = vm.createContext({
    TextDecoder, Uint8Array, atob, setInterval(run, ms) { readsEvery = Math.min(readsEvery, ms / 1000); }, Date: class extends Date { static now() { return now() * 1000; } },
    document: {
      querySelector: selector => selector === '#app' ? app : elements[selector] ??= element(),
      getElementById: id => {                                 // scrolling to an element shows the slice card it starts
        const at = seen.html.indexOf(` id="${id}"`);
        return at < 0 ? null : { scrollIntoView: options => { seen.scrolled.push(seen.html.slice(at).match(/<h3>(PR \d+) /)[1]); seen.blocks.push(options?.block); } };
      },
      createElement: () => ({}),
      head: { appendChild: s => { script = s; } },
    },
  });
  context.window = context;
  vm.runInContext(fs.readFileSync(path.join(TOOL, 'flow-view.html'), 'utf8').match(/<script>(.*)<\/script>/s)[1], context);
  const tab = name => { app.querySelectorAll().find(e => e.dataset.tab === name).onclick(); return seen.html; };
  const press = (kind, text) => app.querySelectorAll().find(e => e.kind === kind && e.text.startsWith(text)).onclick();
  return {
    load: dataJs => { vm.runInContext(dataJs, context); script.onload(); },
    card: nn => tab('plan').split('<div class="pr ').find(card => card.includes(`<h3>PR ${nn} `)),
    currentSlice: () => tab('slice').split('<div id="pane">')[1],
    header: () => elements['#readAt'].textContent,
    renders: () => seen.renders,
    click: nn => press('step', `PR ${nn} `),                  // a slice in the flow chart
    step: name => press('step', name),                        // the flow chart's "Spec" or "Plan"
    tabButton: name => press('tab', name),
    pick: i => elements['#feature'].onchange({ target: { value: `${i}` } }),   // a feature in the dropdown
    tabOn: () => seen.html.match(/<button class="tab on"[^>]*>([^<]*)/)[1],
    tabs: () => app.querySelectorAll().filter(e => e.kind === 'tab').map(e => e.text),
    flowCard: () => {                                         // the card above the tabs: the flow chart and its lines
      const [card, tabBar] = seen.html.split('<div class="tabs">');
      assert.ok(tabBar, 'the page rendered no tabs bar');
      return card;
    },
    spec: () => Object.fromEntries([...tab('spec').matchAll(/<tr><td><b>(\w+)<\/b><\/td>.*?<span class="chip [^"]*">([^<]*)<\/span>/gs)].map(([, id, label]) => [id, label])),   // each criterion's status
    scrolledTo: () => [...seen.scrolled],                     // the slice cards scrolled to, in order
    landedAt: () => [...seen.blocks],                         // where each card landed in the window: scrollIntoView's block
    readsEvery,                                               // seconds, its shortest timer
  };
}

const links = html => [...html.matchAll(/<a href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(([, href, text]) => ({ text, href }));
const CLOSED = { state: 'CLOSED' }, MERGED = { state: 'MERGED' }, CLOSED_MARK = ' (closed)';
const linkTo = (number, mark = '') => ({ text: `GitHub PR #${number}${mark}`, href: `${ORIGIN}/pull/${number}` });

const statusChip = card => card.match(/<h3>PR \d+ · [^<]* <span class="chip ([^"]*)">([^<]*)<\/span>/).slice(1);
const base64 = text => Buffer.from(text).toString('base64');
const gitLine = (nn, name, code, remote = 'none') => code === 'none'
  ? ['pr', 'demo', nn, '', 'none', '', 'none', 0, 0, '', 0, 0, 'none', 0].join('\t')   // what flow-status sends for a slice with no branch
  : ['pr', 'demo', nn, `demo/${nn}-${name}`, code, '', remote, 1, 1, 'a commit', 0, 0, 'none', 0].join('\t');
const STATUS = ['meta\tmain\tdemo/02-second', gitLine('01', 'first', 'approved'), gitLine('02', 'second', 'building')].join('\n');
const pageData = ({ status = STATUS, ...more } = {}) => `window.FLOW_DATA=${JSON.stringify({
  t: START, worktree: 'wt', plans: '.agent-plans', git: base64(status),
  files: { 'slices-demo.md': { m: 1000, b: base64(PLAN) } }, ...more,
})};`;

test("each slice's card shows where git says the slice stands", async t => {
  const wt = worktree(t), page = openPage(wt.now);
  await wt.start();
  page.load(wt.data());
  assert.deepEqual(statusChip(page.card('01')), ['done', 'approved']);
  assert.deepEqual(statusChip(page.card('03')), ['now', 'building — 1 commits']);
  assert.match(page.header(), /^live · \.agent-plans$/);
});

test("a slice being built by slice-tdd shows its state file's phase, not a commit's", () => {
  const page = openPage();
  const building = gitLine('02', 'second', 'building').split('\t');
  building[5] = 'DESIGN';
  page.load(pageData({ status: ['meta\tmain\tdemo/02-second', gitLine('01', 'first', 'approved'), building.join('\t')].join('\n') }));
  assert.deepEqual(statusChip(page.card('02')), ['now', 'building — DESIGN']);
});

test("the current slice's tab shows its name and behavior", () => {
  const page = openPage();
  page.load(pageData());
  assert.match(page.currentSlice(), /PR 02 · second/);
  assert.match(page.currentSlice(), /The second thing works\./);
});

test('clicking a slice other than the current one in the flow chart opens the Slices tab', () => {
  const page = openPage();
  page.load(pageData());
  assert.equal(page.tabOn(), 'PR 02 now', 'the page opens on the current slice');
  page.click('04');
  assert.equal(page.tabOn(), 'Slices', 'a slice not started yet');
  page.tabButton('PR 02 now');
  page.click('01');
  assert.equal(page.tabOn(), 'Slices', 'an approved slice');
});

const nineSlices = (more = {}) => ({ files: { 'slices-demo.md': { m: 1000, b: base64(planOf(9)) }, ...more } });

test('clicking a slice in the flow chart opens the Slices tab scrolled to its card, once', () => {
  const page = openPage();
  page.load(pageData(nineSlices()));
  page.click('07');
  assert.equal(page.tabOn(), 'Slices');
  assert.deepEqual(page.scrolledTo(), ['PR 07']);
  page.click('01');
  assert.deepEqual(page.scrolledTo(), ['PR 07', 'PR 01']);
  assert.deepEqual(page.landedAt(), ['start', 'start'], 'each card at the top of the window');
});

test("nothing but a slice's click scrolls the page", () => {
  const page = openPage();
  const other = { 'slices-other.md': { m: 1000, b: base64(planOf(4, 'other')) } };
  page.load(pageData(nineSlices(other)));
  page.click('07');
  page.load(pageData({ status: STATUS.replace('building', 'squashed'), ...nineSlices(other) }));
  assert.match(page.card('02'), /squashed — your review/, 'the data change rendered');
  page.step('Plan');
  page.tabButton('Slices');
  page.pick(1);
  page.pick(0);
  assert.deepEqual(page.scrolledTo(), ['PR 07']);
});

test('clicking the current slice in the flow chart opens its own tab, without a scroll', () => {
  const page = openPage();
  page.load(pageData(nineSlices()));
  page.tabButton('Slices');
  page.click('02');
  assert.equal(page.tabOn(), 'PR 02 now');
  assert.deepEqual(page.scrolledTo(), []);
});

test('the page re-renders when a status changes, and only then', () => {
  const page = openPage();
  page.load(pageData());
  const first = page.renders();
  page.load(pageData());
  assert.equal(page.renders(), first, 'the same data again');
  page.load(pageData({ status: STATUS.replace('building', 'squashed') }));
  assert.equal(page.renders(), first + 1, 'a new status');
  assert.match(page.card('02'), /squashed — your review/);
});

// ---------- slices with no branch ----------
const NOT_STARTED = ['todo', 'not started'];
const nowSteps = html => [...html.matchAll(/<span class="step (?:now|you)"[^>]*>PR (\d+) /g)].map(([, nn]) => nn);
// 5 slices, AC2 advanced only by 05: 01 approved, 02 squashed and pushed, 03 as given, 04 and 05 with no branch
const FIVE = planOf(5).replace('- AC1 — It works (user)\n', '- AC1 — It works (user)\n- AC2 — It also works (user)\n').replace(/(### 05 [^]*?\*\*Advances\*\*: )AC1/, '$1AC2');
const noBranchAfter = (third, remote = 'none') => pageData({
  status: ['meta\tmain\tdemo/03-third', gitLine('01', 'first', 'approved', 'sync'), gitLine('02', 'second', 'squashed', 'sync'),
    gitLine('03', 'third', third, remote), gitLine('04', 'fourth', 'none'), gitLine('05', 'fifth', 'none')].join('\n'),
  files: { 'slices-demo.md': { m: 1000, b: base64(FIVE) } },
});

test("a slice whose branch hasn't been cut reads not started and is never the current slice", async t => {
  const wt = worktree(t, { branches: ['demo/01-first', 'demo/02-second'] }), page = openPage(wt.now);
  wt.git('reset', '-q', '--soft', 'demo/01-first');
  wt.commit('second slice, squashed');
  wt.git('update-ref', 'refs/remotes/origin/demo/02-second', 'demo/02-second');   // pushed, without a remote
  await wt.start();
  page.load(wt.data());
  assert.equal(page.tabOn(), 'Slices');
  assert.deepEqual(page.tabs(), ['Spec', 'Slices', 'Current PR', 'Regressions', 'Ledger']);
  assert.deepEqual(nowSteps(page.flowCard()), []);
  assert.match(page.flowCard(), /<div class="sub"><div class="label">No PR in progress\.<\/div><\/div>/);
  assert.doesNotMatch(page.flowCard(), /PR \d+ now|Your turn/);
  assert.deepEqual(statusChip(page.card('02')), ['done', 'squashed · pushed'], 'the fixture squashed and pushed 02');
  assert.deepEqual(statusChip(page.card('03')), NOT_STARTED);
  assert.deepEqual(statusChip(page.card('04')), NOT_STARTED);
});

test('slices with no branch read not started on their cards, with nothing about building or commits', () => {
  const page = openPage();
  page.load(noBranchAfter('building'));
  for (const nn of ['04', '05']) {
    assert.deepEqual(statusChip(page.card(nn)), NOT_STARTED, `PR ${nn}`);
    assert.doesNotMatch(page.card(nn), /building|commits/, `PR ${nn}`);
  }
});

test('the flow card says no PR is in progress only when git shows a plan with nothing being built and nothing waiting on you', () => {
  const allApproved = ['meta\tmain\tdemo/05-fifth', ...NAMES.slice(0, 5).map((name, i) => gitLine(`0${i + 1}`, name, 'approved'))].join('\n');
  const cases = {
    'every slice past its boundary': pageData({ status: allApproved, files: { 'slices-demo.md': { m: 1000, b: base64(FIVE) } } }),
    'a plan not yet agreed': noBranchAfter('squashed', 'sync').replace(base64(FIVE), base64(FIVE.replace('agreed', 'draft'))),
    'a spec with no plan': pageData({ files: { 'spec-demo.md': { m: 1000, b: base64('# Feature Spec: Demo\n\n- **Status**: draft\n') } } }),
    'no git data': noBranchAfter('squashed', 'sync').replace(/"git":"[^"]*"/, '"git":""'),
  };
  for (const [what, data] of Object.entries(cases)) {
    const page = openPage();
    page.load(data);
    assert.doesNotMatch(page.flowCard(), /No PR in progress/, what);
  }
});

test('the slice being built stays the current one when later slices have no branch', () => {
  const page = openPage();
  page.load(noBranchAfter('building'));
  assert.equal(page.tabOn(), 'PR 03 now');
  assert.deepEqual(nowSteps(page.flowCard()), ['03']);
});

test('a criterion only slices with no branch advance reads planned', () => {
  const page = openPage();
  page.load(noBranchAfter('building'));
  assert.deepEqual(page.spec(), { AC1: 'building — PR 03', AC2: 'planned — PR 05' });
});

const answer = (...slices) => ({ github: base64(JSON.stringify({ data: { repository: Object.fromEntries(slices.map((nodes, i) => [`b${i}`, { nodes }])) } })) });

async function linkedPage(wt) {
  const page = openPage(wt.now);
  await wt.start();
  await wt.answer();
  page.load(wt.data());
  return page;
}

test("a slice links to its branch's GitHub PR", async t => {
  const wt = worktree(t, { github: { pulls: [pull(41, 'demo/01-first'), pull(43, 'demo/03-third')] } });
  const page = await linkedPage(wt);
  assert.deepEqual(links(page.card('01')), [linkTo(41)]);
  assert.deepEqual(links(page.card('02')), []);
  assert.deepEqual(links(page.currentSlice()), [linkTo(43)]);
});

test("the link sits after the status on a slice's card, and in the current slice's tab", () => {
  const page = openPage();
  page.load(pageData(answer([pull(41, 'demo/01-first')], [pull(42, 'demo/02-second')])));
  assert.match(page.card('01'), new RegExp(`approved</span>\\s*<a href="${ORIGIN}/pull/41" target="_blank" rel="noopener">GitHub PR #41</a>`));
  assert.deepEqual(links(page.currentSlice()), [linkTo(42)]);
  assert.deepEqual(links(page.card('03')), []);
});

test('a slice GitHub gave no answer on has no link, and the others keep theirs', () => {
  const page = openPage();
  page.load(pageData(answer(null, [null, pull(42, 'demo/02-second')])));
  assert.deepEqual([links(page.card('01')), links(page.card('02'))], [[], [linkTo(42)]]);
});

const FORK = { isCrossRepository: true };
const QUOTED = 'demo/01-say"hi"';
for (const [name, { env, ...setup }, first, second] of [
  ['the newest of two', { github: { pulls: [pull(41, 'demo/01-first'), pull(45, 'demo/01-first')] } }, [linkTo(45)], []],
  ["not a fork's newer one", { github: { pulls: [pull(41, 'demo/01-first'), pull(45, 'demo/01-first', FORK)] } }, [linkTo(41)], []],
  ["not a fork's only one", { github: { pulls: [pull(45, 'demo/01-first', FORK), pull(42, 'demo/02-second')] } }, [], [linkTo(42)]],
  ['merged and closed ones', { github: { pulls: [pull(41, 'demo/01-first', MERGED), pull(42, 'demo/02-second', CLOSED)] } }, [linkTo(41)], [linkTo(42, CLOSED_MARK)]],
  ['the newest, marked closed, when all were closed without merging', { github: { pulls: [pull(42, 'demo/02-second', CLOSED), pull(46, 'demo/02-second', CLOSED)] } }, [], [linkTo(46, CLOSED_MARK)]],
  ['one whose branch has a quote in its name', { branches: [QUOTED], github: { pulls: [pull(41, QUOTED)] } }, [linkTo(41)], []],
  ['those in an answer GitHub could only give in part', { github: { does: 'answer in part', pulls: [pull(41, 'demo/01-first')] } }, [linkTo(41)], []],
  ['those in an answer gh was told to colour', { env: { CLICOLOR_FORCE: '1', GH_FORCE_TTY: '100' }, github: { pulls: [pull(41, 'demo/01-first')] } }, [linkTo(41)], []],
]) test(`slices link to: ${name}`, async t => {
  const wt = worktree(t, setup);
  Object.assign(wt.env, env);
  const page = await linkedPage(wt);
  assert.deepEqual([links(page.card('01')), links(page.card('02'))], [first, second]);
});

test('one request to github.com names every slice that has a branch', async t => {
  const wt = worktree(t);
  await wt.start();
  const { args } = await wt.lookup();
  await wt.writes(3);
  assert.equal(wt.lookups().length, 1);
  assert.deepEqual(args.slice(0, 4), ['api', '--hostname', 'github.com', 'graphql']);
  assert.deepEqual([...args.join(' ').matchAll(/headRefName:"([^"]*)"/g)].map(m => m[1]), ['demo/01-first', 'demo/02-second', 'demo/03-third']);
});

async function assertWorksWithoutLinks(wt) {
  const page = openPage(wt.now);
  await wt.writes(2);
  wt.commit('third slice goes on');
  await wt.writes(2);
  page.load(wt.data());
  assert.match(page.header(), /^live /);
  assert.match(page.card('03'), /building — 2 commits/);
  assert.deepEqual(['01', '02', '03'].flatMap(nn => links(page.card(nn))), []);
}

for (const does of ['fail', 'hang']) test(`the page works, without links, when gh ${does}s`, async t => {
  const wt = worktree(t, { github: { does } });
  await wt.start();
  await wt.lookup();
  await assertWorksWithoutLinks(wt);
});

test("the page works, without links, when gh isn't installed", async t => {
  const wt = worktree(t), bin = path.join(wt.root, 'no-gh');
  fs.mkdirSync(bin);
  for (const dir of wt.env.PATH.split(':').slice(1).filter(dir => fs.existsSync(dir)).reverse())
    for (const name of ['bash', 'git', 'date', 'base64', 'nohup', 'cat', 'tr', 'cut', 'sed', 'grep', 'head', 'basename', 'dirname', 'mkdir', 'cp', 'mv', 'rm', 'sleep', 'ps'])
      if (fs.existsSync(path.join(dir, name))) { fs.rmSync(path.join(bin, name), { force: true }); fs.symlinkSync(path.join(dir, name), path.join(bin, name)); }
  for (const name of ['sleep', 'date']) { fs.rmSync(path.join(bin, name)); fs.symlinkSync(path.join(wt.root, 'bin', name), path.join(bin, name)); }
  wt.env.PATH = bin;
  await wt.start();
  await assertWorksWithoutLinks(wt);
  const page = openPage(wt.now);
  page.load(wt.data());
  assert.deepEqual(aboutGithub(page), [UNCHECKED, UNCHECKED, '', '']);
});

for (const [name, text] of Object.entries({
  'no answer yet': '', 'half an answer': '{"data":{"repository":{"b0":{"nodes":[{"num', 'not JSON': '<html>', 'JSON null': 'null', 'an older list': '[]',
  'no repository': '{"data":{"repository":null}}', 'nodes that are no list': '{"data":{"repository":{"b0":{"nodes":7}}}}',
})) test(`the page renders without links on ${name}`, () => {
  const page = openPage();
  page.load(pageData({ github: base64(text) }));
  assert.match(page.header(), /^live /);
  assert.match(page.card('01'), /approved/);
  assert.deepEqual(links(page.card('01')), []);
});

test("the page re-renders when a link arrives, not when an answer that doesn't say which branches it is about has none", () => {
  const page = openPage();
  page.load(pageData({ github: '' }));
  const first = page.renders();
  page.load(pageData(answer([], [])));
  assert.equal(page.renders(), first, 'an answer with no GitHub PRs');
  page.load(pageData(answer([pull(41, 'demo/01-first')], [])));
  assert.equal(page.renders(), first + 1, 'an answer with one');
  assert.deepEqual(links(page.card('01')), [linkTo(41)]);
});

// ---------- the label of a squashed slice with no GitHub PR ----------
const NO_PR = 'no GitHub PR yet', UNCHECKED = "couldn't check GitHub";
const chips = html => [...html.matchAll(/<span class="chip[^"]*">([^<]*)<\/span>/g)].map(([, text]) => text);
const unmarked = text => text.endsWith(CLOSED_MARK) ? text.slice(0, -CLOSED_MARK.length) : text;
const shown = link => link.href === linkTo(unmarked(link.text).match(/^GitHub PR #(.*)$/)[1]).href ? link.text : `${link.text} at ${link.href}`;
// What each card says about GitHub: its link's text (with the address, if it isn't that PR's on ORIGIN), its message, or both joined by " + ", which no test expects.
const aboutGithub = page => ['01', '02', '03', '04'].map(nn => [...links(page.card(nn)).map(shown), ...chips(page.card(nn)).filter(text => [NO_PR, UNCHECKED].includes(text))].join(' + '));
const answerAbout = nodesByBranch => ({ ...answer(...Object.values(nodesByBranch)), asked: base64(Object.keys(nodesByBranch).join('\n')) });
const bothApproved = [gitLine('01', 'first', 'approved'), gitLine('02', 'second', 'approved')].join('\n');
const NONE_FOUND = answerAbout({ 'demo/01-first': [], 'demo/02-second': [] });

const FAILED = { github: '', asked: '', githubFailed: true };
const MESSAGES = [[NO_PR, 'you', NONE_FOUND], [UNCHECKED, 'todo', FAILED]];

for (const [message, chip, data] of MESSAGES) test(`"${message}" sits after the status on a squashed slice's card, in the ${chip} chip, and not in the current slice's tab`, () => {
  const page = openPage();
  page.load(pageData({ status: gitLine('01', 'first', 'squashed'), ...data }));
  assert.deepEqual(aboutGithub(page), [message, '', '', '']);
  assert.match(page.card('01'), new RegExp(`squashed — your review</span>\\s*<span class="chip ${chip}">${message}</span>`));
  assert.match(page.currentSlice(), /PR 01 · first/);
  assert.doesNotMatch(page.currentSlice(), new RegExp(message));
});

for (const [message, , data] of MESSAGES)
  for (const [code, expected] of Object.entries({ none: false, cut: false, building: false, squashed: true, approved: true, merged: false }))
    for (const remote of code === 'none' ? ['none'] : ['none', 'sync', 'differs']) test(`the card of a slice with status ${code} and remote ${remote} ${expected ? 'says' : "doesn't say"} "${message}"`, () => {
      const page = openPage();
      page.load(pageData({ status: [gitLine('01', 'first', code, remote), gitLine('02', 'second', 'approved')].join('\n'), ...data }));
      assert.deepEqual(aboutGithub(page), [expected ? message : '', message, '', '']);
    });

const forks = count => Array.from({ length: count }, (_, i) => pull(50 + i, 'demo/01-first', FORK));
for (const [name, nodes, first] of [
  ['it has none', [], NO_PR],
  ['it has one', [pull(41, 'demo/01-first')], 'GitHub PR #41'],
  ['it has one newer than a fork\'s', [pull(41, 'demo/01-first'), ...forks(1)], 'GitHub PR #41'],
  ['it has nine, all from forks', forks(9), NO_PR],
  ['it has ten or more, the newest ten from forks', forks(10), ''],
  ['nothing', null, ''],
  ['it has one it gives no details of', [null], ''],
  ["it has a fork's and one it gives no details of", [...forks(1), null], ''],
]) test(`slices say they have no GitHub PR when GitHub answers of the first that ${name}`, () => {
  const page = openPage();
  page.load(pageData({ status: bothApproved, ...answerAbout({ 'demo/02-second': [], 'demo/01-first': nodes }) }));
  assert.deepEqual(aboutGithub(page), [first, NO_PR, '', '']);
});

for (const [name, asked] of [['nothing is said about', undefined], ['none are named of', '']]) test(`no slice says it has no GitHub PR when ${name} the branches asked about`, () => {
  const page = openPage();
  page.load(pageData({ status: bothApproved, ...NONE_FOUND }));
  assert.deepEqual(aboutGithub(page), [NO_PR, NO_PR, '', '']);
  page.load(pageData({ status: bothApproved, ...NONE_FOUND, asked }));
  assert.deepEqual(aboutGithub(page), ['', '', '', '']);
});

for (const [name, nodes, first] of [
  ['only one, closed', [pull(41, 'demo/01-first', CLOSED)], 'GitHub PR #41 (closed)'],
  ['one merged and a newer one closed', [pull(45, 'demo/01-first', CLOSED), pull(41, 'demo/01-first', MERGED)], 'GitHub PR #41'],
  ['one open and an older one closed', [pull(43, 'demo/01-first'), pull(40, 'demo/01-first', CLOSED)], 'GitHub PR #43'],
  ['two, both closed', [pull(46, 'demo/01-first', CLOSED), pull(42, 'demo/01-first', CLOSED)], 'GitHub PR #46 (closed)'],
  ["only a fork's, closed", [pull(48, 'demo/01-first', { ...FORK, ...CLOSED })], NO_PR],
  ['one with no state, from before the closed mark', [pull(41, 'demo/01-first', { state: undefined })], 'GitHub PR #41'],
]) test(`slice 01 says what it links to when GitHub has: ${name}`, () => {
  const page = openPage();
  page.load(pageData({ status: bothApproved, ...answerAbout({ 'demo/01-first': nodes, 'demo/02-second': [] }) }));
  assert.deepEqual(aboutGithub(page), [first, NO_PR, '', '']);
});

test('the page re-renders once when a linked GitHub PR closes, and not when one is merged', () => {
  const page = openPage();
  const linked = more => pageData({ status: bothApproved, ...answerAbout({ 'demo/01-first': [pull(41, 'demo/01-first', more)], 'demo/02-second': [] }) });
  page.load(linked());
  const first = page.renders();
  page.load(linked(MERGED));
  assert.equal(page.renders(), first, 'merged');
  page.load(linked(CLOSED));
  assert.equal(page.renders(), first + 1, 'closed');
  assert.deepEqual(aboutGithub(page), ['GitHub PR #41 (closed)', NO_PR, '', '']);
});

test("a renamed branch doesn't take over the answer about its old name", () => {
  const page = openPage();
  page.load(pageData({ status: bothApproved.replace('demo/01-first', 'demo/01-renamed'), ...NONE_FOUND }));
  assert.deepEqual(aboutGithub(page), ['', NO_PR, '', '']);
});

test('the page re-renders once when GitHub answers that slices have no GitHub PR, not when it says so again', () => {
  const page = openPage();
  page.load(pageData({ status: bothApproved, github: '', asked: '' }));
  const first = page.renders();
  page.load(pageData({ status: bothApproved, ...NONE_FOUND }));
  assert.equal(page.renders(), first + 1, 'the first answer');
  page.load(pageData({ status: bothApproved, ...NONE_FOUND }));
  assert.equal(page.renders(), first + 1, 'the same answer again');
});

// ---------- the message of a squashed slice when GitHub can't be checked ----------
test("when GitHub can't be checked, a slice keeps the link found before and says nothing else", () => {
  const page = openPage();
  page.load(pageData({ status: bothApproved, ...answer([pull(41, 'demo/01-first')], []), asked: '', githubFailed: true }));
  assert.deepEqual(aboutGithub(page), ['GitHub PR #41', UNCHECKED, '', '']);
});

test("a closed link stays, and says nothing else, when GitHub can't be checked", () => {
  const page = openPage();
  page.load(pageData({ status: bothApproved, ...answer([pull(41, 'demo/01-first', CLOSED)], []), asked: '', githubFailed: true }));
  assert.deepEqual(aboutGithub(page), ['GitHub PR #41 (closed)', UNCHECKED, '', '']);
});

test("a failed lookup outweighs an earlier answer that slices have no GitHub PR", () => {
  const page = openPage();
  page.load(pageData({ status: bothApproved, ...NONE_FOUND, githubFailed: true }));
  assert.deepEqual(aboutGithub(page), [UNCHECKED, UNCHECKED, '', '']);
});

test('the page re-renders once when lookups start failing, not while they go on', () => {
  const page = openPage();
  const linkOnly = { status: bothApproved, ...answer([pull(41, 'demo/01-first')], []), asked: '' };
  page.load(pageData(linkOnly));
  const first = page.renders();
  page.load(pageData({ ...linkOnly, githubFailed: true }));
  assert.equal(page.renders(), first + 1, 'the first failed lookup');
  page.load(pageData({ ...linkOnly, githubFailed: true }));
  assert.equal(page.renders(), first + 1, 'another failed lookup');
  assert.deepEqual(aboutGithub(page), ['GitHub PR #41', UNCHECKED, '', '']);
});

test('a link only ever goes to github.com, with its address escaped', () => {
  const page = openPage();
  page.load(pageData(answer([pull(41, 'demo/01-first', { url: 'javascript:alert(1)//https://github.com/' })], [pull(42, 'demo/02-second', { url: `${ORIGIN}/pull/42"onclick="x` })])));
  assert.doesNotMatch(page.card('01'), /<a /);
  assert.deepEqual(links(page.card('02')), [{ text: 'GitHub PR #42', href: `${ORIGIN}/pull/42&quot;onclick=&quot;x` }]);
});

describe('which origins count as GitHub', { concurrency: true }, () => {
  for (const origin of [
    'https://github.com/o-1/r.e_p', 'https://github.com/o-1/r.e_p.git', 'https://github.com/o-1/r.e_p/', 'https://me:token@github.com/o-1/r.e_p.git',
    'git@github.com:o-1/r.e_p.git', 'ssh://git@github.com/o-1/r.e_p', 'ssh://git@github.com:22/o-1/r.e_p.git', 'ssh://git@ssh.github.com:443/o-1/r.e_p.git',
    'https://GitHub.com/o-1/r.e_p.git',
  ]) test(`origin ${origin} is asked about as o-1/r.e_p`, async t => {
    const wt = worktree(t, { origin });
    await wt.start();
    const { args } = await wt.lookup();
    assert.match(args.join(' '), /repository\(owner:"o-1",name:"r\.e_p"\)/);
  });

  for (const [name, setup] of [
    ['no remote', { origin: null }],
    ...['https://gitlab.com/o-1/r.e_p.git', 'https://github.com.example.org/o-1/r.e_p', 'https://github.com@example.org/o-1/r.e_p', 'https://notgithub.com/o-1/r.e_p',
      'git@github-work:o-1/r.e_p.git', '/srv/github.com/o-1/r.e_p'].map(origin => [`origin ${origin}`, { origin }]),
  ]) test(`with ${name}, nothing is asked of GitHub or said about it, though gh fails`, async t => {
    const wt = worktree(t, { github: { does: 'fail' }, ...setup }), page = openPage(wt.now);
    await wt.start();
    await wt.writes(2);
    page.load(wt.data());
    assert.match(page.card('01'), /<span class="chip done">approved<\/span>/);
    for (const html of [page.card('01'), page.card('03'), page.currentSlice()]) assert.doesNotMatch(html, /GitHub/);
    assert.deepEqual(wt.lookups(), []);
  });
});

for (const [name, setup] of [['no plan', { plan: null }], ['a plan with no branches', { branches: [] }]]) test(`with ${name}, GitHub isn't asked`, async t => {
  const wt = worktree(t, setup);
  await wt.start();
  await wt.writes(2);
  assert.deepEqual(wt.lookups(), []);
});

for (const [does, left] of [['answer', ['data.js', 'github-o-1+r.e_p', 'index.html']], ['hang', ['data.js', 'index.html']]]) test(`stopping flow-view ends all it started and leaves only the page, its data and the links found when gh ${does}s`, async t => {
  const wt = worktree(t, { github: { does } });
  await wt.start();
  const { pid } = await wt.lookup();
  if (does === 'answer') await wt.answer();
  const started = [pid, ...wt.running()];
  await wt.stop();
  await until(() => !started.some(isRunning), 'all it started to end');
  assert.deepEqual(fs.readdirSync(wt.view).sort(), left);
});

// ---------- the lookup, repeated ----------
const FOUND = [pull(41, 'demo/01-first'), pull(42, 'demo/02-second')];
const FOUND_LINKS = ['GitHub PR #41', 'GitHub PR #42', '', ''];

// Keeps loading the data into a page left open, as its timer does, until `done`; `check` must hold each time.
async function leaveOpen(wt, page, done, what, check = () => {}) {
  let loads = 0;
  do {
    if (++loads > 200) throw new Error(`200 loads without ${what}`);
    await wt.writes(1);
    page.load(wt.data());
    check();
  } while (!done());
}
const times = count => () => --count === 0;
// Asserts the page showed what was written within a minute of `since`: it had just read when the data was written.
function withinAMinute(wt, page, since, what) {
  const seen = wt.now() + page.readsEvery - since;
  assert.ok(seen <= 60, `${what} after ${seen} s`);
}
const keepsLinks = page => () => assert.deepEqual(aboutGithub(page), FOUND_LINKS);

// flow-view finds `pulls` and a page shows them; then, if `restart` says so, it is stopped, `meanwhile` changes GitHub or the repo, and,
// with `restart`, it is started again and a new page is opened. `asked`: the lookups made before `meanwhile`.
async function afterLinks(t, { branches, pulls, meanwhile, restart }) {
  const wt = worktree(t, { branches, github: { pulls } }), linked = await linkedPage(wt), asked = wt.lookups().length;
  if (restart === 'stopped and started') await wt.stop();
  meanwhile(wt);
  if (restart) await wt.start();
  return { wt, linked, asked, page: restart ? openPage(wt.now) : linked };
}

describe('while flow-view runs', { concurrency: true }, () => {
  test('a GitHub PR opened while flow-view runs gets its link at the next lookup', async t => {
    const wt = worktree(t), page = await linkedPage(wt);
    assert.deepEqual(aboutGithub(page), [NO_PR, NO_PR, '', '']);
    wt.github({ pulls: [pull(42, 'demo/02-second')] });
    await leaveOpen(wt, page, () => links(page.card('02')).length, "slice 02's link");
    assert.deepEqual(aboutGithub(page), [NO_PR, 'GitHub PR #42', '', '']);
    assert.equal(wt.lookups().length, 2);
  });

  test("a squashed slice says it has no GitHub PR, until it has one", async t => {
    const wt = worktree(t), page = await linkedPage(wt);
    assert.deepEqual(aboutGithub(page), [NO_PR, NO_PR, '', '']);
    wt.git('reset', '-q', '--soft', 'demo/02-second');
    wt.commit('third slice, squashed');
    await leaveOpen(wt, page, () => aboutGithub(page)[2].includes(NO_PR), "slice 03's label");
    wt.github({ pulls: [pull(42, 'demo/02-second')] });
    await leaveOpen(wt, page, () => links(page.card('02')).length, "slice 02's link");
    assert.deepEqual(aboutGithub(page), [NO_PR, 'GitHub PR #42', NO_PR, '']);
  });

  for (const [does, message] of [['answer', NO_PR], ['fail', UNCHECKED]]) test(`no slice says anything about GitHub before the first lookup ends, then squashed ones say "${message}" when gh ${does}s`, async t => {
    const wt = worktree(t, { github: { does, takes: 8 } }), page = openPage(wt.now);
    await wt.start();
    page.load(wt.data());
    assert.deepEqual(aboutGithub(page), ['', '', '', '']);
    await leaveOpen(wt, page, () => aboutGithub(page).some(Boolean), 'a message', () => { if (wt.now() < START + 8) assert.deepEqual(aboutGithub(page), ['', '', '', '']); });
    assert.deepEqual(aboutGithub(page), [message, message, '', '']);
  });

  test("when GitHub first answers in part, squashed slices say they couldn't check GitHub, not that they have no GitHub PR", async t => {
    const wt = worktree(t, { github: { does: 'answer in part' } }), page = await linkedPage(wt);
    assert.deepEqual(aboutGithub(page), [UNCHECKED, UNCHECKED, '', '']);
  });

  test('a slice whose branch has a quote and a non-ASCII letter in its name says it has no GitHub PR', async t => {
    const wt = worktree(t, { branches: ['demo/01-say"hé"', 'demo/02-second'] }), page = await linkedPage(wt);
    assert.deepEqual(aboutGithub(page), [NO_PR, '', '', '']);
  });

  test("a slice whose GitHub PR may be hidden behind newer ones from forks doesn't say it has none", async t => {
    const wt = worktree(t, { github: { pulls: [pull(41, 'demo/01-first'), ...forks(10)] } }), page = await linkedPage(wt);
    assert.deepEqual(aboutGithub(page), ['', NO_PR, '', '']);
  });

  test('every slice has the right label or link once a branch is cut between two others', async t => {
    const wt = worktree(t, { branches: ['demo/01-first', 'demo/03-third', 'demo/04-fourth'] }), page = await linkedPage(wt);
    assert.deepEqual(aboutGithub(page), ['', '', NO_PR, '']);   // 01 counts as approved once 02's branch is cut
    wt.git('checkout', '-q', 'demo/01-first');
    wt.cut('demo/02-second');
    wt.github({ takes: 10, pulls: [pull(42, 'demo/02-second')] });
    await leaveOpen(wt, page, () => links(page.card('02')).length, "slice 02's link",
      () => assert.deepEqual(aboutGithub(page).map(said => said.includes(NO_PR)), [true, false, true, false]));
    assert.deepEqual(aboutGithub(page), [NO_PR, 'GitHub PR #42', NO_PR, '']);
  });

  test('every slice has the right label or link once a branch is cut during a lookup', async t => {
    const wt = worktree(t, { branches: ['demo/01-first', 'demo/03-third', 'demo/04-fourth'], github: { takes: 10, pulls: [pull(43, 'demo/03-third')] } }), page = openPage(wt.now);
    await wt.start();
    await wt.lookup();
    wt.git('checkout', '-q', 'demo/01-first');
    wt.cut('demo/02-second');
    await leaveOpen(wt, page, () => links(page.card('03')).length, "slice 03's link",
      () => assert.deepEqual(aboutGithub(page).slice(1).filter(said => said.includes(NO_PR)), []));
    assert.deepEqual(aboutGithub(page), [NO_PR, '', 'GitHub PR #43', '']);
  });

  test("no slice says it has no GitHub PR when origin moves back to a repo that can't be asked again", async t => {
    const wt = worktree(t, { github: { pulls: [pull(42, 'demo/02-second')] } }), page = await linkedPage(wt);
    wt.git('remote', 'set-url', 'origin', OTHER_REPO);
    wt.github({});
    await leaveOpen(wt, page, () => aboutGithub(page).filter(said => said.includes(NO_PR)).length === 2, "the other repo's labels");
    wt.git('remote', 'set-url', 'origin', ORIGIN);
    wt.github({ does: 'fail' });
    await leaveOpen(wt, page, () => links(page.card('02')).length, "the first repo's link");
    const noLabel = () => assert.deepEqual(aboutGithub(page).filter(said => said.includes(NO_PR)), []);
    noLabel();
    await leaveOpen(wt, page, times(3), 'three loads', noLabel);
  });

  test('links come from a lookup that takes longer than a tick', async t => {
    const wt = worktree(t, { interval: 3, github: { takes: 5, pulls: FOUND } }), page = await linkedPage(wt);
    assert.deepEqual(aboutGithub(page), FOUND_LINKS);
    assert.equal(wt.now(), START + 6, 'at the first tick after it');
  });

  test('a GitHub PR for a branch cut while flow-view runs gets its link', async t => {
    const wt = worktree(t, { github: { pulls: FOUND } }), page = await linkedPage(wt);
    wt.cut('demo/04-fourth');
    wt.github({ pulls: [...FOUND, pull(44, 'demo/04-fourth')] });
    await leaveOpen(wt, page, () => links(page.card('04')).length, "slice 04's link");
    assert.deepEqual(aboutGithub(page), ['GitHub PR #41', 'GitHub PR #42', NO_PR, 'GitHub PR #44']);
  });

  for (const does of ['fail', 'say it is logged out', 'hang', 'print nothing', 'print garbage', 'find no repository', 'break off halfway', 'answer in part'])
    test(`links stay, and squashed slices without one say they couldn't check GitHub within a minute of gh starting to ${does}, until it answers`, async t => {
      const { wt, page, asked: before } = await afterLinks(t, {
        branches: ['demo/01-first', 'demo/02-second', 'demo/03-third', 'demo/04-fourth'], pulls: FOUND,
        meanwhile: wt => { wt.github({ does, pulls: FOUND }); wt.commit('fourth slice goes on'); },
      });
      const stoppedAnswering = wt.now();
      assert.deepEqual(aboutGithub(page), ['GitHub PR #41', 'GitHub PR #42', NO_PR, '']);
      await leaveOpen(wt, page, () => aboutGithub(page)[2] === UNCHECKED, "slice 03's message", () => {
        const [first, second, third, fourth] = aboutGithub(page);
        assert.deepEqual([first, second, [NO_PR, UNCHECKED].includes(third), fourth], ['GitHub PR #41', 'GitHub PR #42', true, '']);
      });
      withinAMinute(wt, page, stoppedAnswering, 'said');
      await leaveOpen(wt, page, () => wt.lookups().length >= before + 2, 'two more lookups',
        () => assert.deepEqual(aboutGithub(page), ['GitHub PR #41', 'GitHub PR #42', UNCHECKED, '']));
      assert.match(page.header(), /^live /);
      assert.match(page.card('04'), /building — 2 commits/);
      await until(() => !isRunning(wt.lookups()[before].pid), 'the unanswered lookup to be gone');
      wt.github({ pulls: [...FOUND, pull(43, 'demo/03-third')] });
      await leaveOpen(wt, page, () => links(page.card('03')).length, "slice 03's link");
      assert.deepEqual(aboutGithub(page), ['GitHub PR #41', 'GitHub PR #42', 'GitHub PR #43', '']);
    });

  test('a lookup given up on shows none of what gh printed before it hung', async t => {
    const wt = worktree(t, { github: { does: 'hang once it has answered', pulls: FOUND } }), page = openPage(wt.now);
    await wt.start();
    await leaveOpen(wt, page, () => aboutGithub(page)[0] === UNCHECKED, "slice 01's message",
      () => assert.deepEqual(aboutGithub(page).filter(said => said.includes('GitHub PR #')), []));
    assert.deepEqual(aboutGithub(page), [UNCHECKED, UNCHECKED, '', '']);
  });

  test("nothing says it couldn't check GitHub once origin moves off GitHub after a failed lookup", async t => {
    const wt = worktree(t, { github: { does: 'fail' } }), page = openPage(wt.now);
    await wt.start();
    await leaveOpen(wt, page, () => aboutGithub(page)[0] === UNCHECKED, "slice 01's message");
    wt.git('remote', 'set-url', 'origin', 'https://gitlab.com/o-1/r.e_p.git');
    const moved = wt.now();
    await wt.writesUntil(() => wt.now() >= moved + 38, 'the pause gone by');
    await leaveOpen(wt, page, times(5), 'five loads', () => assert.deepEqual(aboutGithub(page), ['', '', '', '']));
  });

  test("a page that doesn't read githubFailed says no slice has no GitHub PR while lookups fail", async t => {
    const { wt, page } = await afterLinks(t, { pulls: [pull(42, 'demo/02-second')], meanwhile: wt => wt.github({ does: 'fail' }) });
    await leaveOpen(wt, page, () => aboutGithub(page)[0] === UNCHECKED, "slice 01's message");
    assert.match(wt.data(), /,"githubFailed":true,/);
    const unaware = openPage(wt.now);
    unaware.load(wt.data().replace(',"githubFailed":true,', ','));
    assert.deepEqual(aboutGithub(unaware), ['', 'GitHub PR #42', '', '']);
  });

  for (const [where, origin] of Object.entries({ 'off GitHub': 'https://gitlab.com/o-1/r.e_p.git', 'to another GitHub repo': OTHER_REPO }))
    for (const [when, takes] of [['between lookups', 0], ['during a lookup', 10]])
      test(`no link of the old origin is left a minute after it moves ${where} ${when}`, async t => {
        const wt = worktree(t, { github: { takes, pulls: FOUND } }), page = openPage(wt.now);
        await wt.start();
        if (!takes) await wt.answer();
        wt.git('remote', 'set-url', 'origin', origin);
        wt.github({ does: 'fail' });
        const moved = wt.now();
        await wt.writesUntil(() => wt.now() >= moved + 60, 'a minute gone by');
        const said = where === 'off GitHub' ? ['', '', '', ''] : [UNCHECKED, UNCHECKED, '', ''];
        await leaveOpen(wt, page, times(15), 'fifteen loads', () => assert.deepEqual(aboutGithub(page), said));
      });

  test('links stay when a lookup given up on leaves a child that prints late', async t => {
    const wt = worktree(t, { github: { pulls: FOUND } }), page = await linkedPage(wt);
    const before = wt.lookups().length;
    wt.github({ does: 'hang, leaving a child that prints late', pulls: FOUND });
    await wt.lookupsAfter(before);
    wt.github({ pulls: [...FOUND, pull(43, 'demo/03-third')] });
    await leaveOpen(wt, page, () => links(page.card('03')).length, "slice 03's link", () => assert.deepEqual(aboutGithub(page).slice(0, 2), FOUND_LINKS.slice(0, 2)));
    fs.writeFileSync(path.join(wt.root, 'print-late'), '');
    await until(() => fs.existsSync(path.join(wt.root, 'printed-late')), 'the child to print');
    await leaveOpen(wt, page, times(3), 'three loads', () => assert.deepEqual(aboutGithub(page), ['GitHub PR #41', 'GitHub PR #42', 'GitHub PR #43', '']));
  });
});

// Counted in the seconds flow-view asks `sleep` for; no clock is read.
describe('at most 120 lookups an hour, and a new link within a minute', { concurrency: true }, () => {
  const APART = 3600 / 119 / 0.9;                             // 120 calls span 119 gaps, and `sleep` can run 10% fast
  for (const interval of [1, 5]) for (const does of ['answer', 'fail']) test(`lookups keep their distance when gh ${does}s, at an interval of ${interval}`, async t => {
    const wt = worktree(t, { interval, github: { does } });
    await wt.start();
    await wt.lookupsAfter(2);
    const at = wt.lookups().map(call => call.at), gaps = at.slice(1).map((time, i) => time - at[i]);
    for (const gap of gaps) assert.ok(gap >= APART, `${gaps} s apart, not at least ${APART}`);
  });

  test('lookups keep their distance when the date is set back an hour', async t => {
    const wt = worktree(t);
    await wt.start();
    await wt.lookupsAfter(1);
    wt.setDateBack(3600);
    await wt.lookupsAfter(3);
    const [first, second, third, fourth] = wt.lookups().map(call => call.at), apart = second - first;
    assert.deepEqual([third - second, fourth - third], [apart, apart]);
  });

  for (const interval of [1, 5]) for (const does of ['answer', 'fail']) test(`a GitHub PR opened just after gh began to ${does} is linked within a minute, at an interval of ${interval}`, async t => {
    const wt = worktree(t, { interval, tickFirst: true, github: { does, takes: 10 } }), page = openPage(wt.now);
    await wt.start();
    const { at: opened } = await wt.lookup();
    wt.github({ takes: 10, pulls: [pull(42, 'demo/02-second')] });
    await leaveOpen(wt, page, () => links(page.card('02')).length, "slice 02's link");
    withinAMinute(wt, page, opened, 'linked');
  });
});

describe('links found in an earlier run', { concurrency: true }, () => {
  for (const how of ['started again', 'stopped and started']) test(`stay when flow-view is ${how} while GitHub can't be reached`, async t => {
    const { wt, page, asked } = await afterLinks(t, { pulls: FOUND, restart: how, meanwhile: wt => wt.github({ does: 'fail' }) });
    await wt.lookupsAfter(asked);
    await leaveOpen(wt, page, times(3), 'three loads', keepsLinks(page));
  });

  for (const does of ['fail', 'hang', 'answer in part', 'print garbage']) test(`make a slice say it couldn't check GitHub, never that it has no GitHub PR, in the next run while its gh can only ${does}`, async t => {
    const pulls = [pull(42, 'demo/02-second')];
    const { wt, linked, page, asked } = await afterLinks(t, { pulls, restart: 'stopped and started', meanwhile: wt => wt.github({ does, pulls }) });
    assert.deepEqual(aboutGithub(linked), [NO_PR, 'GitHub PR #42', '', '']);
    page.load(wt.data());
    assert.deepEqual(aboutGithub(page), ['', 'GitHub PR #42', '', ''], 'from the first data the new run writes');
    await leaveOpen(wt, page, () => aboutGithub(page)[0] === UNCHECKED, "slice 01's message", () => {
      const [first, ...others] = aboutGithub(page);
      assert.deepEqual([first, others], [first === UNCHECKED ? UNCHECKED : '', ['GitHub PR #42', '', '']]);
    });
    await leaveOpen(wt, page, () => wt.lookups().length >= asked + 2, 'two more lookups', () => assert.deepEqual(aboutGithub(page), [UNCHECKED, 'GitHub PR #42', '', '']));
    wt.github({ pulls });
    await leaveOpen(wt, page, () => aboutGithub(page)[0] === NO_PR, "slice 01's label", () => assert.deepEqual(aboutGithub(page).slice(1), ['GitHub PR #42', '', '']));
  });

  test("starting flow-view again during a lookup ends the one it replaces, and shows what the new one's first lookup finds", async t => {
    const wt = worktree(t, { interval: 3, github: { takes: 5, pulls: FOUND } });
    await wt.start();
    const replaced = wt.loopPid(), page = await linkedPage(wt);
    assert.deepEqual(aboutGithub(page), FOUND_LINKS);
    assert.equal(wt.lookups().length, 2, 'one lookup each');
    await until(() => !isRunning(replaced), 'the replaced loop to end');
  });

  test('are gone when origin is another GitHub repo', async t => {
    const { wt, page } = await afterLinks(t, { pulls: FOUND, restart: 'stopped and started', meanwhile: wt => { wt.git('remote', 'set-url', 'origin', OTHER_REPO); wt.github({ does: 'fail' }); } });
    page.load(wt.data());
    assert.deepEqual(aboutGithub(page), ['', '', '', '']);
  });
});

// ---------- a slice approved on GitHub ----------
// Two slices: 01 approved by git (02's branch is cut), 02 being built and pushed, as the feature's last PR.
const APPROVED = { reviewDecision: 'APPROVED' }, REVIEW_REQUIRED = { reviewDecision: 'REVIEW_REQUIRED' };
const CHANGES_REQUESTED = { reviewDecision: 'CHANGES_REQUESTED' };
const reviewed = (...states) => ({ reviewDecision: null, reviews: states.map(state => ({ state, writer: true })) });   // a repo with no review rule
const second = more => pull(42, 'demo/02-second', more);   // slice 02's own PR; a test names only its review state
const SECOND_BUILDING = ['now', 'building — 1 commits'];
const stepOf = (html, nn) => html.match(new RegExp(`<span class="step (\\w+)"[^>]*>PR ${nn} `))[1];

function lastSliceWorktree(t, pulls, { squashed = false } = {}) {
  const wt = worktree(t, { branches: ['demo/01-first', 'demo/02-second'], plan: planOf(2), github: { pulls } });
  if (squashed) { wt.git('reset', '-q', '--soft', 'demo/01-first'); wt.commit('second slice, squashed'); }
  wt.git('update-ref', 'refs/remotes/origin/demo/02-second', 'demo/02-second');   // pushed, without a remote
  return wt;
}

describe('a slice approved on GitHub', { concurrency: true }, () => {
  test('a slice whose open GitHub PR is approved reads approved', async t => {
    const page = await linkedPage(lastSliceWorktree(t, [second(APPROVED)]));
    assert.deepEqual(statusChip(page.card('02')), ['done', 'approved · pushed']);
  });

  test('a slice whose open GitHub PR is approved is shown done in the flow chart, and no slice is current', async t => {
    const page = await linkedPage(lastSliceWorktree(t, [second(APPROVED)]));
    assert.equal(stepOf(page.flowCard(), '02'), 'done');
    assert.deepEqual(nowSteps(page.flowCard()), []);
    assert.doesNotMatch(page.flowCard(), /building/);
  });

  test('a squashed slice whose open GitHub PR is approved reads approved', async t => {
    const page = await linkedPage(lastSliceWorktree(t, [second(APPROVED)], { squashed: true }));
    assert.deepEqual(statusChip(page.card('02')), ['done', 'approved · pushed']);
  });

  test('an approval given while flow-view runs reads approved within a minute', async t => {
    const wt = lastSliceWorktree(t, [second(REVIEW_REQUIRED)]), page = await linkedPage(wt);
    assert.deepEqual(statusChip(page.card('02')), SECOND_BUILDING);
    wt.github({ pulls: [second(APPROVED)] });
    const approvedAt = wt.now();
    await leaveOpen(wt, page, () => statusChip(page.card('02'))[0] === 'done', "slice 02's approval");
    assert.deepEqual(statusChip(page.card('02')), ['done', 'approved · pushed']);
    withinAMinute(wt, page, approvedAt, 'approved');
  });

  test('on a repo with no review rule, a slice whose open GitHub PR a reviewer approved reads approved', async t => {
    const page = await linkedPage(lastSliceWorktree(t, [second(reviewed('APPROVED'))]));
    assert.deepEqual(statusChip(page.card('02')), ['done', 'approved · pushed']);
  });

  test('a slice approved, then given a changes-requested review, returns to building at the next lookup', async t => {
    for (const [rule, approved, changed] of [
      ['a review rule', APPROVED, CHANGES_REQUESTED],
      ['no review rule', reviewed('APPROVED'), reviewed('APPROVED', 'CHANGES_REQUESTED')],
    ]) await t.test(rule, async t => {
      const wt = lastSliceWorktree(t, [second(approved)]), page = await linkedPage(wt);
      assert.deepEqual(statusChip(page.card('02')), ['done', 'approved · pushed']);
      wt.github({ pulls: [second(changed)] });
      await leaveOpen(wt, page, () => statusChip(page.card('02'))[0] !== 'done', "slice 02's changes requested");
      assert.deepEqual(statusChip(page.card('02')), SECOND_BUILDING);
    });
  });

  for (const [name, pulls, link] of [
    ['an open GitHub PR awaiting review', [second(REVIEW_REQUIRED)], ['GitHub PR #42']],
    ['an open GitHub PR with changes requested', [second(CHANGES_REQUESTED)], ['GitHub PR #42']],
    ['no review rule, and one reviewer approving while another requests changes', [second(reviewed('APPROVED', 'CHANGES_REQUESTED'))], ['GitHub PR #42']],
    ['no review rule, and no reviews', [second(reviewed())], ['GitHub PR #42']],
    ['no review rule, and only a reviewer who cannot push approving', [second({ reviewDecision: null, reviews: [{ state: 'APPROVED', writer: false }] })], ['GitHub PR #42']],
    ['its only GitHub PR approved, then closed', [second({ ...CLOSED, ...APPROVED })], ['GitHub PR #42 (closed)']],
    ['a GitHub PR approved and merged, though git says building', [second({ ...MERGED, ...APPROVED })], ['GitHub PR #42']],
    ["a fork's approved GitHub PR, and no own", [pull(52, 'demo/02-second', { ...FORK, ...APPROVED })], []],
  ]) test(`a building slice with ${name} keeps git's label`, async t => {
    const wt = lastSliceWorktree(t, pulls), page = await linkedPage(wt);
    assert.deepEqual(statusChip(page.card('02')), SECOND_BUILDING);
    assert.deepEqual(links(page.card('02')).map(l => l.text), link);
  });

  for (const [name, more] of [
    ['no review fields, saved by an earlier flow-view', {}],
    ['no review rule and a review list GitHub left out', { reviewDecision: null, latestOpinionatedReviews: null }],
    ['no review rule and a review GitHub left out', { reviewDecision: null, latestOpinionatedReviews: { nodes: [null] } }],
  ]) test(`a building slice keeps git's label and its link when the answer has ${name}`, () => {
    const page = openPage();
    page.load(pageData({
      status: ['meta\tmain\tdemo/02-second', gitLine('01', 'first', 'approved'), gitLine('02', 'second', 'building', 'sync')].join('\n'),
      ...answerAbout({ 'demo/01-first': [pull(41, 'demo/01-first')], 'demo/02-second': [second(more)] }),
    }));
    assert.deepEqual(statusChip(page.card('02')), SECOND_BUILDING);
    assert.deepEqual(links(page.card('02')).map(l => l.text), ['GitHub PR #42']);
  });

  for (const state of ['MERGED', 'OPEN']) test(`a slice merged by git whose ${state} GitHub PR is approved reads merged`, async t => {
    const wt = lastSliceWorktree(t, [pull(41, 'demo/01-first', { state, ...APPROVED })]);
    wt.git('update-ref', 'refs/heads/main', 'demo/01-first');
    wt.git('update-ref', 'refs/remotes/origin/demo/01-first', 'demo/01-first');
    const page = await linkedPage(wt);
    assert.deepEqual(statusChip(page.card('01')), ['done', 'merged into main']);
  });
});
