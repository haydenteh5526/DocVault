---
name: verify-docvault
description: Launch a disposable, keyless DocVault stack (FastAPI, Postgres/pgvector, worker, React web app) in Docker, check it, and drive the web UI with headless Playwright at desktop 1366×768 and phone 390×844 to prove a change works, saving screenshots, ARIA snapshots and API read-backs under evaluation/visual-proof/<branch>/. Use before saying a DocVault change is done, when capturing visual proof for a UI change, or when asked to run, start, check or screenshot DocVault.
---

# Verify DocVault

DocVault's user surface is the React web app (`frontend/`), which talks to the FastAPI backend (`backend/`) through the Vite proxy at `/api`. The Expo app in `mobile/` is out of scope here: its own checks are in [mobile/AGENTS.md](../../../mobile/AGENTS.md).

This skill gives every session the same safe way to start, check, drive and tear down the app. All commands run from the repo root. The helpers are Node scripts, so they work the same in PowerShell and Git Bash.

## Safety rules

- **Keyless, always.** Never start a verification stack with plain `docker compose up`. The repo's `.env` can hold real Resend, Mistral and Gemini keys, and an earlier run leaked them into a test stack. `stack.mjs` launches with [compose.verify.yml](compose.verify.yml), which resets `env_file` (so `.env` never reaches a container), passes `--env-file verify.env` (so `.env` is not read for interpolation either) and sets every outside-service setting to blank. `up` and `doctor` both fail if any of those settings is set inside `api` or `worker`.
- **Only drive what you started.** The project is always `dvverify-<run>-<checkout>`, where `<checkout>` is six hex characters of this checkout's path, so two worktrees never share a project, volume or image name. The script refuses any other name and never touches `dvdemo` (3100), `dvfriday` (3700), `docvault`, or another session's `i48…` stack. `doctor` and `down` act only on a project that `up` recorded in this checkout and whose containers were started from it.
- **Disposable data only.** `up` seeds two synthetic accounts (`verify-<run>-1@example.com`, `verify-<run>-2@example.com`) with random passwords, stored in the Git-ignored state file. Never sign in with the owner's demo account here, and never upload private documents.
- **Headless Playwright only**, through `chromium` from `@playwright/test` with `headless: true`. Never the Playwright MCP plugin, `channel: 'chrome'`, `headless: false` or the owner's Chrome.
- **€0.** No AI keys, no local model downloads (`OLLAMA_URL` is blank, as in CI). OCR is local Tesseract, email goes to the stack's own Mailpit, DocBot uses its keyword router and no-key reply.

## Launch

Prerequisites, once per checkout: Docker running with Compose 2.24 or newer (the override uses `!reset` and `!override`), Node 22, and `npm ci` plus `npx playwright install chromium` in `frontend/`.

```
node .claude/skills/verify-docvault/scripts/stack.mjs up
```

It builds the images, starts `api worker web db storage redis mailpit ollama` from empty project volumes, waits for `/health/ready` (database and storage ok), runs `alembic upgrade head`, seeds the two accounts with `backend/scripts/seed_e2e_user.py`, then waits until the web app serves `/login` and account 1 can sign in through the web proxy. It is ready only when it prints:

```
READY dvverify-main-<checkout>: web http://127.0.0.1:3981  api http://127.0.0.1:8981  mailpit http://127.0.0.1:8982
```

A first build takes a few minutes; later ones reuse the Docker build cache. The default ports are web 3981, API 8981, Mailpit 8982 and storage 8983, all bound to 127.0.0.1; db, redis and ollama publish nothing. For a second stack beside the first, pick a run id and free ports:

```
node .claude/skills/verify-docvault/scripts/stack.mjs up --run b --web-port 3991 --api-port 8991 --mail-port 8992 --s3-port 8993
```

Pass the same `--run` to every later command. If `up` fails half-way, run `down` (below) before trying again: the state file is written before anything starts, so `down` can clean up a broken launch.

`backend/` and `frontend/src` are mounted into the containers, so code edits show up live (uvicorn `--reload`, Vite HMR). Changes to `requirements.txt`, `package.json` or a Dockerfile need `down` and `up` again.

## Doctor

Read-only, except one sign-in that adds a session row to the disposable account. Run it first whenever something looks off, and before trusting a stack you did not just launch:

```
node .claude/skills/verify-docvault/scripts/stack.mjs doctor
```

It checks that every service is running, that the web port belongs to this project, `/health/ready`, migrations at head (`alembic current`), that every outside-service key is blank in `api` and `worker`, that account 1 signs in, and that `HEAD` matches the revision the stack was launched at. It ends with `DOCTOR ok dvverify-main-<checkout>`, or lists each failed check and exits 1.

## Drive

```
node .claude/skills/verify-docvault/scripts/drive.mjs                       # all journeys, desktop and phone
node .claude/skills/verify-docvault/scripts/drive.mjs upload-extraction     # one journey
node .claude/skills/verify-docvault/scripts/drive.mjs warranties --project phone
```

