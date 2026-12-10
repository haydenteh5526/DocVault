#!/usr/bin/env node
// Disposable, keyless DocVault stack for verification.
//
//   node .claude/skills/verify-docvault/scripts/stack.mjs up     [--run <id>] [--web-port N --api-port N --mail-port N --s3-port N]
//   node .claude/skills/verify-docvault/scripts/stack.mjs doctor [--run <id>]
//   node .claude/skills/verify-docvault/scripts/stack.mjs down   [--run <id>]
//   node .claude/skills/verify-docvault/scripts/stack.mjs env    [--run <id>]   # print the E2E_* variables for this stack
//
// The Compose project is always "dvverify-<run>-<checkout>" (default run id "main"; <checkout> is six hex
// characters of this checkout's path). The script refuses to touch any other project, and `doctor` and `down`
// act only on a project that `up` recorded in this checkout's state file and whose containers were started from it.
// State (ports, seeded disposable accounts, git revision) lives in evaluation/visual-proof/.stacks/, which Git ignores.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { REPO, SKILL_DIR, STATE_DIR, checkRun, fail, projectName, statePath, valueAfter } from './common.mjs';

// Stacks this script must never touch, whatever the run id says.
const PROTECTED = ['dvdemo', 'dvfriday', 'docvault'];
// Outside-service settings that must be blank inside api and worker.
const KEYS = [
  'GEMINI_API_KEY', 'GROQ_API_KEY', 'MISTRAL_API_KEY', 'RESEND_API_KEY', 'LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY',
  'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'COGNITO_DOMAIN', 'COGNITO_CLIENT_ID', 'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'SMTP_USER', 'SMTP_PASS', 'OLLAMA_URL', 'ANSWER_MODEL', 'ASSISTANT_MODEL',
];

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const opts = { run: 'main', webPort: 3981, apiPort: 8981, mailPort: 8982, s3Port: 8983 };
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i].replace(/^--/, '').replace(/-(\w)/g, (_, c) => c.toUpperCase());
    if (!rest[i].startsWith('--') || !(key in opts)) fail(`Unknown option ${rest[i]}`);
    const value = valueAfter(rest, i);
    if (key === 'run') opts.run = checkRun(value);
    else {
      const port = Number(value);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) fail(`${rest[i]} must be a port from 1024 to 65535`);
      opts[key] = port;
    }
  }
  return { command, opts, project: projectName(opts.run) };
}

/** Fails unless every container of the project was started from this checkout. */
function ownedHere(project) {
  const dirs = spawnSync('docker', ['ps', '-a', '--filter', `label=com.docker.compose.project=${project}`,
    '--format', '{{.Label "com.docker.compose.project.working_dir"}}'], { encoding: 'utf8' }).stdout.split('\n').map(s => s.trim()).filter(Boolean);
  const other = dirs.find(dir => path.resolve(dir).toLowerCase() !== REPO.toLowerCase());
  if (other) fail(`${project} has containers started from ${other}, not this checkout; nothing done`);
  return dirs.length;
}

const readState = project => (existsSync(statePath(project)) ? JSON.parse(readFileSync(statePath(project), 'utf8')) : null);

function guard(project) {
  if (!project.startsWith('dvverify-') || PROTECTED.includes(project)) fail(`refusing to touch project ${project}`);
}

