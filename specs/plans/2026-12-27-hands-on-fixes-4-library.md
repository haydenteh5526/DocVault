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

## Revision 1, 27 December 2026

From the code and design reviews of `4f63d09`. The Architect checked the code findings and chose these fixes.

1. **One file is stored once.** The page sends an `upload_id`, the queue item's UUID, with every try of that file. The document's id is a uuid5 of the owner's id and the `upload_id`, so two owners can never meet. If the owner already has that document, it is returned and nothing is stored again. If two requests race, the loser removes only the object it stored and returns the winner's document. Without an `upload_id` it works as before. A document deleted in the meantime can be created again.
2. **Bulk delete, one document at a time.** Its files are removed, then its row, then the next document. A storage failure leaves that document listed, is logged without personal data and doesn't stop the others. Any failure answers "Some documents couldn't be deleted. Try again." and the list refreshes. Removing a missing object is not an error. Files go first on purpose: a leftover row can be deleted again, but a leftover file would be kept after the owner was told it was gone. Storage calls run off the event loop, and the single delete keeps the same order.
3. **The image's real type.** The stored type and extension come from what Pillow decoded. A PDF still needs only its `%PDF` start: a damaged one fails to read and offers "Try again".
4. **One rule for "no readable text".** It ignores white space at any length, and the overview, the bell and the document use it. A blank reread clears the generated summary and nothing else: warranty data and everything the owner set or confirmed stay.
5. **Folders** are locked before the current name is read, on case-only renames too.
6. **Tags** that another request just added are returned, not a 500.
7. **Deletes on page close** survive a normal close or reload. A browser killed without closing the page can lose one, and then the document stays.
8. **Messages.** A new message for the same action replaces the old one. Each document keeps its own Undo. A phone shows at most two messages without Undo, and they never cover the control just used.
9. **The longest names**, without spaces, wrap in the folder question and in tags.
10. **Small fixes.** A successful download clears the earlier download error. An accepted file says "Uploaded" in the queue.
11. **After right-bill merged:** uploads and downloads follow its session rule, and each file must still be in the queue when it is sent. A star no longer waits for a request of an ended session, which never answers. The deletes sent as a page closes go only for the session that made them.

Added while building: when storage doesn't answer at all, a bulk delete stops after that document and the ones not handled yet stay listed. An error about one file still lets the others go ahead. A file removal gives up after about 8 seconds when storage can't be reached, because the storage library's own limits kept the owner waiting almost two minutes for each file. A long title without spaces wraps on a phone. A chat message about a failed rename goes once the rename works.

From the design re-check of `936ff17`: messages choose the top or the bottom once, for the first one, and keep it until none is left. A later message goes on the far side, and one that ends leaves its space while a later one offers Undo, so an Undo never moves. In the folder menu a very long name takes two lines at most, with the full name in its title and accessible name, so New Folder stays in view.

From the last code check: refreshing a document's details skips text that is only spaces. A queued star is not sent, and the lists are not changed, once the session has ended. A file removed from an upload batch leaves it at once. A file with no type and no extension is refused, even one named "pdf".

Proof adds the longest names, the "No text found" filter and actions menu, the chat title limit, chat rename, and Overview and the bell at 820×1180 and 1920×1080. 390×844 and 320×700 are checked before the design re-check. Every browser run saves page errors, console errors and failed requests.

## Checks

- [x] The tests fail first, then pass. The full backend, frontend and mobile checks pass.
- [x] Proof of each new message and state at 1366×768, and the upload list, the document page with no text and the folder question at 390×844, 820×1180 and 1920×1080.
- [ ] Code review, and design review of the proof.
