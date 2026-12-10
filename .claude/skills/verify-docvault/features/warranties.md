# Warranties

When a receipt, manual or warranty card states a warranty (a period such as `2 year warranty` with a purchase date, or an explicit end date), DocVault records it and lists it on the Warranties page with its expiry and status, a link to the document, and calendar export.

## Sub-features

- `warranty-detect` reading a receipt, manual, warranty or unclassified document with warranty wording creates a warranty with purchase and expiry dates. Bills, insurance and contracts never get one.
- `warranty-list` the Warranties page lists each warranty with `Expires <date>` and a status (`Active (Nd)`, `Expires in N days`, `Expired`).
- `warranty-open` the title link opens the document.
- `warranty-calendar` `Add warranty expiry to calendar` (per row) and `Add all to calendar` download `.ics` files.
- `warranty-empty` with none, the page shows `No warranties tracked`.

## How to get to it (user POV)

- Desktop: `Warranties` under More in the left sidebar, or `/app/warranties`.
- Phone: the `More` sheet from the top bar, then `Warranties`; the page has a back button and one title.

## Driving it with Playwright

Preconditions:

- Signed in as account 1 with onboarding skipped.
- The manual image from `warranties.journey.ts` (the same text as `backend/scripts/e2e_smoke.py`): a 2-year warranty, purchased 15 January 2026.

- **Upload the manual.** `uploadThroughPage` with `verify-warranty-<project>-<timestamp>.png`, then `waitProcessed`.
- **Read back.** `GET /api/v1/warranties` has an entry for this document with `expiry_date` `2028-01-15`. Record it with the document's `document_type`.
- **Open Warranties.** `goInApp(page, '/app/warranties')`. `getByRole('link', { name: <document_title>, exact: true })` is visible, as are `Expires 15 January 2028` and an `Add warranty expiry to calendar` button. Shot `warranties-list`.
- **Open the document.** Click the title link. The URL is `/app/documents/<id>`. Shot `warranty-document`.

## Gotchas

- Detection runs only for the warranty kinds. If keyword categorisation calls the upload a Bill, no warranty is created; the journey records `document_type` so the failure names the cause.
- The calendar buttons download a file. To assert one, wait for Playwright's `download` event; do not click them in a journey that only proves the list.
- The account is shared across journeys at both viewports, so match the row by this document's title, not by position.
