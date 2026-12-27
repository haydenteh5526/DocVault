# Hands-on fixes 6: the chat page, and a page that fails to load

Part B of the last batch from the hands-on test of 27 December 2026, with small points left by later reviews. Frontend only, from `main` at `f8fa65c`. No migration, route or dependency.

Three branches are still open: large text (`fix/large-text-and-small-fixes`), uploads and library (`fix/uploads-and-library`) and saved reminder days. Keep edits to shared files small, because this branch merges after the first two.

Not here: which bill an answer means (the assistant's backend), text at 200% on small phones, and the mobile app.

## Tasks

### 1. A page that fails to load doesn't crash the app

Each page is a separate file. When one can't be fetched, the whole app is replaced by "Something went wrong". That is the likeliest cause of the crash seen once on Overview, and it also happens in a tab left open while a new version is released.

- One helper wraps every lazily loaded page: on a failed import it waits one second and tries once more.
- If that fails too, an error boundary inside the app shell shows, in the page area only: **"This page didn't load"**, "Check your connection, then try again.", and a **Reload** button that reloads the same address. The menu and bell keep working, and opening another page clears the message.
- The app never reloads by itself, because that could stop an upload or lose typed text.
- Public pages have no shell, so they show the same message on a plain page.
- Only a failed page file gets this message. Any other error still reaches the existing screen.
- Check in Chromium that the second try really fetches the file again. If the browser remembers the failure, say so and keep only the message.

### 2. The working dots sit under the question being answered

In a document's chat, two waiting questions show the dots under the second while the first is being answered. Put them directly under the first question without a reply. Later questions come after them. Scrolling still follows the newest message, and the dots are announced once.

### 3. "Looked in" when nothing was found

DocBot lists "Sources:" under "I couldn't find this in your documents." When the reply is exactly that sentence, the label is **"Looked in:"**. Compare with one constant, and add a backend test that fails if the server's sentence changes without it.

### 4. The message box keeps focus

After a reply, focus returns to the message box in DocBot and in a document's chat, only if it was there when the question was sent and the owner hasn't moved it since. On a phone, don't focus it, because that opens the keyboard over the reply.

### 5. The chat menu by keyboard

On desktop, Escape closes the conversation menu and returns focus to its button. The button has `aria-expanded`. Choosing an action behaves as now.

### 6. A refused pin isn't shown as done

`togglePinConversation` ignores a failed response. It throws like the calls around it, so the existing message shows and the pin stays as it was. Check the other chat calls in `api.ts` for the same gap.

### 7. A failed answer says so

`askQuestion` ignores a failed response, so a chat can show an empty reply. It throws, and the chat shows "Sorry, something went wrong." as it does for other failures.

### 8. The draft box shows the whole draft

The enquiry draft's box cuts off its last lines. It grows with its text up to 60% of the window's height, then scrolls. It works at 320 px and with large text.

### 9. A question sent from Overview on the development server

React mounts twice there, and the question used to vanish from view. PR #94 may have fixed it. Check with a test under `StrictMode`. Fix it only if the test fails.

## Revision 1: the second try is in the service worker (28 December 2026)

Task 1's second try can't run in the page. In Chromium 151, a second `import()` of a page that failed sends no request: the browser remembers the failure, for the page's own file and for every file it imports. Importing the page at a changed address recovers only its own file. Refused connections and 404s behave the same, with or without preload links.

The failed request in the trace (`ConfirmDialog.tsx`, `ERR_NO_BUFFER_SPACE`) went through `public/sw.js`. A second try there works, because the page only sees one slow request. With one file's connection dropped once:

| Dropped once | `sw.js` before | `sw.js` with a second try |
| --- | --- | --- |
| Production build, the page's file | crash screen, 1 request | page opens, 2 requests |
| Production build, a file it imports | crash screen, 1 request | page opens, 2 requests |
| Development server, the page's file | crash screen, 1 request | page opens, 2 requests |
| Development server, a file it imports | crash screen, 1 request | page opens, 2 requests |

Decision: the second try is in `public/sw.js`. It covers only same-origin GET requests for scripts and styles that got no response, once, after one second. If that fails too, the page gets the first error. A page address, `/api/`, an upload, a cancelled request and any response (404 and 500 included) are never tried again, and caching stays as it was.

The page doesn't import again. The boundary knows a failed file by the browser's or Vite's own error message, so the lazy imports stay as they are, and Settings, which opens over a page, has the same boundary.

Two cases have no second try and go straight to the message: the very first visit, before the service worker runs, and a browser with service workers turned off.

## Revision 2: after the reviews of `6c50dcc` (28 December 2026)

1. Recent chats catches a list that can't be loaded: "Could not load your chats." with **Try again**. It no longer stays on its loading state.
2. In a browser without `field-sizing`, the draft box measures its text again when its width changes.
3. Spaces and line breaks around the reply are ignored when it is compared for "Looked in:".
4. This replaces task 4's rule. When a question is sent from the message box or its Send button, focus returns to the box on desktop after the reply, unless the owner has moved on to something else since. It never does on a phone.
5. "Sources:" and "Looked in:" are `text-xs`. Under "Looked in:" the passage has no yellow highlight, because it made an unrelated line look like the answer.
6. The message box's focused border is `--foreground` in both chats.
7. A long draft is checked with scroll bars shown. `scrollbar-width: thin` is added only if none appears.

When `main` and `fix/uploads-and-library` are merged in, `sw.js` keeps both its direct route for `/api/` and the second try. One test of the merged file covers both: an `/api/` call is never tried twice, and a page file is.

## Tests first

Each task has a test that fails without it, except 9, which may pass at once. Task 1: the first import fails and the second works; both fail inside the shell, then another page opens; both fail on a public page; and an ordinary render error still reaches the existing screen.

## Proof

Folder `evaluation/visual-proof/fix-chat-page-polish/`, from the `verify-docvault` stack:

- "This page didn't load" in the shell and on a public page (the test blocks the file).
- Two waiting questions with the dots under the first, then with one answered.
- "Looked in:" under a reply that found nothing, and "Sources:" under one that did.
- The whole draft in its box, and a long one that scrolls.
- The chat menu open.

Each at 1366×768. The main state of each at 390×844, 820×1180 and 1920×1080, plus the draft and the message at 320×700. Both themes at 1366×768 and 390×844 for the page message.
