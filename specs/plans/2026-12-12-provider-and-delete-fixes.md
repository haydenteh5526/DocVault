# Update hosted model defaults and report single-document delete failures

Proposed 12 December 2026. The owner requested one small follow-up plan. Approved by the owner on 12 December 2026.
Use two independently revertible implementation commits in one PR, around 250 changed lines total.
Reference #5 for answers and #48 for Documents without closing either. Do not mix this into the benchmark or Documents redesign.
Start from this plan branch after bringing in the merged benchmark (#67) and Documents list changes.
Check the final list and detail handlers against this baseline before editing. Return material differences to the architect.
Revised 12 December with the Groq decision and the two findings left by #68.

## Baseline

At `988f03b`, a disposable keyless stack passed readiness and both Documents journeys.
Headless Chromium, synthetic PNGs, 1366×768 and 390×844. Proof is local under
`evaluation/visual-proof/plan-provider-and-delete-fixes/`. Use each width in place of W.

| Files | Observation |
| --- | --- |
| `W-detail.png`, `W-confirm.png`, `W-detail-result.png` | After the same account deletes the document through a second request, confirmation gets HTTP 404. The page returns to Documents with a green “Document deleted”. |
| `W-list-actions.png`, `W-list-result.png` | The same race returns 404 from the list. “deleted” and Undo remain visible after the request. The client ignores HTTP failures and the delayed handler has no catch for network errors. |
| `documents-list/{desktop,phone}/05-row-deleted-undo-toast.png` and `06-side-effects.json` | A normal deletion succeeds and a later GET returns 404. The stock journey's opened-document image captured the list too early. Use the dedicated detail captures above. |

The first phone capture waited for a desktop alert dialog and timed out. The repeat waited for the phone sheet and passed.
The list sends DELETE at five seconds. Action toasts currently last six seconds.

## Commit 1. Hosted model compatibility

1. Write failing tests first in `backend/tests/test_rag_answer_writer.py`, `test_rag_service.py` and
   `test_categorisation_service.py`. Use stub SDKs. Assert both outbound model IDs, the reported answer model,
   an explicit Gemini override, valid JSON extraction, no-key behaviour and existing provider precedence.
2. In `backend/app/config.py` set `GEMINI_MODEL: str = "gemini-3.5-flash-lite"`.
   Keep #67's shared `gemini_thinking_config(model: str) -> dict` for both calls. No thinking budget on 3.x.
   Pin legacy tests to a 2.5 override explicitly. Keep the tests for both model families.
3. Use one `GROQ_MODEL = "openai/gpt-oss-120b"` constant in `backend/app/config.py`. Import it in
   `backend/app/services/rag_service.py` and `categorisation_service.py` for answers, reporting and metadata.
   Preserve JSON object mode. Read only the final message content. Test empty or truncated output against
   the existing fallback and keep reasoning out of displayed answers and metadata.
4. Update `.env.example` and the configuration section of `README.md`. Explain that existing environment
   overrides win. Setting a Gemini model does not select Gemini ahead of Groq or a configured local writer.
   Leave real keys, local settings, embeddings, routing, prompts, cut-off, historical results and approvals untouched.
   No live paid calls. State the limit of stub verification in the PR.

[Google migration](https://ai.google.dev/gemini-api/docs/deprecations) documents automatic redirection of 2.5 Flash.
[Groq migration](https://console.groq.com/docs/deprecations) recommends GPT OSS 120B for the retired standard Llama 3.3 70B endpoint.
These are compatibility choices. Neither is a new benchmark result.

**Owner decision, 12 December. Built in `e971aa8`, `9841ec0` and `aafeab8`.** Groq is removed instead of updated. Gemini is the hosted provider and a local model is the private one. The Groq steps above no longer apply.

## Commit 2. Single-document deletion

Revised 12 December after the Documents list (#68) merged. That PR added the `pendingDeletes` map in `Dashboard.tsx`:
a row waiting on Undo is left out of every list response and its newest copy is kept. Build on that map.
Its final code check left two Low findings for this PR, steps 5 and 6 below.

1. Test first in `frontend/src/lib/documentErrors.test.ts`, `frontend/src/pages/Dashboard.test.tsx` and
   `frontend/src/pages/DocumentDetail.test.tsx`. Cover 204, 404, 500, network rejection, Undo, an unrelated
   newer row update, two pending deletes, logout and account replacement. Test the five-second boundary with fake timers.
   Keep the pending-delete tests from #68 passing.
   The Undo test in `Dashboard.filters.test.tsx` needs a signed-in fixture because deletion now checks the account.
2. In `frontend/src/lib/api.ts` keep `deleteDocument(id: string): Promise<void>` and `authorizedFetch`.
   Throw `await apiErrorFrom(res, 'Failed to delete document')` on non-2xx. Never parse a successful 204.
3. In `DocumentDetail.tsx` use the existing confirmation and catch. On failure stay in place and show the error
   from step 5. Only success shows "Document deleted" and navigates to the origin.
   The owner approved one round 2 fix. On a detail 404, refresh the same queries as on success for the current account and mark the open document stale without refetching it.
4. In `Dashboard.tsx` keep `handleDelete(id: string)` and the five-second delay. Show `Deleting "{title}"`
   with "Undo". `toast(...)` in `frontend/src/components/Toast.tsx` returns a dismiss function. Call it when the request
   starts and ignore later clicks on Undo. Undo before that cancels the request and restores the row once.
   Keep other toast lifetimes and bulk delete unchanged. Update the old toast assertion in the Documents verification
   journey and any matching browser tests.
5. Catch every failed delayed request. On both pages show "This document has already been deleted." for HTTP 404
   and "Failed to delete document" for all other failures. Both are error toasts.
   - 404: keep the row out of the list and refresh the same queries as on success.
   - Any other failure: take the id out of `pendingDeletes`, put back the newest copy once if it is missing, then refresh.
     This closes the first finding, where a refused delete stayed hidden while Documents was open.
   - Keep newer data for other rows and other pending deletes.
   - Check the account that started the delete before sending the request or applying its result.
     Never fill a cache that logout has cleared.
   - On success refresh documents, overview, warranties and any cached detail or search data for that document.
     A delete that finishes after leaving Documents does the same.
6. Leaving Documents must not cancel a list refresh that is still running. Stop reading `signal` in the `['documents']`
   request, and keep a cancelled, older response from replacing the newest copy kept for Undo. Test it by leaving right
   after a bulk delete and returning within 30 seconds with a new upload on the server.
   **Round 1 correction.** After a write, cancel any older list request before invalidating `['documents']` with
   `refreshDocuments(queryClient)`. Otherwise the earlier response can hide an upload or bring a deleted row back
   for 30 seconds. Cover the first load and a refresh after leaving, including a detail delete and an upload.

The owner approved all six fixes from round 1 on `4d1bdd9`. Steps 5 and 6 cover the 404 message, the queries
to refresh and the order of requests. The other three fixes keep 401 retries on the original account, test account
changes during confirmation and deletion, and record the current Gemini default in the closing note of
`evaluation/retrieval/README.md`.

Anything else found in these files is reported to the architect, not fixed here.

## Verification and release

Run backend Ruff and pytest with coverage on a disposable database. Run frontend type check, lint, Vitest, build,
all `verify-docvault` journeys and the full Playwright suite on the keyless stack.

Prove each result against the server as well as the page, with synthetic data:

| State | Sizes |
| --- | --- |
| List: `Deleting "{title}"` with Undo, restored after Undo, refused (500) with the row back, already gone (404) | 1366×768 in dark and light |
| Detail: confirmation, refused delete (500) and already gone (404) staying on the page, success back on Documents | 1366×768 in dark and light |
| List: refused delete with its toast, and detail: refused delete | 390×844, 820×1180 and 1920×1080 in dark |

Wait for the loaded Delete document button before capturing the detail page. Use a long title in one toast capture.
No new motion is expected. If the toast's removal adds any, record it. List every capture in the proof table.
Update `specs/Repo_Current_State.md` with verified results, covering both commits.
Obtain fresh code and design reviews, show both in full, then apply only owner-approved fixes. Follow the normal merge rule.
