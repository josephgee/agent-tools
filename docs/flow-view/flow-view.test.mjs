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
  const end = Date.now() + 5000;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`waited 5 s for ${what}`);
    await new Promise(r => setTimeout(r, 20));
  }
}

const readOr = (file, fallback) => { try { return fs.readFileSync(file, 'utf8'); } catch { return fallback; } };
const isRunning = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

// ---------- the launcher ----------
const ORIGIN = 'https://github.com/o-1/r.e_p';
const pull = (number, headRefName, more) => ({ number, url: `${ORIGIN}/pull/${number}`, isCrossRepository: false, headRefName, state: 'OPEN', ...more });

// Runs as `gh`, not here: answers the query as GitHub does, from the slices' GitHub PRs, and rejects one GitHub would reject.
function fakeGh(require) {
  const fs = require('node:fs'), root = require('node:path').dirname(__dirname);
  fs.writeFileSync(root + '/call', JSON.stringify(process.argv.slice(2)));
  fs.renameSync(root + '/call', root + '/calls/' + process.pid);
  const { does, pulls } = JSON.parse(fs.readFileSync(root + '/github.json', 'utf8'));
  if (does === 'hang') return setTimeout(() => {}, 60000);
  if (does === 'fail') { console.error('error connecting to api.github.com'); process.exitCode = 1; return; }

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
      : tokens[0]?.startsWith('"') ? JSON.parse(tokens.shift()) : name();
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
      if ((typeof value === 'object') !== !!inner) reject(`wrong selection on ${called}`);
      selected[alias] = !inner ? value : Array.isArray(value) ? value.map(v => select(inner, v)) : select(inner, value);
    }
    return selected;
  }
  function pullRequests({ headRefName, states, first, orderBy = { field: 'CREATED_AT', direction: 'ASC' }, ...others }) {
    if (!(first >= 1 && first <= 100)) reject('first must be 1 to 100');
    if (orderBy.field !== 'CREATED_AT' || Object.keys(others).length) reject('not something this fake knows');
    const oldestFirst = pulls.filter(p => p.headRefName === headRefName && (!states || [states].flat().includes(p.state))).sort((a, b) => a.number - b.number);
    return { nodes: (orderBy.direction === 'DESC' ? oldestFirst.reverse() : oldestFirst).slice(0, first) };
  }

  let answer;
  try { answer = { data: select(parse(process.argv.find(arg => arg.startsWith('query=')).slice('query='.length)), { repository: () => ({ pullRequests }) }) }; }
  catch (e) { answer = { errors: [{ message: e.message }] }; process.exitCode = 1; }
  if (does === 'answer in part') { answer.data.repository.b1 = null; process.exitCode = 1; }
  const json = JSON.stringify(answer);
  console.log(process.env.CLICOLOR_FORCE || process.env.GH_FORCE_TTY ? `\x1b[1;37m${json}\x1b[m` : json);
}

