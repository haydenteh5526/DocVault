# DocVault verification map

This folder is the maintained source for verifying what a DocVault user can do in the web app. Read this index before driving the app, then use the matching feature page as the recipe. Each page has a runnable journey in [../journeys/](../journeys/).

## Baseline preconditions

- A stack started by `node .claude/skills/verify-docvault/scripts/stack.mjs up`, so it is keyless and disposable, at `http://127.0.0.1:3981` by default.
- `stack.mjs doctor` ends with `DOCTOR ok`.
- Two verified synthetic accounts from `up`: account 1 for most journeys, account 2 for DocBot (the e2e suite keeps DocBot on its own account too).
- `frontend/node_modules` installed and Chromium installed for Playwright.
- Never drive a stack this run did not start.

## Driving conventions

- Run journeys through `scripts/drive.mjs`. It runs each at desktop 1366×768 and phone 390×844.
- Sign in through the login form. Skip the first-run tour with the two `localStorage` flags `support.ts` sets, as the e2e suite does.
- Prefer roles and accessible names (`getByRole('region', { name: 'Bill review' })`) over CSS or position. Use the same names as `frontend/e2e`.
- Move between app pages with `goInApp` (history push) or the visible links. A full reload resets in-memory state and costs time.
- Give every created document a unique name (`verify-<feature>-<project>-<timestamp>.png`) and delete it in `finally`.

## Proof and skip reporting

- Capture the action and the resulting state, not only the final screen.
- UI proof is a screenshot plus an ARIA snapshot of `<main>` at the same moment, which `evidence().shot()` saves together.
- Mutation proof is a read-back through the API, saved with `evidence().record()`.
- Evidence goes to `evaluation/visual-proof/<branch>/verify-docvault/<timestamp>/<feature>/<project>/`.
- Report an unreachable path with the step that failed and the unmet precondition. Do not report a skipped entry point as verified through another one.

## Feature entry contract

Each feature page starts with an H1 title and one paragraph describing what the user sees. It then has exactly four H2 sections, in this order:

1. `Sub-features` lists short IDs with one line each.
2. `How to get to it (user POV)` lists every entry point a user has.
3. `Driving it with Playwright` starts with `Preconditions:` and pairs each user action with its exact selector and the observable result.
4. `Gotchas` lists traps that waste or invalidate a run.

## Features

- [Overview](./overview.md): the `/app` home with DocBot's status pill, greeting, deterministic brief and command bar hand-off to `/app/ask`. Journey: `overview`.
- [Upload and extraction](./upload-extraction.md): upload a file, background reading (OCR, type, fields) and the Bill review panel with its OCR quotes. Journey: `upload-extraction`.
- [Failed read](./failed-read.md) covers Try again on the document page, the Overview row and a two-tab conflict in Documents. Journey: `failed-read`.
- [Documents list](./documents-list.md): the list and each row's actions (Open, Preview, Rename, Star, Read details again, Delete with Undo). Journey: `documents-list`.
- [Library care](./library-care.md): refused uploads, files with no text, old links, stars and names, deletes on page close, folders and the bill a correction belongs to. Journey: `library-care`.
- [DocBot ask](./docbot-ask.md): asking DocBot about a bill, and its reminder approval card, which saves nothing. Journeys: `docbot-ask`, `docbot-saved-days`.
- [Document chat](./document-chat.md): each document's own Ask AI chat, Recent chats and the full-year rule for bill dates. Journey: `document-chat`.
- [Bill reminder approval](./bill-reminder.md): proposing a reminder in the bill's panel and saving it only on approval of that exact proposal. Journey: `bill-reminder`.
- [Bill workflow](./bill-workflow.md): one bill from upload to a single approved reminder, with unsafe approvals refused (epic #4). Journey: `bill-workflow`.
- [Warranties](./warranties.md): warranties detected from a receipt or manual, listed with their expiry. Journey: `warranties`.
- [Search and suggestions](./search.md): the quick search box, the Search page and the questions DocBot suggests. Journey: `search`.
- [Toast announcements](./toast-announcements.md): what screen readers hear when a toast appears. Journey: `toast-announcements`.
