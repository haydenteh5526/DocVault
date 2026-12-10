#!/usr/bin/env node
// Run verify-docvault journeys headless against a stack started by stack.mjs.
//
//   node .claude/skills/verify-docvault/scripts/drive.mjs [journey ...] [--run <id>] [--project desktop|phone]
//
// Journeys are the names in journeys/ without ".journey.ts" (upload-extraction, documents-list, docbot-ask,
// bill-reminder, warranties). No name runs them all. Both viewports run unless --project picks one.
// Evidence goes to evaluation/visual-proof/<branch>/verify-docvault/<timestamp>/ (Git-ignored) and is printed at the end.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { REPO, SKILL_DIR, checkRun, fail, projectName, statePath as stateFile, valueAfter } from './common.mjs';

const FRONTEND = path.join(REPO, 'frontend');

const args = process.argv.slice(2);
let run = 'main';
const projects = [];
const journeys = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--run') run = checkRun(valueAfter(args, i++));
  else if (args[i] === '--project') {
    const name = valueAfter(args, i++);
    if (!['desktop', 'phone'].includes(name)) fail('--project must be desktop or phone');
    projects.push(name);
  } else if (args[i].startsWith('--')) fail(`Unknown option ${args[i]}`);
  else journeys.push(args[i]);
}

const project = projectName(run);
const statePath = stateFile(project);
if (!existsSync(statePath)) fail(`no stack ${project}: run stack.mjs up${run === 'main' ? '' : ` --run ${run}`} first`);
for (const name of journeys) {
  if (!existsSync(path.join(SKILL_DIR, 'journeys', `${name}.journey.ts`))) {
    console.error(`FAIL unknown journey ${name}`);
    process.exit(1);
  }
}
if (!existsSync(path.join(FRONTEND, 'node_modules', '@playwright', 'test'))) {
  console.error('FAIL frontend/node_modules is missing: run `npm ci` and `npx playwright install chromium` in frontend/');
  process.exit(1);
}

const state = JSON.parse(readFileSync(statePath, 'utf8'));
const branch = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).stdout.trim().replace(/[\\/]/g, '-');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const evidence = path.join(REPO, 'evaluation', 'visual-proof', branch, 'verify-docvault', stamp);
mkdirSync(evidence, { recursive: true });

const [one, two] = state.accounts;
const env = {
  ...process.env,
  E2E_BASE_URL: `http://127.0.0.1:${state.ports.web}`,
  E2E_MAILPIT_URL: `http://127.0.0.1:${state.ports.mail}`,
  E2E_EMAIL: one.email, E2E_PASSWORD: one.password,
  E2E_EMAIL_2: two.email, E2E_PASSWORD_2: two.password,
  VERIFY_EVIDENCE_DIR: evidence,
  // The journeys live outside frontend/, so point module resolution at its node_modules.
  NODE_PATH: path.join(FRONTEND, 'node_modules'),
};

const playwright = path.join(FRONTEND, 'node_modules', '@playwright', 'test', 'cli.js');
const cli = [playwright, 'test', '--config', path.join(SKILL_DIR, 'playwright.verify.config.ts'),
  ...projects.flatMap(p => ['--project', p]), ...journeys.map(j => `${j}.journey.ts`)];
console.log(`Driving ${project} at ${env.E2E_BASE_URL}; evidence: ${path.relative(REPO, evidence)}`);
const result = spawnSync(process.execPath, cli, { cwd: FRONTEND, env, stdio: 'inherit' });
console.log(`${result.status === 0 ? 'PASS' : 'FAIL'} evidence: ${path.relative(REPO, evidence)}`);
process.exit(result.status ?? 1);
