# Failed read

When DocVault cannot read a file, the document page explains why search, DocBot and the summary cannot use it yet. The owner can try again. A second failure suggests uploading a clearer copy.

## Sub-features

- `read-failed` shows the reason and an enabled Try again button.
- `read-retry` moves focus to the reading banner and announces the retry.
- `read-complete` announces “Finished reading {title}.” Focus moves from the reading banner to the title. If the owner has started typing, focus stays in the field.
- `read-again-failed` returns focus to Try again after another failure.
- `read-conflict` tells the owner when a read has already started in another tab.

## How to get to it (user POV)

- Open the file from Upload results or Documents. Choose Try again in the failure panel.
- On the Overview, find the file under Needs your yes and choose Try again.
- In Documents, choose Try again beside the failed file.

## Driving it with Playwright

Preconditions: Sign in as account 1 on a disposable verification stack with its worker running. Skip onboarding. Run [failed-read.journey.ts](../journeys/failed-read.journey.ts) through the verification driver.

1. On Upload, set the first file input to a PDF containing `%PDF-1.4\n` followed by 4,096 bytes of `x`. Click the Upload button in `main`. Wait for HTTP 201 and poll `GET /api/v1/documents/{id}` until `processing_status` is `failed`.
2. Click the filename. Check `getByRole('region', { name: 'Could not read this file' })` and its Try again button.
3. Keep the failed row open in Documents and the Overview in separate tabs. On the Overview, find `getByRole('button', { name: 'Try again: <title>' })`.
4. In the first tab, click Try again. The disabled button reads “Reading again…” while the request waits. After the POST, “Reading the text…” has focus and the API reports `pending`.
5. Click Try again in Documents and then on the Overview. Both requests return HTTP 409 and show “This document is already being read.” The Documents row changes to “Reading the text”, the header and bell lose the attention count, and DocBot reports one read in progress. The Overview removes the failed row.
6. Once the worker resumes, check `failed` through the API. The first tab shows “It failed again” and Try again has focus. Delete the file in `finally`.
7. For a successful retry, pause the disposable worker and upload a readable garden schedule with `textImage`. Stop this stack's storage, resume the worker and wait for the first read to fail. Restart storage in `finally` and wait for it to be healthy.
8. Open the same document in another tab. On desktop, take the test browser offline and click Try again. Check that the toast and the page's live status both say “Could not start reading this file again. Try again.” and that the button is enabled. Restore the connection in `finally`.
9. Pause the worker, click Try again in the first tab and retry in the second. After HTTP 409, check that the second tab's toast and live status both say “This document is already being read.” while the reading banner has focus. Start typing a question there and resume the worker in `finally`.
10. Check the API for `complete` and the words “Spring planting schedule”. Check the completion announcement in both tabs. The first tab focuses the title. In the second tab, type another character without clicking the input and check the full draft. Delete the image in `finally`.

## Gotchas

- An invalid header fails upload validation. Keep the header and omit the pages to reach the worker.
- The journey briefly holds the real retry request for the busy screenshot. It pauses only the worker for this checkout and run, then resumes it in `finally` so both tabs can observe the same queued read.
- The separate browser test also runs with inline processing, where the retry can return `failed` immediately.
