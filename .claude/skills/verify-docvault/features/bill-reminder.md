# Bill reminder approval

On a confirmed bill, the Reminder panel lets the owner propose a reminder a number of days before the due date, review exactly what would be saved, and save it with `Approve and save`. Nothing is saved before approval, a repeated approval saves once, and a proposal goes stale if the confirmed bill changes.

## Sub-features

- `reminder-ask-days` `Propose reminder` with no days asks `How many days before the due date should the reminder be?`
- `reminder-propose` a proposal shows `Approve this reminder`, the amount and revision, the remind-on date and the split it includes.
- `reminder-approve` `Approve and save` shows `Saved · reminder for <date>`, which survives a reload; History lists `Proposed by you` and `Saved ·`.
- `reminder-once` approving the same proposal twice returns the same reminder (see `frontend/e2e/app.spec.ts`).
- `reminder-stale` after the bill is confirmed again with new values, an unsaved proposal is out of date and cannot be approved.

## How to get to it (user POV)

- Open a bill from Documents, **Needs your yes** on the Overview or DocBot's card; the Reminder panel is on its Summary tab below Bill review and Bill split.
- The panel appears once the bill is confirmed (`Confirmed · revision N`).

## Driving it with Playwright

Preconditions:

- Signed in as account 1 with onboarding skipped.
- A bill of this run's own, uploaded as `verify-reminder-<project>-<timestamp>.png`, read to `complete`, and confirmed unchanged: `Review and confirm`, `Check values`, `Confirm and save`, then `Confirmed · revision 1` in `getByRole('region', { name: 'Bill review' })`.

- **Start.** `getByRole('region', { name: 'Reminder' })` shows `No reminder yet`.
- **Propose.** Fill `Days before the due date` with `2`, click `Propose reminder`. `Approve this reminder`, `€123.47 (revision 1)` and `21 November 2026` are visible. Shot `proposal-awaiting-approval`.
- **Nothing saved yet.** `GET /api/v1/documents/<id>`: `reminder_proposals` is one proposal with `reminder: null`.
- **Approve.** Click `Approve and save`. `Saved · reminder for 21 November 2026` appears, and again after `page.reload()`; History contains `Proposed by you`. Shot `reminder-saved-after-reload`.
- **Read back.** One proposal, now with a saved `reminder`. Record before and after.

## Gotchas

- The panel's days field is labelled `Days before the due date`; the household default lives elsewhere (Settings, `Remind me before a bill is due`).
- Wait for `processing_status` before `Review and confirm`; until then the review has no values and the button may not be there.
- Reminder dates are computed in Europe/Dublin. The fixed bill (due 23 November 2026) keeps the expected dates stable; a bill due relative to today needs `dublinDatePlus` from `frontend/e2e/docbot.spec.ts`.
- On a phone the panel is below the fold; journeys scroll it into view before each shot.
