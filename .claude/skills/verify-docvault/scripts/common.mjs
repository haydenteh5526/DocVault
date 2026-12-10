// Shared by stack.mjs and drive.mjs: paths, the Compose project name and argument checks.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO = path.resolve(SKILL_DIR, '..', '..', '..');
export const STATE_DIR = path.join(REPO, 'evaluation', 'visual-proof', '.stacks');

// Six hex characters of this checkout's path, so two worktrees using the same run id get different
// projects, volumes and image names, and one worktree's `down` can never reach another's stack.
export const CHECKOUT = createHash('sha256').update(REPO.toLowerCase()).digest('hex').slice(0, 6);

export function fail(message) {
  console.error(`FAIL ${message}`);
  process.exit(1);
}

export function checkRun(run) {
  if (typeof run !== 'string' || !/^[a-z0-9][a-z0-9-]{0,20}$/.test(run)) fail('--run must be 1 to 21 lower-case letters, digits and dashes');
  return run;
}

export const projectName = run => `dvverify-${checkRun(run)}-${CHECKOUT}`;
export const statePath = project => path.join(STATE_DIR, `${project}.json`);

/** The value after a flag, or a clear failure when the flag is last or followed by another flag. */
export function valueAfter(args, i) {
  const value = args[i + 1];
  if (value === undefined || value.startsWith('--')) fail(`${args[i]} needs a value`);
  return value;
}