// A repo on plan `demo`: 01 and 02 approved, 03 being built, 04 with no branch yet.
function worktree(t, { branches = ['demo/01-first', 'demo/02-second', 'demo/03-third'], plan = PLAN, origin = ORIGIN, github = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-view-test-'));
  const repo = path.join(root, 'repo'), bin = path.join(root, 'bin'), calls = path.join(root, 'calls'), view = path.join(repo, '.git/flow-view');
  for (const dir of [repo, bin, calls]) fs.mkdirSync(dir);
  const env = {
    PATH: `${bin}:${process.env.PATH}`, HOME: root, XDG_CACHE_HOME: path.join(root, 'cache'), LANG: 'C.UTF-8', FLOW_VIEW_INTERVAL: '0.2',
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
  const loopPid = () => +readOr(path.join(view, 'pid'), 0);
  const stop = async () => {
    const pid = loopPid();
    run(path.join(TOOL, 'flow-view'), 'stop');
    if (pid) await until(() => !isRunning(pid), 'the loop to end');
  };
  const lookups = () => fs.readdirSync(calls).map(pid => ({ pid: +pid, args: JSON.parse(fs.readFileSync(path.join(calls, pid), 'utf8')) }));
  t.after(async () => {
    try { await stop(); }
    finally {
      for (const { pid } of lookups()) if (isRunning(pid)) process.kill(pid);
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  install('cmux', '#!/bin/sh\n');
  install('gh', `#!${process.execPath}\n(${fakeGh})(require);\n`);
  fs.writeFileSync(path.join(root, 'github.json'), JSON.stringify({ does: 'answer', pulls: [], ...github }));
  git('init', '-q', '-b', 'main');
  if (origin) git('remote', 'add', 'origin', origin);
  commit('base');
  for (const branch of branches) { git('checkout', '-q', '-b', branch); commit(`begin ${branch}`); }
  fs.mkdirSync(path.join(repo, 'plans'));
  if (plan) fs.writeFileSync(path.join(repo, 'plans/slices-demo.md'), plan);

  const dataFile = path.join(view, 'data.js');
  const writes = async count => {
    for (let i = 0; i < count; i++) {
      const before = fs.statSync(dataFile, { throwIfNoEntry: false })?.mtimeMs;
      await until(() => { const now = fs.statSync(dataFile, { throwIfNoEntry: false })?.mtimeMs; return now && now !== before; }, 'flow-view to write its data');
    }
  };
  return {
    root, view, env, commit, stop, writes, lookups,
    start: async () => { run(path.join(TOOL, 'flow-view')); await writes(1); },
    lookup: () => until(() => lookups()[0], 'flow-view to ask GitHub'),
    answer: () => until(() => /"github":"[^"]/.test(fs.readFileSync(dataFile, 'utf8')), "GitHub's answer in the page's data"),
    data: () => fs.readFileSync(dataFile, 'utf8'),
  };
}

const slice = (nn, name) => `### ${nn} — ${name}\n- **Behavior**: The ${name} thing works.\n- **Depends on**: none\n- **Advances**: AC1\n`;
const PLAN = `# Slice Plan\n
- **Feature slug**: demo\n- **Status**: agreed\n- **Spec**: none\n
## Acceptance Criteria\n\n- AC1 — It works (user)\n
## PRs\n\n${[slice('01', 'first'), slice('02', 'second'), slice('03', 'third'), slice('04', 'fourth')].join('\n')}`;

// ---------- the page ----------
function openPage() {
  const elements = {}, seen = { renders: 0, html: '' };
  const element = () => ({ classList: { toggle() {}, add() {} } });
  const app = {
    set innerHTML(html) { seen.html = html; seen.renders++; tabs = null; },
    querySelectorAll: () => tabs ??= [...seen.html.matchAll(/data-tab="(\w+)"/g)].map(m => ({ dataset: { tab: m[1] } })),
  };
  let tabs, script;
  const context = vm.createContext({
    TextDecoder, Uint8Array, atob, setInterval() {},
    document: {
      querySelector: selector => selector === '#app' ? app : elements[selector] ??= element(),
      getElementById: () => null,
      createElement: () => ({}),
      head: { appendChild: s => { script = s; } },
    },
  });
  context.window = context;
  vm.runInContext(fs.readFileSync(path.join(TOOL, 'flow-view.html'), 'utf8').match(/<script>(.*)<\/script>/s)[1], context);
  const tab = name => { app.querySelectorAll().find(e => e.dataset.tab === name).onclick(); return seen.html; };
  return {
    load: dataJs => { vm.runInContext(dataJs, context); script.onload(); },
    card: nn => tab('plan').split('<div class="pr ').find(card => card.includes(`<h3>PR ${nn} `)),
    currentSlice: () => tab('slice').split('<div id="pane">')[1],
    header: () => elements['#readAt'].textContent,
    renders: () => seen.renders,
  };
}

const links = html => [...html.matchAll(/<a href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(([, href, text]) => ({ text, href }));
const linkTo = number => ({ text: `GitHub PR #${number}`, href: `${ORIGIN}/pull/${number}` });

const base64 = text => Buffer.from(text).toString('base64');
const gitLine = (nn, name, code) => ['pr', 'demo', nn, `demo/${nn}-${name}`, code, '', 'none', 1, 1, 'a commit', 0, 0, 'none', 0].join('\t');
const STATUS = ['meta\tmain\tdemo/02-second', gitLine('01', 'first', 'approved'), gitLine('02', 'second', 'building')].join('\n');
const pageData = ({ status = STATUS, ...more } = {}) => `window.FLOW_DATA=${JSON.stringify({
  t: Math.floor(Date.now() / 1000), worktree: 'wt', plans: 'plans', git: base64(status),
  files: { 'slices-demo.md': { m: 1000, b: base64(PLAN) } }, ...more,
})};`;

test("each slice's card shows where git says the slice stands", async t => {
  const wt = worktree(t), page = openPage();
  await wt.start();
  page.load(wt.data());
  assert.match(page.card('01'), /<span class="chip done">approved<\/span>/);
  assert.match(page.card('03'), /<span class="chip now">building — 1 commits<\/span>/);
  assert.match(page.header(), /^live · plans$/);
});

test("the current slice's tab shows its name and behavior", () => {
  const page = openPage();
  page.load(pageData());
  assert.match(page.currentSlice(), /PR 02 · second/);
  assert.match(page.currentSlice(), /The second thing works\./);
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

const answer = (...slices) => ({ github: base64(JSON.stringify({ data: { repository: Object.fromEntries(slices.map((nodes, i) => [`b${i}`, { nodes }])) } })) });

async function linkedPage(wt) {
  const page = openPage();
  await wt.start();
  await wt.answer();
  page.load(wt.data());
  return page;
}

test('a slice links to the GitHub PR its branch had when flow-view started', async t => {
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
  ['merged and closed ones', { github: { pulls: [pull(41, 'demo/01-first', { state: 'MERGED' }), pull(42, 'demo/02-second', { state: 'CLOSED' })] } }, [linkTo(41)], [linkTo(42)]],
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
  const page = openPage();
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
  wt.env.PATH = bin;
  await wt.start();
  await assertWorksWithoutLinks(wt);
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

test('the page re-renders when a link arrives, not when GitHub answers without one', () => {
  const page = openPage();
  page.load(pageData({ github: '' }));
  const first = page.renders();
  page.load(pageData(answer([], [])));
  assert.equal(page.renders(), first, 'an answer with no GitHub PRs');
  page.load(pageData(answer([pull(41, 'demo/01-first')], [])));
  assert.equal(page.renders(), first + 1, 'an answer with one');
  assert.deepEqual(links(page.card('01')), [linkTo(41)]);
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
  ]) test(`with ${name}, nothing is asked of GitHub or said about it`, async t => {
    const wt = worktree(t, setup), page = openPage();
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

for (const does of ['answer', 'hang']) test(`stopping flow-view ends its lookup and leaves only the page and its data when gh ${does}s`, async t => {
  const wt = worktree(t, { github: { does } });
  await wt.start();
  const { pid } = await wt.lookup();
  if (does === 'answer') await until(() => !isRunning(pid), 'the lookup to end');
  await wt.stop();
  await until(() => !isRunning(pid), 'the lookup to end');
  assert.deepEqual(fs.readdirSync(wt.view).sort(), ['data.js', 'index.html']);
});