Run only the journeys your change touches. The two viewports don't cover the 820×1180 and 1920×1080 fit shots that AGENTS.md asks for on a UI change, so take those with a short headless script against the same stack.

`drive.mjs` reads the state file, sets `E2E_BASE_URL`, `E2E_EMAIL`, `E2E_PASSWORD`, `E2E_EMAIL_2`, `E2E_PASSWORD_2`, `E2E_MAILPIT_URL` and `VERIFY_EVIDENCE_DIR`, and runs the frontend's own Playwright with [playwright.verify.config.ts](playwright.verify.config.ts). That config has two projects, `desktop` (1366×768) and `phone` (390×844), one worker and no retries, so a flaky step fails instead of hiding.

The journeys live in [journeys/](journeys/), one per feature in the map. [journeys/support.ts](journeys/support.ts) holds the shared steps, taken from `frontend/e2e` (`app.spec.ts`, `docbot.spec.ts`, `phone.spec.ts`) with the same role and label selectors, and signs in with that suite's own `submitSignIn` helper (`frontend/e2e/signInSubmit.ts`), which waits out the 10-a-minute sign-in limit. To prove a new change, add a `*.journey.ts` next to them that uses `support.ts`, and add or update its page in the [feature map](features/README.md).

To run the repo's full e2e suite against this stack instead, print the variables and run Playwright from `frontend/`:

```
node .claude/skills/verify-docvault/scripts/stack.mjs env
```

To type-check the journeys: `frontend/node_modules/.bin/tsc -p .claude/skills/verify-docvault`.

## Evidence

Each `drive.mjs` run writes to `evaluation/visual-proof/<branch>/verify-docvault/<UTC timestamp>/`, which Git ignores, and prints the path on its last line (`PASS evidence: …` or `FAIL evidence: …`):

- `<feature>/<desktop|phone>/NN-<step>.png` is a screenshot at that viewport, and `NN-<step>.aria.yml` is the ARIA snapshot of `<main>` at the same moment.
- `<feature>/<desktop|phone>/NN-<name>.json` is the side effect, read back through the API (the stored document, saved reminders, the 404 after a delete).
- `results.json` is Playwright's machine-readable result. `playwright-output/` keeps a trace and a failure screenshot for any failed test.

Proof standards:

- Drive the real user path: the login form, the Upload page, the row menu, the DocBot composer, the bill's Reminder panel. `support.ts` uses the API only to arrange a precondition (the documents list journey creates its row through the API) and to read the result back, never to perform the action under test.
- Capture the action and the result: a screenshot before and after the step that matters, not only the final screen.
- Check the side effect as well as the screen: every journey reads stored state back through the API and records it.
- No mocks. Nothing in the stack talks to an outside service, so there is nothing to mock.
- Screenshots show the viewport. `shot()` asks for a full-page image, but the app scrolls inside its own panes, so the page is never taller than the window. Journeys scroll the element under test into view before each shot.

For a UI change, the [AGENTS.md visual-proof rules](../../../AGENTS.md#uiux-visual-proof) still apply: the screenshots go in the PR's proof table and `design-reviewer` sees them before the owner does.

## Cleanup

```
node .claude/skills/verify-docvault/scripts/stack.mjs down
```

It removes this project's containers, its volumes (database, storage, models), its network and the images built for it (`--rmi local`), then deletes the state file. Nothing else is touched: no other project, no shared image, and never `evaluation/visual-proof/`, so the evidence survives. Journeys delete the documents, conversations and reminders they create in `finally` blocks, so a stack can be reused between runs.

Run `down` after every run, including a failed launch or a failed journey. If the state file is gone but containers remain, `docker compose ls` shows them. Remove them only if their name ends in this checkout's `-<checkout>` suffix and you started them in this session.

## Helpers

| File | What it does |
| --- | --- |
| [scripts/stack.mjs](scripts/stack.mjs) | `up`, `doctor`, `down`, `env` for one `dvverify-<run>-<checkout>` stack |
| [scripts/common.mjs](scripts/common.mjs) | Paths, the project name and argument checks shared by both scripts |
| [scripts/drive.mjs](scripts/drive.mjs) | Runs journeys headless at both viewports and prints the evidence folder |
| [compose.verify.yml](compose.verify.yml) | The keyless override: no `.env`, blank keys, local-only ports |
| [verify.env](verify.env) | Port defaults for interpolation, used instead of `.env` |
| [playwright.verify.config.ts](playwright.verify.config.ts) | Desktop and phone projects, evidence paths |
| [journeys/](journeys/) | One journey per mapped feature, plus `support.ts` |
| [features/](features/README.md) | The feature map: what each feature is and how to prove it |

## Proven on

10 Dec 2026, Windows 11 with Docker Desktop (Compose v5.7) and Node 22, from an empty project on this checkout: `up`, `doctor`, all five journeys at both viewports, `down`, with the evidence still on disk afterwards. The stand-in was a local Docker stack, which is the same thing the skill targets, so no setup step is unverified. A Linux or macOS host has not been tried.
