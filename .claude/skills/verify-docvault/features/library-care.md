# Library care

The upload list, the library and the document page tell the owner what happened to a file and keep what they changed. Nothing is deleted that was undone, and a bill correction is saved only to the bill it was made on.

## Sub-features

- `upload-refused` shows `Too large. The limit is 20 MB.`, `Not supported. Use PDF, JPEG, PNG or WebP.` or `This file is empty.` beside the file. `Could not upload. Try again.` appears only when trying again can help.
- `no-text` shows `No text found` in the list, the Overview and the bell, and explains it on the document page.
- `original` downloads the file under its title. Preview and Download ask for a new link when theirs is over 10 minutes old.
- `star-name` keeps a star and a name the same in the list and on the page.
- `delete-on-close` sends deletes that are waiting for Undo when the page is closed, reloaded or left.
- `tags` keeps a tag as it was, and says so, when it could not be added or removed.
- `folders` asks before deleting a folder and refuses a second one with the same name.
- `right-bill` refuses a correction made on another bill (HTTP 409 `document_mismatch`) or by an older page (HTTP 422).

## How to get to it (user POV)

- Upload: choose or drop files on `/app/upload`.
- Documents: the row's `…` button, and `Folders` in the toolbar.
- A document's page: the star, `Download`, the `Preview` tab and the Bill review panel.

## Driving it with Playwright

Preconditions: signed in as account 1 on a disposable stack with its worker running. Run [library-care.journey.ts](../journeys/library-care.journey.ts) through the verification driver.

1. Choose a good image, a 20 MB + 1 byte PDF, a GIF, an empty PDF and a text file named `fake.png`. Three are refused in the list. Go offline and upload the other two, then come back and choose `Try again` on each: the server refuses `fake.png` and stores the image, but the journey drops that answer. Another `Try again` returns 200 with the same id, and the library holds one document.
2. Store a blank PDF and a blank image. Read `complete` and no text through the API, then check `No text found` in the list, the Overview's `Recent activity` and the bell, and the message on the page.
3. Rename an image to a title with a slash, quotes, an emoji and an accent. Download it and compare its name and bytes. Move the page's clock on by 11 minutes, go offline and check both messages, then come back and choose `Try again`. Do the same from the list's `Preview`.
4. Star with three quick presses, rename from the list, and star offline to see it go back. Add and remove a tag offline: both messages show and nothing changes.
5. Undo one delete and leave two waiting. Reload, close the page, leave and press Back, and reload with an expired sign-in. The two return 404 and the undone one stays, still there after the 5 seconds.
6. Create a folder, try its name again in capitals, and cancel, fail and confirm its deletion. Its document stays.
7. Upload two bills with the same unread fields. Change only the request: without `document_id` it returns 422, with the other bill's id 409. Neither bill has a revision until the unchanged request is sent.

8. Give a document, folder, tag and chat the longest name there is, without a space. Each fits at every size, and the fields take no more. In the Folders menu the name takes two lines at most, and New Folder stays in view.
9. Leave the page with a delete waiting in a browser that keeps pages, and press Back. The page returns without Undo and the document is gone.
10. Stop this stack's storage and delete three documents. After one wait of about 8 seconds a message shows and all three stay. Start it again and delete them.
11. Start a batch of three in one tab, hold the first upload and remove the second file. In another tab, press Download with an old link and hold the answer. In a third, log out and sign in as account 2, then let both go. Only the first file was sent, by account 1. No download opens and account 2 sees nothing.
12. Delete a row, then star another offline: the Undo button stays exactly where it was. On a phone, scroll a bill's page until the tag field is just above the menu and fail to add a tag and copy the link: both messages are at the top. In a 390×420 window, press Check now on the Overview: its message is at the top and the page gets no longer.

## Gotchas

- An empty Overview has a file field too. Wait for the `Upload Documents` heading before choosing files.
- At 1023 px and narrower the folder question is a sheet (`dialog`), and above that an `alertdialog`.
- Playwright's small headless shell never keeps a page for Back. That journey starts the full Chromium it ships with, still headless.
- Every journey saves page errors, console errors, failed requests and server errors in `browser-log/`.
- Two links signed in the same second are identical. Count the requests for the document, not the addresses.
- Requests from a closing page do not always reach Playwright's events. Check what the server kept.
