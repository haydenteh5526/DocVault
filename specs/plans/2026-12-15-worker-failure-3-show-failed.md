# Plan: worker failure, PR 3 of 3, show a failed read (issue #72)

**Status:** draft for owner approval, 15 December 2026
**Issue:** [#72](https://github.com/haydenteh5526/DocVault/issues/72) (schedule task 3.1), after PR 1 ([#73](https://github.com/haydenteh5526/DocVault/pull/73)) and PR 2 ([#75](https://github.com/haydenteh5526/DocVault/pull/75))
**Branch:** `fix/worker-failed-state`, one PR, from `main` at `0fd8cbf`. Frontend only: no backend, migration or mobile change.
**Build:** Astra High. **Code review:** Opus Medium `reviewer`. **Design review:** a fresh Astra High thread following `~/.claude/agents/design-reviewer.md`.

## Why

PRs 1 and 2 make every failed read end as "failed" and let `POST /documents/{id}/reprocess` start it again. The last unchecked box on #72 is "The document page shows the failed state with a working Try again". Today a failed document looks like an empty, finished one, and the Overview's retry button uses the same words as a different action.

## Current state (captured 15 December on a keyless `verify-docvault` stack at `0fd8cbf`)

A PDF whose header is valid but which holds no pages (`%PDF-1.4` followed by 4,096 bytes of `x`) passes upload validation, and the worker's read fails, so the status is "failed". Captures are in `evaluation/visual-proof/plan-worker-failure-3-show-failed/` (Git-ignored):

| File | Viewport | Shows |
| --- | --- | --- |
| `01-document-failed-1366x768.png` | 1366×768 | D1 |
| `02-overview-failed-1366x768.png` | 1366×768 | D2 |
| `03-documents-failed-1366x768.png` | 1366×768 | The list already shows "Could not read this file" and "Try again" |
| `04-document-failed-390x844.png`, `-820x1180`, `-1920x1080` | as named | D1 at the other sizes |

Defects:

- **D1, document page.** `DocumentDetail.tsx` treats "failed" as finished (`isProcessing` is false), so the page shows only a Key Information card with the file size and an empty Tags row. Nothing says the read failed, and there is no way to retry.
- **D2, Overview wording.** In "Needs your yes", a failed read's button says "Read details again" (`NeedsYourYes.tsx:114`) and calls `/reprocess`, which reads the whole file again. The row menu's "Read details again" (`DocumentRowMenu.tsx:71,94`) calls `/refresh-details`, which only re-reads the title, kind, summary and warranty of a finished document. One label covers two different actions.
- **D3, error message.** `retryDocumentProcessing` (`api.ts:455`) throws a fixed "Could not retry processing. Try again." for every failure, so a 409 `already_processing` ("This document is already being read.") is reported as a generic error, and "retry processing" is jargon.
- **D4, reading banner.** The banner a retry leads to says "Processing document..." over a progress bar fixed at 60% (`DocumentDetail.tsx:259-270`). The bar suggests progress it does not measure.

Left for later (not in this PR): the preview modal says nothing for a failed read; the Ask AI tab stays open on a failed document; the Expo app (frozen under AGENTS.md).

## Changes

### 1. `frontend/src/lib/api.ts`: return the document and keep the reason

```ts
export const RETRY_FAILED_MESSAGE = 'Could not start reading this file again. Try again.'

/** Read a failed or finished document's file again from the start. A 409 `already_processing` means a read is under way. */
export async function retryDocumentProcessing(id: string): Promise<Document> {
  const res = await authorizedFetch(`${BASE}/documents/${id}/reprocess`, { method: 'POST' })
  if (!res.ok) throw await apiErrorFrom(res, RETRY_FAILED_MESSAGE)
  return res.json()
}
```

Every caller shows `error.message` when the error is an `ApiError`, otherwise `RETRY_FAILED_MESSAGE`.

### 2. New `frontend/src/components/ReadFailed.tsx`

```ts
export function ReadFailed({ doc, failedAgain, onRetried }: {
  doc: Document
  failedAgain: boolean
  onRetried: (updated: Document) => void
})
```

A `<section aria-labelledby="read-failed-heading">` in the hero, where the reading banner sits, styled as a danger panel that uses the destructive token the list's "Could not read this file" badge uses. It uses no new colours. Exact copy:

- Heading (`h2`, `id="read-failed-heading"`): **Could not read this file**
- Body: "DocVault could not get any text from it, so search, DocBot and the summary cannot use it yet."
- When `failedAgain` is true, the body adds: "It failed again, so the file itself may be damaged. Try uploading a clearer copy."
- Button: **Try again**. While the request runs it is disabled and reads "Reading again…". At least 44 px tall on coarse pointers (`pointer-coarse:min-h-11`).

On click it calls `retryDocumentProcessing(doc.id)`, then `onRetried(result)`. On error it shows a toast (`'error'`) with the message from section 1. For a 409 it also calls `onRetried` with a fresh `getDocument(doc.id)`, so the page shows the read that is already running.

### 3. `frontend/src/pages/DocumentDetail.tsx`

- `const isFailed = doc.processing_status === 'failed'`, and render `<ReadFailed>` in the hero when `isFailed`. `FilingSuggestion` stays hidden while failed (it already needs `document_type`, which a failed read never sets).
- `onRetried(updated)`: `setDoc(updated)`, then `refreshDocuments(queryClient)` and invalidate `['overview']` and `['document', id]`, so polling restarts. Set `retried` (component state, reset when `id` changes) to true.
- `failedAgain = retried && isFailed`.
- **Announcements.** One `sr-only` `role="status"` paragraph in the page. It says:
  - "Reading {title} again." when a retry returns pending or processing;
  - "Still could not read {title}." when a retry returns failed, or a read started on this page ends failed;
  - "Could not read {title}." when the status changes from pending or processing to failed while the page is open, with no retry.
  
  Track the previous status with a ref, as `Dashboard.tsx:157-169` does.
- **Focus.** After a retry that returns pending or processing, move focus to the reading banner (`tabIndex={-1}`, `ref`), because the button that had focus is gone. After a retry that returns failed, focus stays on the Try again button.
- **D4, the reading banner.** Replace "Processing document..." with "Reading the text…" (the list's wording) and remove the fixed 60% bar. Keep the spinner. Give the banner `role="status"`.

### 4. `frontend/src/components/overview/NeedsYourYes.tsx`

- The `processing_failed` button reads **Try again**, with `aria-label={`Try again: ${item.title}`}` so each button in the list has its own name and the visible label is still part of it. Busy text stays "Reading again…".
- On error, show the `ApiError` message or `RETRY_FAILED_MESSAGE` in both the toast and `onAnnounce`.

### 5. `frontend/src/pages/Dashboard.tsx`

`retryProcessing` shows the `ApiError` message or `RETRY_FAILED_MESSAGE`. It refetches the list whether the retry succeeds or fails, so a 409 shows the read that is running.

The row menu's "Read details again" is unchanged: it now means only "re-read a finished document's details".

## Tests (write first)

**Vitest:**

- `DocumentDetail.test.tsx`, new `describe('a failed read')`:
  1. A failed document shows the heading, the body and an enabled Try again button. The page doesn't show the reading banner.
  2. Try again calls `retryDocumentProcessing` with the id and the button shows "Reading again…" while disabled. A pending result replaces the panel with "Reading the text…", focus moves to that banner, and the status says "Reading {title} again.".
  3. A failed result keeps the panel, adds the "It failed again" sentence, keeps focus on the button and announces "Still could not read {title}.".
  4. A 409 `ApiError('already_processing')` shows "This document is already being read." and reloads the document.
  5. Any other error shows `RETRY_FAILED_MESSAGE`, and the button is enabled again.
  6. A poll that turns pending into failed, with no retry, announces "Could not read {title}.".
- `Overview.test.tsx`: rename the `processing_failed` test. Find the button by the name "Try again: Blurry scan". The error case expects `RETRY_FAILED_MESSAGE`. Add a 409 case that expects the server message.
- `Dashboard.test.tsx`: a 409 from the list's Try again shows "This document is already being read." and refetches.
- `Dashboard.filters.test.tsx:253`: unchanged; the row menu still lists "Read details again" for a finished document.

**Playwright (`frontend/e2e/app.spec.ts`)**, new test "a file that cannot be read shows the failed state and can be tried again":

1. Sign in.
2. Upload the broken PDF from "Current state" through the API.
3. Poll until the status is "failed".
4. Open the document page and expect the "Could not read this file" heading and the Try again button.
5. Click Try again. Expect the response's status to be pending or processing, or failed when the stack processes inline.
6. Wait until the status is failed again, then expect the "It failed again" sentence.
7. Delete the document in `finally`.

The test asks for no worker or Redis: CI processes inline, where PR 1 makes the retry return the failed document.

**verify-docvault:** a new journey `failed-read.journey.ts`, plus `features/failed-read.md` and its row in `features/README.md`. It follows the same steps through the real UI at desktop and phone, reads the document back through the API after each step, and captures:

- the document page when failed;
- the button while busy;
- the reading banner;
- the panel after the second failure;
- the Overview row with "Try again";
- the Documents list after a 409.

## Visual proof

Builder captures, saved under `evaluation/visual-proof/fix-worker-failed-state/`:

- **1366×768:**
  - the document page when failed;
  - Try again while busy;
  - the reading banner;
  - "It failed again";
  - the Overview row;
  - the Documents list.
- **390×844, 820×1180 and 1920×1080:** the document page's failed state, and the Overview row at 390.

There is no new motion; the spinner already exists. Show the proof table and the design reviewer's report before opening the PR.

## Acceptance

- [ ] #72's last box: the document page shows the failed state with a working Try again, at 320 to 1920 px with nothing cut off.
- [ ] No screen uses "Read details again" for a full re-read: the Overview and the document page say "Try again", and the row menu keeps "Read details again" for the details-only refresh.
- [ ] A 409 shows "This document is already being read." everywhere Try again appears.
- [ ] Screen readers hear when a read fails and when a retry starts, and focus never lands on `body` after Try again.
- [ ] Frontend gates pass: `npx tsc -b`, `npm run lint`, `npm test`, `npm run build`, and the new Playwright test.

## Owner decisions

1. **Copy above.** In particular, "Try uploading a clearer copy" after a second failure. Approve, or give other wording.
2. **D4 in scope.** Removing the fixed 60% bar is a small visual change beside this work. Recommended: yes. The other option is to leave it for #57.