function compose(project, ports, args, { capture = false, allowFail = false } = {}) {
  const env = {
    ...process.env,
    VERIFY_WEB_PORT: String(ports.web), VERIFY_API_PORT: String(ports.api),
    VERIFY_MAIL_PORT: String(ports.mail), VERIFY_S3_PORT: String(ports.s3),
  };
  const full = [
    'compose', '-p', project, '--project-directory', REPO,
    '--env-file', path.join(SKILL_DIR, 'verify.env'),
    '-f', path.join(REPO, 'docker-compose.yml'), '-f', path.join(SKILL_DIR, 'compose.verify.yml'),
    ...args,
  ];
  const result = spawnSync('docker', full, { cwd: REPO, env, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit' });
  if (result.status !== 0 && !allowFail) {
    if (capture) console.error(result.stderr);
    fail(`docker ${args.slice(0, 2).join(' ')} exited ${result.status}`);
  }
  return result;
}

function git(args) {
  return spawnSync('git', args, { cwd: REPO, encoding: 'utf8' }).stdout.trim();
}

function portFree(port) {
  return new Promise(resolve => {
    const server = net.createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });
}

async function waitFor(label, check, timeoutS) {
  const end = Date.now() + timeoutS * 1000;
  let last = '';
  while (Date.now() < end) {
    try {
      const result = await check();
      if (result === true) return;
      last = String(result);
    } catch (error) {
      last = error.message;
    }
    await new Promise(r => setTimeout(r, 2000));
  }
  fail(`${label} not ready after ${timeoutS}s (${last})`);
}

async function ready(apiPort) {
  const response = await fetch(`http://127.0.0.1:${apiPort}/health/ready`);
  const body = await response.json();
  return response.ok && body.checks?.database === 'ok' && body.checks?.storage === 'ok' ? true : JSON.stringify(body.checks ?? body);
}

async function signIn(state, account) {
  const response = await fetch(`http://127.0.0.1:${state.ports.web}/api/v1/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: account.email, password: account.password }),
  });
  return response.status === 200 && (await response.json()).access_token ? true : `login returned ${response.status}`;
}

function keyReport(state, service) {
  const script = `import os,json;print(json.dumps({k:bool(os.environ.get(k)) for k in ${JSON.stringify(KEYS)}}))`;
  const out = compose(state.project, state.ports, ['exec', '-T', service, 'python', '-c', script], { capture: true }).stdout;
  return JSON.parse(out.trim().split('\n').pop());
}

async function up({ opts, project }) {
  guard(project);
  const ports = { web: opts.webPort, api: opts.apiPort, mail: opts.mailPort, s3: opts.s3Port };
  if (readState(project)) fail(`${project} is already recorded; run doctor, or down first`);
  const existing = spawnSync('docker', ['ps', '-aq', '--filter', `label=com.docker.compose.project=${project}`], { encoding: 'utf8' }).stdout.trim();
  if (existing) fail(`containers for ${project} exist but this script has no record of them; choose another --run`);
  for (const [name, port] of Object.entries(ports)) {
    if (!(await portFree(port))) fail(`port ${port} (${name}) is in use; pass --${name}-port`);
  }

  const password = () => `Verify-${randomBytes(9).toString('base64url')}`;
  const state = {
    project, ports, startedAt: new Date().toISOString(), revision: git(['rev-parse', 'HEAD']), branch: git(['rev-parse', '--abbrev-ref', 'HEAD']),
    accounts: [
      { email: `verify-${opts.run}-1@example.com`, password: password() },
      { email: `verify-${opts.run}-2@example.com`, password: password() },
    ],
  };
  mkdirSync(STATE_DIR, { recursive: true });
  // Recorded before anything starts, so `down` can clean up a launch that fails half-way.
  writeFileSync(statePath(project), JSON.stringify(state, null, 2));

  console.log(`Starting ${project} (web ${ports.web}, api ${ports.api}, mailpit ${ports.mail}, storage ${ports.s3})`);
  compose(project, ports, ['up', '-d', '--build']);
  await waitFor('API /health/ready', () => ready(ports.api), 240);
  console.log('Running migrations');
  compose(project, ports, ['exec', '-T', 'api', 'alembic', 'upgrade', 'head']);
  console.log('Seeding two verified disposable accounts');
  for (const account of state.accounts) {
    compose(project, ports, ['exec', '-T', '-e', 'ALLOW_E2E_SEED=true', '-e', `E2E_SEED_EMAIL=${account.email}`, '-e', `E2E_SEED_PASSWORD=${account.password}`,
      'api', 'python', 'scripts/seed_e2e_user.py']);
  }
  await waitFor('web app', async () => ((await fetch(`http://127.0.0.1:${ports.web}/login`)).ok ? true : 'not 200'), 120);
  await waitFor('sign-in through the web proxy', () => signIn(state, state.accounts[0]), 60);
  for (const service of ['api', 'worker']) {
    const set = Object.entries(keyReport(state, service)).filter(([, isSet]) => isSet).map(([k]) => k);
    if (set.length) fail(`${service} has outside-service settings set: ${set.join(', ')}`);
  }
  console.log(`READY ${project}: web http://127.0.0.1:${ports.web}  api http://127.0.0.1:${ports.api}  mailpit http://127.0.0.1:${ports.mail}`);
  console.log(`Accounts and ports: ${path.relative(REPO, statePath(project))} (disposable, Git-ignored)`);
}

async function doctor({ project }) {
  guard(project);
  const state = readState(project);
  if (!state) fail(`${project} was not started by stack.mjs (no state file)`);
  ownedHere(project);
  const results = [];
  const check = async (name, fn) => {
    try {
      const outcome = await fn();
      results.push([outcome === true ? 'ok' : 'FAIL', name, outcome === true ? '' : String(outcome)]);
    } catch (error) {
      results.push(['FAIL', name, error.message]);
    }
  };

  await check('containers running', () => {
    const out = compose(project, state.ports, ['ps', '--format', '{{.Service}} {{.State}}'], { capture: true }).stdout.trim().split('\n').filter(Boolean);
    const down = ['api', 'worker', 'web', 'db', 'storage', 'redis', 'mailpit'].filter(s => !out.some(line => line === `${s} running`));
    return down.length ? `not running: ${down.join(', ')}` : true;
  });
  await check('ports owned by this project', () => {
    const owned = compose(project, state.ports, ['port', 'web', '3000'], { capture: true, allowFail: true }).stdout.trim();
    return owned.endsWith(`:${state.ports.web}`) ? true : `web 3000 maps to "${owned}"`;
  });
  await check('API /health/ready (database, storage)', () => ready(state.ports.api));
  await check('migrations at head', () => {
    const current = compose(project, state.ports, ['exec', '-T', 'api', 'alembic', 'current'], { capture: true }).stdout;
    return /\(head\)/.test(current) ? true : `alembic current: ${current.trim() || 'none'}`;
  });
  for (const service of ['api', 'worker']) {
    await check(`${service} has every outside-service key blank`, () => {
      const set = Object.entries(keyReport(state, service)).filter(([, isSet]) => isSet).map(([k]) => k);
      return set.length ? `set: ${set.join(', ')}` : true;
    });
  }
  await check('disposable account signs in', () => signIn(state, state.accounts[0]));
  await check('same git revision as launch', () => {
    const now = git(['rev-parse', 'HEAD']);
    return now === state.revision ? true : `launched at ${state.revision.slice(0, 7)}, now ${now.slice(0, 7)} (backend and frontend/src are mounted live; rebuild if dependencies changed)`;
  });

  for (const [status, name, detail] of results) console.log(`${status.padEnd(4)} ${name}${detail ? ` - ${detail}` : ''}`);
  const failed = results.filter(([status]) => status !== 'ok').length;
  console.log(failed ? `DOCTOR ${failed} check(s) failed for ${project}` : `DOCTOR ok ${project}`);
  process.exit(failed ? 1 : 0);
}

function down({ project }) {
  guard(project);
  const state = readState(project);
  if (!state) fail(`${project} has no state file, so this script did not start it; nothing removed`);
  ownedHere(project);
  // Containers, the project's own volumes and networks, and the images built for it. Evidence is never touched.
  compose(project, state.ports, ['down', '--volumes', '--remove-orphans', '--rmi', 'local']);
  rmSync(statePath(project));
  console.log(`REMOVED ${project}. Evidence under evaluation/visual-proof/ is kept.`);
}

function env({ project }) {
  const state = readState(project);
  if (!state) fail(`${project} has no state file`);
  const [one, two] = state.accounts;
  console.log([
    `E2E_BASE_URL=http://127.0.0.1:${state.ports.web}`, `E2E_MAILPIT_URL=http://127.0.0.1:${state.ports.mail}`,
    `E2E_EMAIL=${one.email}`, `E2E_PASSWORD=${one.password}`, `E2E_EMAIL_2=${two.email}`, `E2E_PASSWORD_2=${two.password}`,
  ].join('\n'));
}

const parsed = parseArgs(process.argv.slice(2));
const commands = { up, doctor, down, env };
if (!commands[parsed.command]) fail('usage: stack.mjs up|doctor|down|env [--run <id>]');
await commands[parsed.command](parsed);
