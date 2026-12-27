# Documents list

The Documents page lists the user's documents with a count, filters and folders. Each row has an actions control: a dropdown menu on desktop and an action sheet on a phone, with the same choices in the same order.

## Sub-features

- `list-show` the list shows the user's documents, newest first, and only theirs.
- `row-open` `Open` goes to the document page.
- `row-preview` `Preview` opens a quick preview dialog (`Preview of <title>`).
- `row-rename` `Rename` turns the title into a field (`Document title`, id `rename-<id>`); Enter saves, Escape cancels, a blank title shows `Title cannot be blank.`
- `row-star` `Star` / `Remove star` sets the favourite. The list and the document page agree straight away.
- `row-read-again` `Read details again` (complete documents with text only) re-runs extraction and toasts `Details updated.`
- `row-delete` `Delete` removes the row at once with an `Undo` toast; the server delete follows about 5 seconds later, or at once if the page is closed or reloaded first.
- `needs-attention` The header links the full attention count to the Overview at `/app` when the count is positive and the list has loaded successfully. The Overview lists the items under `Needs your yes`.
- `bulk-delete` Select rows and choose `Delete selected`. Only selections still visible after searching, filtering and choosing a folder count. Verify the number in `Delete {n} documents? This cannot be undone.` and choose `Cancel` to keep them or `Delete` to remove them. A failed request keeps the selection and shows `Could not delete the documents. Try again.`.

## How to get to it (user POV)

- Desktop: `Documents` in the left sidebar, or `/app/documents`.
- Phone: the `Documents` tab in the bottom bar.
- Row actions: the `…` button on a row, named `Actions for <title>`.

## Driving it with Playwright

Preconditions:

- Signed in as account 1 with onboarding skipped.
- One document of this run's own, created through the API as `verify-list-<project>-<timestamp>.png` and read to `complete`.

- **Open the list.** `goInApp(page, '/app/documents')`. Heading `Documents` is visible and `getByRole('button', { name: 'Actions for <title>', exact: true })` appears. Shot `list-populated`.
- **Open the actions.** Click that button. Desktop: `getByRole('menuitem', { name })`; phone: `getByRole('dialog', { name: <title> }).getByRole('button', { name, exact: true })`. `Open`, `Preview`, `Rename` and `Delete` are visible. Shot `row-actions-open`.
- **Open.** Choose `Open`. The URL is `/app/documents/<id>`. Shot `opened-document`.
- **Rename.** Back on the list, choose `Rename`. `input#rename-<id>` is focused; fill a new title and press Enter. The row's actions button is now named for the new title. Shot `row-renamed`. `GET /api/v1/documents/<id>` returns the new title.
- **Delete.** Choose `Delete`. The toast `"<title>" deleted` with `Undo` appears. Shot `row-deleted-undo-toast`. Within 15 s a `DELETE /api/v1/documents/<id>` succeeds, and a `GET` then returns 404. Record the side effects.

## Gotchas

- The phone sheet and the desktop menu use different roles: `button` in a `dialog` named for the title on a phone, `menuitem` on desktop.
- Single-row delete is delayed for Undo. Assert the server `DELETE` response, not only the row disappearing. Leaving the page before then sends one `POST /api/v1/documents/bulk/delete` instead.
- The title shown is the processed title, not the file name. Read it from the API before looking for its row.
- `Read details again` appears only once `processing_status` is `complete`, and never for a file with no text.
- A seeded account starts empty. An unconfirmed bill gives the header a `1 needs your yes` link. A filter changes the document count to `{shown} of {total} documents` and leaves the attention count unchanged.
