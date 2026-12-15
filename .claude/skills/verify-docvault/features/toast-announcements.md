# Toast announcements

A toast is a short message at the bottom of the screen. Screen readers hear each one once. Success and info toasts are read politely and errors at once, unless the page already announces the same event in its own status line.

## Sub-features

- `toast-success` announces a success politely, for example `Document renamed`.
- `toast-action` announces an info toast with a button politely, for example `Deleting "<title>"` with `Undo`.
- `toast-opt-out` leaves the toast regions empty where the page announces the event itself: Check now and Try again on the Overview, Try again on the document page, the share copy error, and skipped files on Upload.
- `toast-clear` empties the region after 7 seconds.

## How to get to it (user POV)

- Rename or delete a document from its row actions in Documents.
- Choose Share on a document when the browser refuses the clipboard.

## Driving it with Playwright

Preconditions: Sign in as account 1 on a disposable verification stack with onboarding skipped. Replace `navigator.clipboard` in the test browser with one that rejects. Create one document through the API and wait until it has been read. Run [toast-announcements.journey.ts](../journeys/toast-announcements.journey.ts) through the verification driver.

1. In Documents, choose Rename, fill a title and press Enter. `div.sr-only[role="status"][aria-live="polite"]` reads `Document renamed` and `div.sr-only[role="alert"][aria-live="assertive"]` is empty. Shot `success-renamed`. Both the toast and the region then empty by themselves.
2. Open the document and choose Share. The toast and `getByRole('status', { name: 'Share link' })` both read `Could not copy the link.` and the two toast regions stay empty. Shot `error-share-copy`.
3. Back in Documents, choose Delete. The polite region reads `Deleting "<title>"`. Shot `delete-with-undo`. Choose Undo. The row returns and `GET /api/v1/documents/<id>` still answers 200.

## Gotchas

- The toast regions sit outside `<main>`. The journey saves a second ARIA snapshot of the whole page, named `<shot>.page.aria.yml`.
- The text of an announced toast is on the page twice. Look for the visible one inside `.toast-stack`.
- An assertive toast has no step here. The unit tests in `frontend/src/components/Toast.test.tsx` cover it.
