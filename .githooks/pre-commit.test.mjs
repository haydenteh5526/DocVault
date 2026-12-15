// Run from the repository root: node --test .githooks/pre-commit.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { batches, repoPaths, scannable } from './pre-commit.mjs';

const HOOKS = path.dirname(fileURLToPath(import.meta.url));
const FAST_VERIFY = path.join(HOOKS, '..', '.claude', 'hooks', 'fast-verify.mjs');

// Without this, running the tests from inside a hook would point git at the real repository.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|CLAUDE_PROJECT_DIR$|FAST_VERIFY_)/.test(key)));

// Stands in for check_staged.py: same arguments, output shape and exit codes.
const INSPECTOR = `import os, sys
from pathlib import Path
with open(Path(__file__).with_name("export-dirs.txt"), "a", encoding="utf-8") as log:
    log.write(os.getcwd() + "\\n")
paths = [Path(p) for p in sys.argv[1:] if p != "--"]
if any("USAGE" in p.read_text(encoding="utf-8") for p in paths):
    print("not a file: x", file=sys.stderr)
    sys.exit(2)
bad = [p for p in paths if "PLANTED" in p.read_text(encoding="utf-8")]
for p in bad:
    print(f"  {p}\\n    - layer-a [zero-width] planted x1", file=sys.stderr)
sys.exit(1 if bad else 0)
`;

const WATERMARK = /refused by the watermark check[^]*layer-a \[zero-width\]/;
/** Checks the reason too, so a hook that crashed does not count as a refusal. */
function refused({ ok, output }, reason) {
  assert.equal(ok, false, output);
  assert.match(output, reason);
}

