# Document chat

Each document's **Ask AI** tab has its own chat, found by the document's id. It answers only from that document, even when another document has the same title. **Recent chats** (`/app/chats`) lists every chat that belongs to no document. On a bill, the due date and billing period need a full year.

## Sub-features

- `chat-own` two bills with the same title show their own answers and messages.
- `chat-late-reply` a reply that arrives after the owner has opened another document never appears there. Coming straight back shows the question and the dots again, and the reply once it is written.
- `chat-queue` a topic clicked on the summary while a reply is being written waits its turn, whichever page the owner is on. Unit tests cover it, because the keyless stack writes no topics.
- `chat-one` a document has one chat. Asking for it again gives the same one.
- `chat-rename` a renamed document keeps its chat.
- `chat-mismatch` a message sent to one document's chat with another document's id gets 409 `document_mismatch`, and nothing is saved.
- `chat-delete` deleting a document deletes its chat and no other.
- `recent-chats` a chat whose title starts with `[` is listed unless it belongs to a document. An old "[Bill] Chat" is shown as `Bill chat`; its stored title does not change.
- `docbot-late-reply` in DocBot too, a reply, its dots and the disabled box stay with the chat the question was asked in.
- `not-a-bill` a bill request on another kind of document answers `To ask about a bill, open it first.` and offers no button.
- `bill-no-carry-over` an open correction does not follow the owner to another bill.
- `chat-pinned` a pinned chat offers `Unpin` after a reload.
- `bill-full-year` a year outside 2000 to 2099 shows `Enter a full year, for example 2027.` under the first wrong date, moves focus there and goes no further.

## How to get to it (user POV)

- Open a document and choose the **Ask AI** tab, or click a key topic in its summary.
- Open Recent chats from DocBot at `/app/ask`.
- On a bill's Summary tab, choose `Review and confirm`.

## Driving it with Playwright

Preconditions:

- Signed in as account 2 with onboarding skipped and no other normal chats in the account.
- Two bills of this run's own, €45.00 and €80.10, read to `complete` and both renamed to `Bill` through the API.

- **Ask on each bill.** Click `getByRole('button', { name: 'Ask AI' })`, fill `Ask a question about this document...` with `How much is this bill?`, press Enter. The `Bill facts` region shows that bill's amount and `<main>` never shows the other's. Shots `first-bill-own-answer` and `second-bill-own-answer`.
- **Hold a reply back.** Route the next `POST /conversations/*/messages` so it waits, ask on the first bill, open the second, then let it go. While it waits, going back to the first shows the question, the dots and a disabled box, and only the chat scrolls. Shot `first-bill-is-still-waiting`. The second bill still shows one `Bill facts` card. Shot `late-reply-stays-off-the-other-bill`.
- **Rename and reload.** The first bill still shows both of its replies. Shot `renamed-bill-keeps-its-chat`.
- **Recent chats.** The two chats without a document are listed and the bills' own chats are not. Shot `recent-chats`.
- **Old shared chat.** With both bills called `Bill`, one chat without a document is asked about each by `document_id`, as the page did before migration 023. Opened from `Bill chat`, it holds both answers. Shot `old-shared-chat-holds-both-answers`.
- **DocBot's late reply.** Hold a reply in one chat and open the other: no dots, and the box is enabled. Back in the first, the question and the dots show. After the release the reply is there once. Shots `docbot-other-chat-is-not-waiting`, `docbot-own-chat-is-still-waiting` and `docbot-reply-in-its-own-chat`.
- **Not a bill.** On a lease, ask for a bill reminder. Shot `not-a-bill-reply`.
- **Pin, on desktop.** Pin the chat from `Conversation options`, reload and open the menu again. Shot `pinned-chat-after-reload`.
- **Year.** Fill `Due date` with `0027-01-10` and click `Check values`. The alert is under `Due date`, which has focus, and both are in view. Shot `full-year-needed`. Open the other bill: no form is open. Shot `no-correction-on-the-other-bill`. With `2027-01-10` the bill can be confirmed. Shot `full-year-saved`.
- **Read back.** Delete the first bill. `GET /api/v1/conversations` no longer lists its chat and still lists the rest.

## Gotchas

- The first question on a document waits for its saved chat to load, so wait for the reply and not for the request.
- In a normal chat sent with a `document_id`, "this bill" also matches another bill whose whole title is `Bill`. Give both bills the same title before building the old shared chat.
- The dev server can miss an edit made on Windows. If a change does not show, restart the stack's web container.
- `Conversation options` also matches the buttons in Recent chats. Use `exact: true` for the menu inside a chat.
- `10 January 2027` is on the check screen too. Wait for `Confirmed · revision 1` before the last shot.
- On desktop the journey also takes the main screens at 820×1180 and 1920×1080 and checks for sideways scroll.
