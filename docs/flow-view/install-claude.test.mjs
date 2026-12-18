// install-claude.sh run for real into a throwaway target, with a throwaway HOME.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SKILLS = path.join(REPO, 'skills');

function install(t, ...args) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'install-claude-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), target = path.join(root, 'skills');
  fs.mkdirSync(home);
  const run = spawnSync(path.join(REPO, 'install-claude.sh'), ['--target', target, ...args],
    { encoding: 'utf8', env: { ...process.env, HOME: home, CLAUDE_SKILLS_DIR: '', CLAUDE_GLOBAL_MD: '' }, timeout: 60000 });
  assert.equal(run.status, 0, run.stderr);
  const linked = Object.fromEntries(fs.readdirSync(target).map(name => [name, fs.realpathSync(path.join(target, name))]));
  return { linked, homeHolds: fs.readdirSync(home, { recursive: true }) };
}

const isLegacy = name => /^\s*legacy:\s*"?true"?\s*$/m.test(fs.readFileSync(path.join(SKILLS, name, 'SKILL.md'), 'utf8').split(/^---$/m)[1] ?? '');
const everySkill = () => fs.readdirSync(SKILLS).filter(name => fs.existsSync(path.join(SKILLS, name, 'SKILL.md'))).sort();
const linksTo = names => Object.fromEntries(names.map(name => [name, fs.realpathSync(path.join(SKILLS, name))]));

test('with no names, install-claude.sh links every non-legacy skill and nothing else, and in HOME writes only the settings file the flow hook goes in', t => {
  const { linked, homeHolds } = install(t);
  assert.deepEqual(linked, linksTo(everySkill().filter(name => !isLegacy(name))));
  assert.deepEqual(homeHolds.sort(), ['.claude', path.join('.claude', 'settings.json')]);
});

test("a skill named alone brings its soft-deps along, theirs included, and nothing else", t => {
  const { linked, homeHolds } = install(t, 'slice-loop');
  assert.deepEqual(linked, linksTo(['backfill-tests', 'design-principles', 'design-review', 'pin-impacted-flows', 'refactor', 'slice-loop', 'slice-plan']));
  assert.deepEqual(homeHolds, []);
});

test('--list names the same skills the no-names install links', t => {
  const run = spawnSync(path.join(REPO, 'install-claude.sh'), ['--list'], { encoding: 'utf8' });
  assert.deepEqual(run.stdout.trim().split('\n').sort(), everySkill().filter(name => !isLegacy(name)));
});

function runIn(t, args, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'install-claude-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home'), target = path.join(root, 'skills');
  fs.mkdirSync(home);
  const run = spawnSync(path.join(REPO, 'install-claude.sh'), ['--target', target, ...args],
    { encoding: 'utf8', env: { ...process.env, HOME: home, CLAUDE_SKILLS_DIR: '', CLAUDE_GLOBAL_MD: '', ...env }, timeout: 60000 });
  return { run, root, home, target, homeHolds: () => fs.readdirSync(home, { recursive: true }).sort() };
}

test('--personal-md alone adds only the import line to the global CLAUDE.md: no skills linked, no settings written', t => {
  const { run, home, target, homeHolds } = runIn(t, ['--personal-md']);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(fs.existsSync(target), false);
  assert.deepEqual(homeHolds(), ['.claude', path.join('.claude', 'CLAUDE.md')]);
  assert.equal(fs.readFileSync(path.join(home, '.claude/CLAUDE.md'), 'utf8'), `@${path.join(REPO, 'personal/working-with-joe.md')}\n`);
});

test('a dry run with no names changes nothing: no skills dir, nothing in HOME', t => {
  const { run, target, homeHolds } = runIn(t, ['--dry-run']);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(fs.existsSync(target), false);
  assert.deepEqual(homeHolds(), []);
});

test('with no node on PATH, a full install still links every non-legacy skill, succeeds, and writes nothing in HOME', t => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'install-claude-bin-'));
  t.after(() => fs.rmSync(bin, { recursive: true, force: true }));
  for (const tool of ['bash', 'dirname', 'basename', 'awk', 'mkdir', 'ln', 'readlink', 'grep', 'cat']) {
    const found = spawnSync('bash', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim();
    fs.symlinkSync(found, path.join(bin, tool));
  }
  const { run, target, homeHolds } = runIn(t, [], { PATH: bin });
  assert.equal(run.status, 0, run.stderr);
  const linked = Object.fromEntries(fs.readdirSync(target).map(name => [name, fs.realpathSync(path.join(target, name))]));
  assert.deepEqual(linked, linksTo(everySkill().filter(name => !isLegacy(name))));
  assert.deepEqual(homeHolds(), []);
});
