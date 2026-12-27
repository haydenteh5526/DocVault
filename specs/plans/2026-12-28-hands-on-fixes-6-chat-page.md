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
