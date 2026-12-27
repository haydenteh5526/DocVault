# Plan: uploads, originals and the document library

**Status:** part of the owner's 27 December request to get the app ready to try.
**Branch:** `fix/uploads-and-library`, from `fix/right-bill-and-date`, which must merge first.
**Size:** about 200 lines of app code and 280 of tests. No migration, dependency or new route.
**Source:** problems 7 to 12 and part of 19 and 21 in the 27 December hands-on test, and one follow-up from the right-bill fix. The screenshots are in `evaluation/visual-proof/hands-on-2026-12-27/` in the main checkout (ignored by Git).

## Problems and fixes

### 1. A refused upload gives the wrong reason

A 21 MB PDF, a GIF and a fake PNG all say "Could not read this file" with "Try again", which can't work.

- Check each file when it is chosen. Over 20 MB: "Too large. The limit is 20 MB." Any type other than PDF, JPEG, PNG or WebP: "Not supported. Use PDF, JPEG, PNG or WebP." An empty file: "This file is empty." These stay in the list with their reason and a remove button, and are never sent.
- When the server refuses a file, show its reason in the same words. "Try again" appears only when trying again can help: no connection, a timeout, 429 or a server error. For those the text is "Could not upload. Try again."
- The page and the server share one list of types and one limit, with a test that fails if they differ.

### 2. A document with no readable text says "Ready"

The document stays, because it can still be viewed and downloaded. Its status is "No text found" in the library, Overview and the bell. Its page says: "No text was found in this file. You can view and download it, but search and DocBot can't use it. If it is a scan, try a clearer one." There is no "Try again", because the same file gives the same result.

### 3. The original stops loading after 15 minutes

- Preview and Download ask for a new link when they are used and the current one is older than 10 minutes. A preview already on screen doesn't reload. If a new link can't be had: "Could not open the original. Try again."
- Download saves the file under the document's title with the right extension, instead of opening a tab. The server signs a link that says so (`download_url` beside `image_url`). A title can't break the header or the file name.

### 4. The library and the document page disagree about stars and names

- Both read the same cached data and refresh each other after a rename or a star.
- `POST /documents/{id}/favourite` accepts `{ "is_favourite": true | false }` and sets that state. With no body it switches, as today, so older clients still work. The page always sends the state it shows. A failed change goes back and says "Could not update favourites. Try again."

### 5. A delete is lost when the page reloads within 5 seconds

When the page is closed or reloaded, deletes still waiting for Undo are sent at once, with `keepalive`. Undo is no longer possible then, as the message has gone too. Undo within the 5 seconds works as before. Nothing is sent twice.

### 6. One click deletes a folder

Ask first, with the app's own dialog: "Delete the folder {name}? Its {n} documents stay in your library." ("Its 1 document stays…"; nothing extra for an empty folder.) A failure says "Could not delete the folder. Try again." and changes nothing. Two folders can't have the same name, ignoring case and outer spaces: "You already have a folder with that name." Existing duplicates stay.

### 7. Long names cause server errors

Document titles (255 characters), folder names (100), tags (50) and chat titles (255) are limited in the fields and on the server (422). A title taken from a long file name is shortened and keeps its extension. A failed save says so and gives the button back.

### 8. The server refuses a correction made on another bill

`BillConfirmation` gains a required `document_id`. If it isn't the document in the address, the server gives 409 `document_mismatch` and saves nothing. A page opened before the update gets a 422 and says "Reload the page, then confirm again."

## Tests, written first

1. Every kind of refused file above, several at once, 20 MB exactly and one byte over, a wrong extension with a right type and the reverse, each server refusal, and a lost connection.
2. A blank PDF, a blank image and a scan with only spaces: the status everywhere, and no "Try again". A bill with text is unaffected.
3. A link younger and older than 10 minutes, a failed refresh, and titles with quotes, slashes, new lines, emoji and 255 characters in a download name.
4. Star and rename from each side seen on the other. Two quick presses end in the state shown. The old call with no body still switches.
5. Delete then reload, close, or go back; Undo before; several waiting deletes; and an expired sign-in at that moment.
6. Each folder rule. Another account may use the same folder name.
7. Each length at its limit and one over, in the page and the API.
8. The mismatch gives 409 with nothing saved. The same two unread bills as in the right-bill fix.

## Decided while building

- `download_url` is sent for one document at a time, not for every row of the list. Only the document page has a Download button.
- The quick preview in the library asks for a new link too, because the list can stay open for longer than its links last.
- "Read details again" is not offered for a file with no text. It had nothing to read and answered "Details updated."
- Deletes on page close go in one bulk request, because a browser limits how many requests can outlive a page. A sign-in with less than a minute left is renewed when Delete is pressed.
- The service worker now sends API requests past itself. Without that, Chromium dropped about a third of the deletes sent on page close.
- An already open page can't show "Reload the page, then confirm again.", since that text is in the new code. The new page shows it for any 422.

## Checks

- [x] The tests fail first, then pass. The full backend, frontend and mobile checks pass.
- [x] Proof of each new message and state at 1366×768, and the upload list, the document page with no text and the folder question at 390×844, 820×1180 and 1920×1080.
- [ ] Code review, and design review of the proof.
