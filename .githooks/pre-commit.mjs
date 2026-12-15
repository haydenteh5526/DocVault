// Pre-commit checks for every tool that commits here. Enable once per clone: git config core.hooksPath .githooks
//   1. Watermark check on the staged content (hidden Unicode, AI metadata, C2PA).
//   2. The repo's fast check (.claude/hooks/fast-verify.mjs) for the areas with staged code.
// Exit 1 refuses the commit. Tests: node --test .githooks/pre-commit.test.mjs
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCAN_EXT = new Set(['.md', '.txt', '.json', '.yml', '.yaml', '.ts', '.tsx', '.py', '.html', '.docx', '.pdf',
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg']);
const BATCH_CHARS = 20_000; // Windows allows about 32,000 characters on one command line.

const say = text => process.stderr.write(`${text.trimEnd()}\n`);

export const scannable = files => files.filter(file => SCAN_EXT.has(path.extname(file).toLowerCase()));

export function batches(files) {
  const out = [];
  let size = Infinity;
  for (const file of files) {
    if (size + file.length > BATCH_CHARS) {
      out.push([]);
      size = 0;
    }
    out.at(-1).push(file);
    size += file.length + 3;
  }
  return out;
}

/** Puts repository paths back into the inspector's output. One pass, longest path first, so paths that contain others stay whole. */
export function repoPaths(output, files) {
  const byNative = new Map(files.map(file => [path.normalize(file), file]));
  const names = [...byNative.keys()].sort((a, b) => b.length - a.length).map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return output.replace(new RegExp(names.join('|'), 'g'), name => byNative.get(name));
}

function git(args, options = {}) {
  const result = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr || result.error}`);
  return result.stdout;
}

function findPython() {
  // Run each one: on Windows `python3` can be a Store shortcut that exists but is not Python.
  return [['py', '-3'], ['python3'], ['python']].find(([command, ...args]) =>
    spawnSync(command, [...args, '-c', 'import sys; sys.exit(sys.version_info[0] != 3)']).status === 0);
}

/** True when the commit may go ahead. */
function watermarkCheck(root, staged) {
  const files = scannable(staged);
  if (!files.length) return true;
  const configured = spawnSync('git', ['config', '--type=path', '--get', 'docvault.watermarkCheck'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  const skip = why => {
    say(`pre-commit: warning: watermark check skipped, ${why}`);
    return true;
  };
  if (!configured) return skip('git config docvault.watermarkCheck is not set (see README)');
  const inspector = path.resolve(root, configured);
  if (!statSync(inspector, { throwIfNoEntry: false })?.isFile()) return skip(`${inspector} is not a file`);
  const python = findPython();
  if (!python) return skip('Python 3 was not found');

  const temp = mkdtempSync(path.join(tmpdir(), 'docvault-staged-'));
  try {
    // Export from the index, so a file edited after `git add` is judged on what will be committed.
    // core.symlinks=false writes a link as a small text file instead of pointing outside the export.
    git(['-c', 'core.symlinks=false', 'checkout-index', '-z', '--stdin', `--prefix=${temp.replaceAll('\\', '/')}/`],
      { cwd: root, input: files.join('\0') });
    let ok = true;
    for (const batch of batches(files)) {
      // Relative paths from the export folder, so findings already carry the repository path.
      const result = spawnSync(python[0], [...python.slice(1), inspector, '--', ...batch],
        { cwd: temp, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
      const output = repoPaths(`${result.stdout ?? ''}${result.stderr ?? ''}`, batch);
      if (result.status === 1) say('pre-commit: commit refused by the watermark check.');
      else if (result.status !== 0) say(`pre-commit: warning: the watermark check could not finish (exit ${result.status ?? result.error?.code}), so these files were not checked.`);
      if (output.trim()) say(output);
      if (result.status === 1) ok = false;
    }
    return ok;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** True when the commit may go ahead. */
function fastCheck(root) {
  const result = spawnSync(process.execPath, [path.join(root, '.claude', 'hooks', 'fast-verify.mjs')], {
    cwd: root, encoding: 'utf8', input: JSON.stringify({ cwd: root }), env: { ...process.env, FAST_VERIFY_STAGED: '1' },
  });
  if (result.status !== 0) say(`pre-commit: commit refused by the fast check (exit ${result.status}).`);
  if (result.stderr) say(result.stderr);
  return result.status === 0;
}

function main() {
  const root = path.normalize(git(['rev-parse', '--show-toplevel']).trim());
  const staged = git(['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMRT'], { cwd: root }).split('\0').filter(Boolean);
  // Deleted files have nothing to scan, but the fast check makes its own list and counts them.
  // Run both even if the first fails, so one attempt shows everything to fix.
  const results = [watermarkCheck(root, staged), fastCheck(root)];
  return results.every(Boolean) ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