/** A throwaway repository with the hook on. `fastCheck` replaces fast-verify.mjs; null keeps the real one. */
function repo(t, { inspector = INSPECTOR, fastCheck = 'process.exit(0)' } = {}) {
  const base = mkdtempSync(path.join(tmpdir(), 'precommit-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'repo');
  mkdirSync(root);
  const git = (...args) => spawnSync('git', args, { cwd: root, env: ENV, encoding: 'utf8' });
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  git('init', '-q');
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false'], ['core.hooksPath', '.githooks']]) git('config', key, value);
  for (const name of ['pre-commit', 'pre-commit.mjs']) cpSync(path.join(HOOKS, name), path.join(root, '.githooks', name));
  chmodSync(path.join(root, '.githooks', 'pre-commit'), 0o755);
  mkdirSync(path.join(root, '.claude', 'hooks'), { recursive: true });
  if (fastCheck === null) cpSync(FAST_VERIFY, path.join(root, '.claude', 'hooks', 'fast-verify.mjs'));
  else write('.claude/hooks/fast-verify.mjs', fastCheck);
  if (inspector) {
    writeFileSync(path.join(base, 'check.py'), inspector);
    git('config', 'docvault.watermarkCheck', path.join(base, 'check.py'));
  }
  const commit = (...args) => {
    const result = git('commit', '-m', 'test', ...args);
    return { ok: result.status === 0, output: result.stdout + result.stderr };
  };
  return { root, git, write, commit };
}

test('selects only the file types the inspector should read', () => {
  const yes = ['a.md', 'a.txt', 'a.json', 'a.yml', 'a.yaml', 'a.ts', 'a.tsx', 'a.py', 'a.html', 'a.docx', 'a.pdf',
    'a.png', 'a.jpg', 'a.jpeg', 'a.webp', 'a.gif', 'a.svg', 'dir/UPPER.MD'];
  assert.deepEqual(scannable([...yes, 'a.mjs', 'a.css', 'a.lock', 'Makefile', '.gitignore', 'a.md.bak']), yes);
});

test('splits long path lists into batches that keep every path', () => {
  const files = Array.from({ length: 900 }, (_, i) => `some/long/directory/name/for/testing/file-${i}.md`);
  const split = batches(files);
  assert.ok(split.length > 1);
  assert.deepEqual(split.flat(), files);
  assert.deepEqual(batches(['a.md']), [['a.md']]);
});

test('refuses a planted file and names its repository path and finding', t => {
  const { git, write, commit } = repo(t);
  write('docs/sub dir/café.md', 'PLANTED');
  write('docs/clean.md', 'clean');
  git('add', 'docs');
  const { ok, output } = commit();
  assert.equal(ok, false);
  assert.match(output, /^ {2}docs\/sub dir\/café\.md$/m);
  assert.match(output, /layer-a \[zero-width\]/);
  assert.doesNotMatch(output, /clean\.md/);
});

test('commits a clean file and a deletion', t => {
  const { git, write, commit } = repo(t);
  write('a.md', 'clean');
  git('add', 'a.md');
  assert.deepEqual(commit().ok, true);
  git('rm', '-q', 'a.md');
  assert.equal(commit().ok, true);
});

test('reads the staged content, not the working tree', t => {
  const { git, write, commit } = repo(t);
  write('a.md', 'PLANTED');
  git('add', 'a.md');
  write('a.md', 'clean');
  refused(commit(), WATERMARK);
  git('add', 'a.md');
  write('a.md', 'PLANTED');
  assert.equal(commit().ok, true);
});

test('reads the content that commit -a and commit <path> would record', t => {
  const { git, write, commit } = repo(t);
  write('a.md', 'clean');
  git('add', 'a.md');
  assert.equal(commit().ok, true);
  write('a.md', 'PLANTED');
  refused(commit('-a'), WATERMARK);
  refused(commit('--', 'a.md'), WATERMARK);
});

test('warns once and commits when the inspector is not configured or is missing', t => {
  const { git, write, commit } = repo(t, { inspector: null });
  write('a.md', 'PLANTED');
  git('add', 'a.md');
  const unset = commit();
  assert.equal(unset.ok, true);
  assert.equal(unset.output.match(/watermark check skipped/g).length, 1);
  assert.match(unset.output, /docvault\.watermarkCheck/);

  git('config', 'docvault.watermarkCheck', '../missing.py');
  write('b.md', 'PLANTED');
  git('add', 'b.md');
  const missing = commit();
  assert.equal(missing.ok, true);
  assert.match(missing.output, /watermark check skipped.*missing\.py is not a file/);
});

test('warns and commits when the inspector path is a directory', t => {
  const { root, git, write, commit } = repo(t);
  git('config', 'docvault.watermarkCheck', path.dirname(root));
  write('a.md', 'PLANTED');
  git('add', 'a.md');
  const { ok, output } = commit();
  assert.equal(ok, true, output);
  assert.match(output, /watermark check skipped.*is not a file/);
});

test('takes a relative inspector path from the repository root', t => {
  const { git, write, commit } = repo(t);
  git('config', 'docvault.watermarkCheck', '../check.py');
  write('a.md', 'clean');
  git('add', 'a.md');
  const clean = commit();
  assert.equal(clean.ok, true, clean.output);
  assert.doesNotMatch(clean.output, /warning/);
  write('a.md', 'PLANTED');
  git('add', 'a.md');
  const planted = commit();
  assert.equal(planted.ok, false);
  assert.match(planted.output, /refused by the watermark check/);
});

test('warns, shows the error and commits when the inspector could not finish', t => {
  const { git, write, commit } = repo(t);
  write('a.md', 'USAGE');
  git('add', 'a.md');
  const { ok, output } = commit();
  assert.equal(ok, true, output);
  assert.match(output, /warning: the watermark check could not finish \(exit 2\)/);
  assert.match(output, /not a file: x/);
});

test('refuses on fast-check exit 2, with its errors, and runs it in staged mode', t => {
  const { git, write, commit } = repo(t, { fastCheck: 'console.error(`E999 staged=${process.env.FAST_VERIFY_STAGED}`); process.exit(2)' });
  write('a.md', 'clean');
  git('add', 'a.md');
  const { ok, output } = commit();
  assert.equal(ok, false);
  assert.match(output, /E999 staged=1/);
});

test('refuses when the fast check itself crashes', t => {
  const { git, write, commit } = repo(t, { fastCheck: 'throw new Error("broken")' });
  write('a.md', 'clean');
  git('add', 'a.md');
  refused(commit(), /refused by the fast check \(exit 1\)[^]*Error: broken/);
});

test('reports the watermark check and the fast check when both fail', t => {
  const { git, write, commit } = repo(t, { fastCheck: 'console.error("E999 planted"); process.exit(2)' });
  write('a.md', 'PLANTED');
  git('add', 'a.md');
  const result = commit();
  refused(result, WATERMARK);
  refused(result, /refused by the fast check \(exit 2\)[^]*E999 planted/);
});

test('removes the exported copy after a pass, a refusal and an inspector error', t => {
  const { root, git, write, commit } = repo(t);
  for (const [text, ok] of [['clean', true], ['PLANTED', false], ['USAGE', true]]) {
    write('a.md', text);
    git('add', 'a.md');
    assert.equal(commit().ok, ok, text);
  }
  const dirs = readFileSync(path.join(root, '..', 'export-dirs.txt'), 'utf8').trim().split(/\r?\n/);
  assert.equal(dirs.length, 3);
  for (const dir of dirs) {
    assert.match(path.basename(dir), /^docvault-staged-/);
    assert.equal(existsSync(dir), false, dir);
  }
});

test('--no-verify skips the hook', t => {
  const { git, write, commit } = repo(t);
  write('a.md', 'PLANTED');
  git('add', 'a.md');
  assert.equal(commit('--no-verify').ok, true);
});

// The real fast-verify.mjs. The mobile area is used because its one check is an npm script a fixture can define.
function fastVerify(t, typecheck = 'node -e "console.log(\'TS1234 planted\');process.exit(1)"') {
  const made = repo(t, { fastCheck: null });
  made.write('.gitignore', 'node_modules/\n');
  made.write('mobile/package.json', JSON.stringify({ scripts: { typecheck } }));
  made.write('mobile/node_modules/x', '');
  const run = env => spawnSync('node', ['.claude/hooks/fast-verify.mjs'], { cwd: made.root, env: { ...ENV, ...env }, input: '{}', encoding: 'utf8' });
  return { ...made, run };
}

test('fast-verify staged mode looks only at staged files; the Stop hook still looks at all of them', t => {
  const { git, write, run } = fastVerify(t);
  write('mobile/a.ts', 'export {}');
  assert.equal(run({}).status, 2);
  assert.equal(run({ FAST_VERIFY_STAGED: '1' }).status, 0);
  git('add', 'mobile/a.ts');
  const staged = run({ FAST_VERIFY_STAGED: '1' });
  assert.equal(staged.status, 2);
  assert.match(staged.stderr, /TS1234 planted/);
});

test('a failing fast check refuses a real commit, and a docs-only commit skips it', t => {
  const { git, write, commit } = fastVerify(t);
  write('mobile/a.ts', 'export {}');
  write('a.md', 'clean');
  git('add', 'a.md');
  assert.equal(commit().ok, true);
  git('add', 'mobile/a.ts');
  const { ok, output } = commit();
  assert.equal(ok, false);
  assert.match(output, /mobile: typecheck/);
});

test('fast-verify staged mode says when an area could not be checked; the Stop hook stays quiet', t => {
  const { root, git, write, run } = fastVerify(t);
  rmSync(path.join(root, 'mobile', 'node_modules'), { recursive: true });
  write('mobile/a.ts', 'export {}');
  git('add', 'mobile/a.ts');
  const staged = run({ FAST_VERIFY_STAGED: '1' });
  assert.equal(staged.status, 0);
  assert.match(staged.stderr, /mobile: typecheck not run/);
  const stop = run({});
  assert.equal(stop.status, 0);
  assert.equal(stop.stderr, '');
});

test('a deletion-only commit runs the fast check for its area and skips the watermark check', t => {
  const { git, write, commit } = fastVerify(t);
  write('mobile/a.ts', 'PLANTED');
  git('add', 'mobile/a.ts');
  assert.equal(commit('--no-verify').ok, true);
  git('rm', '-q', 'mobile/a.ts');
  const { ok, output } = commit();
  assert.equal(ok, false);
  assert.match(output, /mobile: typecheck/);
  assert.doesNotMatch(output, /watermark/);
});

test('moving code out of an area still checks the area it left', t => {
  const { git, write, commit, run } = fastVerify(t);
  write('mobile/a.ts', 'export const value = 1;\n');
  git('add', 'mobile/a.ts');
  assert.equal(commit('--no-verify').ok, true);
  write('docs/keep.md', 'clean');
  git('mv', 'mobile/a.ts', 'docs/a.ts');
  assert.equal(run({ FAST_VERIFY_STAGED: '1' }).status, 2);
});

test('staged mode runs the frontend checks together and reports both failures; the Stop hook runs them in turn', t => {
  const { root, git, write, run } = fastVerify(t);
  // Logs its start and end. In staged mode it waits for the other check to start, so the order proves they overlap.
  write('frontend/fake.cjs', `const fs = require('node:fs');
const [name, other] = process.argv.slice(2);
const log = 'order.log';
fs.appendFileSync(log, name + ' start\\n');
const end = Date.now() + 15000;
while (process.env.FAST_VERIFY_STAGED && !fs.readFileSync(log, 'utf8').includes(other + ' start') && Date.now() < end);
fs.appendFileSync(log, name + ' end\\n');
console.log(name + ' planted failure');
process.exit(1);
`);
  write('frontend/package.json', JSON.stringify({ scripts: { lint: 'node fake.cjs lint tsc' } }));
  write('frontend/node_modules/.bin/tsc', '#!/bin/sh\nexec node fake.cjs tsc lint\n');
  chmodSync(path.join(root, 'frontend/node_modules/.bin/tsc'), 0o755);
  write('frontend/node_modules/.bin/tsc.cmd', '@node fake.cjs tsc lint\r\n');
  write('frontend/a.ts', 'export {}');
  git('add', 'frontend/a.ts');
  const order = () => readFileSync(path.join(root, 'frontend/order.log'), 'utf8').trim().split('\n');

  const staged = run({ FAST_VERIFY_STAGED: '1' });
  assert.equal(staged.status, 2);
  assert.match(staged.stderr, /## frontend: tsc[^]*tsc planted failure[^]*## frontend: lint[^]*lint planted failure/);
  assert.deepEqual(order().slice(0, 2).sort(), ['lint start', 'tsc start']);

  rmSync(path.join(root, 'frontend/order.log'));
  const stop = run({});
  assert.equal(stop.status, 2);
  assert.match(stop.stderr, /tsc planted failure[^]*lint planted failure/);
  assert.deepEqual(order(), ['tsc start', 'tsc end', 'lint start', 'lint end']);
});

test('a symlink replaced by a regular file is scanned and checked', t => {
  const { root, git, write, commit } = fastVerify(t);
  // Set the modes in the index directly, because Windows may not be able to create symlinks.
  const stage = (mode, text) => {
    write('mobile/a.ts', text);
    const id = git('hash-object', '-w', 'mobile/a.ts').stdout.trim();
    assert.equal(git('update-index', '--add', '--cacheinfo', `${mode},${id},mobile/a.ts`).status, 0);
  };
  stage('120000', 'b.ts');
  assert.equal(commit('--no-verify').ok, true);
  stage('100644', 'PLANTED');
  assert.match(git('diff', '--cached', '--name-status').stdout, /^T\tmobile\/a\.ts/, root);
  const { ok, output } = commit();
  assert.equal(ok, false);
  assert.match(output, /refused by the watermark check/);
  assert.match(output, /mobile: typecheck/);
});

test('a failing check that mentions a missing file or tool is still a failure', t => {
  for (const text of ['ENOENT', 'No module named x', 'command not found', 'x is not recognized as']) {
    const { git, write, run } = fastVerify(t, `node -e "console.error('${text}');process.exit(1)"`);
    write('mobile/a.ts', 'export {}');
    git('add', 'mobile/a.ts');
    for (const env of [{}, { FAST_VERIFY_STAGED: '1' }]) {
      const result = run(env);
      assert.equal(result.status, 2, `${text} ${JSON.stringify(env)}`);
      assert.ok(result.stderr.includes(text));
    }
  }
});

test('a command that cannot start is skipped', t => {
  const { root, git, write, run } = fastVerify(t);
  write('backend/a.py', 'x = 1');
  git('add', 'backend/a.py');
  // Only git, node and the shell are on PATH, so neither ruff nor python can start.
  const bin = path.join(root, '..', 'bin');
  mkdirSync(bin);
  let PATH = bin;
  if (process.platform === 'win32') {
    const gitDir = path.dirname(spawnSync('where', ['git'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0]);
    PATH = [bin, gitDir, path.join(process.env.SystemRoot, 'System32')].join(path.delimiter);
  } else {
    for (const name of ['git', 'sh']) symlinkSync(spawnSync('which', [name], { encoding: 'utf8' }).stdout.trim(), path.join(bin, name));
  }
  const clean = Object.fromEntries(Object.entries(ENV).filter(([key]) => key.toUpperCase() !== 'PATH'));
  const check = env => spawnSync(process.execPath, ['.claude/hooks/fast-verify.mjs'], { cwd: root, env: { ...clean, PATH, ...env }, input: '{}', encoding: 'utf8' });
  const staged = check({ FAST_VERIFY_STAGED: '1' });
  assert.equal(staged.status, 0, staged.stderr);
  assert.match(staged.stderr, /backend: ruff not run, tool not installed/);
  const stop = check({});
  assert.equal(stop.status, 0, stop.stderr);
  assert.equal(stop.stderr, '');
});

test('the python -m ruff fallback is skipped only when ruff itself is missing', t => {
  const { root, git, write } = fastVerify(t);
  write('backend/a.py', 'x = 1');
  git('add', 'backend/a.py');
  // A fake ruff that is missing, and a fake python that prints what each case needs.
  const bin = path.join(root, '..', 'bin');
  mkdirSync(bin);
  const fake = (name, text) => {
    if (process.platform === 'win32') writeFileSync(path.join(bin, `${name}.cmd`), `@echo ${text} 1>&2\r\n@exit 1\r\n`);
    else {
      writeFileSync(path.join(bin, name), name === 'ruff' ? '#!/bin/sh\nexit 127\n' : `#!/bin/sh\necho '${text}' >&2\nexit 1\n`);
      chmodSync(path.join(bin, name), 0o755);
    }
  };
  fake('ruff', "'ruff' is not recognized as an internal or external command,");
  const pathKey = Object.keys(ENV).find(key => key.toUpperCase() === 'PATH');
  const check = () => spawnSync('node', ['.claude/hooks/fast-verify.mjs'],
    { cwd: root, env: { ...ENV, [pathKey]: `${bin}${path.delimiter}${ENV[pathKey]}`, FAST_VERIFY_STAGED: '1' }, input: '{}', encoding: 'utf8' });
  fake('python', 'python: No module named ruff');
  const missing = check();
  assert.equal(missing.status, 0, missing.stderr);
  assert.match(missing.stderr, /backend: ruff not run, tool not installed/);
  fake('python', 'python: No module named other');
  assert.equal(check().status, 2);
});

test('maps findings to repository paths when one staged path is the end or start of another', t => {
  const files = ['a/b.md', 'a/b.md.txt', 'c/a/b.md'];
  const native = files.map(file => `  ${path.normalize(file)}\n`).join('');
  assert.equal(repoPaths(native, files), files.map(file => `  ${file}\n`).join(''));

  const { git, write, commit } = repo(t);
  for (const file of files) write(file, 'PLANTED');
  git('add', 'a', 'c');
  const { ok, output } = commit();
  assert.equal(ok, false);
  assert.deepEqual(output.match(/^ {2}\S.*$/gm), files.map(file => `  ${file}`));
});
