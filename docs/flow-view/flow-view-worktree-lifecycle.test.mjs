// The real flow-view launcher in a throwaway repo's linked worktree, alongside the flow log the
// flow-report hook (docs/flow-report/flow-hook) keeps, when that hook exists.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const TOOL = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(TOOL, '../flow-report/flow-hook');

async function until(read, what) {
  const end = performance.now() + 120000;                     // only ever stops a hung test
  for (;;) {
    const value = read();
    if (value) return value;
    if (performance.now() > end) throw new Error(`waited two minutes for ${what}`);
    await new Promise(r => setTimeout(r, 20));
  }
}
const isRunning = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('flow-view keeps refreshing beside the flow log, and its files and loop go with their worktree while the log stays', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-view-life-'));
  const main = path.join(root, 'main'), wt = path.join(root, 'wt'), bin = path.join(root, 'bin');
  let pid = 0;
  t.after(() => { if (pid && isRunning(pid)) process.kill(pid); fs.rmSync(root, { recursive: true, force: true }); });
  fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'cmux'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, FLOW_VIEW_INTERVAL: '0.1',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const run = (cwd, cmd, args, input) => {
    const r = spawnSync(cmd, args, { cwd, env, input, encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, `${cmd} ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  fs.mkdirSync(path.join(main, 'plans'), { recursive: true });
  fs.writeFileSync(path.join(main, 'plans/slices-demo.md'), '# Slice Plan\n\n## PRs\n\n### 01 — first\n');
  run(main, 'git', ['init', '-q', '-b', 'main']);
  run(main, 'git', ['add', '.']); run(main, 'git', ['commit', '-qm', 'plan']);
  run(main, 'git', ['worktree', 'add', '-q', wt, '-b', 'demo/01-first']);

  const said = run(wt, path.join(TOOL, 'flow-view'), []);
  const own = run(wt, 'git', ['rev-parse', '--absolute-git-dir']);
  const view = said.match(/file:\/\/(\S+)\/index\.html/)[1];
  assert.equal(path.dirname(view), own, "flow-view's files are in the worktree's own git dir");
  const common = path.resolve(wt, run(wt, 'git', ['rev-parse', '--git-common-dir']));
  await until(() => fs.existsSync(path.join(view, 'data.js')), 'the first data.js');
  pid = +fs.readFileSync(path.join(view, 'pid'), 'utf8');

  const hooked = fs.existsSync(HOOK);
  if (hooked) for (const hook_event_name of ['SessionStart', 'UserPromptSubmit', 'Stop'])
    run(wt, HOOK, [], JSON.stringify({ hook_event_name, cwd: wt, session_id: 's1', prompt: 'hi' }));

  fs.rmSync(path.join(view, 'data.js'));                      // still refreshing: it comes back, with the plan in it
  assert.match(await until(() => { try { return fs.readFileSync(path.join(view, 'data.js'), 'utf8'); } catch { return ''; } }, 'a fresh data.js'), /slices-demo\.md/);
  assert.equal(+fs.readFileSync(path.join(view, 'pid'), 'utf8'), pid);
  assert.deepEqual(fs.readdirSync(view).filter(f => !/^data\.js\.\d+$/.test(f)).sort(), ['data.js', 'index.html', 'pid']);

  run(main, 'git', ['worktree', 'remove', '--force', wt]);
  await until(() => !isRunning(pid), 'the loop to end');
  assert.equal(fs.existsSync(own), false, "the worktree's git dir is gone");
  assert.equal(fs.existsSync(view), false, "flow-view's files went with it");
  if (hooked) {
    const log = (() => { try { return fs.readFileSync(path.join(common, 'flow-log/events.jsonl'), 'utf8'); } catch { return ''; } })();
    assert.equal(log.trim().split('\n').length, 3, "the flow log outlives the worktree, all three of its sessions' lines in it");
  } else t.diagnostic('no docs/flow-report/flow-hook yet: flow-view half only');
});
