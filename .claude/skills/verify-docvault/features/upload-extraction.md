# Upload and extraction

A user uploads a photo, scan or PDF. DocVault stores it, reads it in the background (Tesseract OCR, document type, title, key fields) and, for a bill, shows a Bill review panel whose amount, due date and billing period each quote the OCR line they came from.

## Sub-features

- `upload-pick` chooses one or more files on the Upload page and lists them before upload. A file that can't be sent stays in the list with its reason and no `Try again`.
- `upload-send` uploads and shows `Upload Complete!` with a button per file.
- `extract-process` the worker reads the file; the document's `processing_status` becomes `complete` (or `failed`).
- `extract-bill-review` the Bill review panel shows amount, due date and billing period, each with its OCR line quoted.
- `extract-text` the `Extracted Text` disclosure shows the raw OCR text.

## How to get to it (user POV)

- Desktop: `Upload` in the left sidebar, or `/app/upload`.
- Phone: the `Upload` tab in the bottom bar.
- From the finished upload, the file's own button opens its document page.

## Driving it with Playwright

Preconditions:

- Signed in as account 1 with onboarding skipped.
- The bill image from `textImage(page, billLines())`: `Total amount due: EUR 123.47`, `Billing period: 1 October 2026 to 31 October 2026`, `Payment due date: 23 November 2026`.

- **Open Upload.** `goInApp(page, '/app/upload')`. Heading `Upload Documents` is visible.
- **Pick the file.** `page.locator('input[type="file"]').first().setInputFiles(...)`. The file name appears in the list. Shot `upload-file-chosen`.
- **Upload.** `page.getByRole('main').getByRole('button', { name: 'Upload', exact: true })`. `POST /api/v1/documents` returns 201 with the id, then heading `Upload Complete!` appears. Shot `upload-complete`.
- **Open the document.** `getByRole('button', { name: fileName })`. The URL is `/app/documents/<id>`.
- **Wait for reading.** `waitProcessed(page, id)` polls `GET /api/v1/documents/<id>` until `processing_status` is `complete` or `failed`.
- **Check the review.** `getByRole('region', { name: 'Bill review' })` contains `€123.47`, `1 October 2026 – 31 October 2026` and the text `23 November 2026`, with 3 `blockquote` OCR quotes. Shot `document-bill-review`.
- **Check the text.** Click `Extracted Text`; the `pre` block contains `Total amount due`. Shot `document-extracted-text`.
- **Read back.** Record the stored document: `processing_status` `complete`, `document_type`, and whether `raw_text` holds `123.47`.

## Gotchas

- Keyless means keyword categorisation and Tesseract only. A real photo of a bill may read worse than the synthetic image; the synthetic image is the baseline.
- With Redis up, reading happens in the worker. If `processing_status` sticks at `processing`, check `docker compose -p <project> logs worker` (`up` prints the project name) before blaming the UI.
- `Upload Complete!` means stored, not read. Wait for `processing_status` before asserting extracted fields.
- The sidebar may still say `Reading 1 document` for a moment after the document is complete; it refreshes on its own poll.
- The file name becomes the title without its extension and with dashes as spaces (`verify-upload-…` shows as `Verify upload …`).
