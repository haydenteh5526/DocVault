# Plan: each document has its own chat, and dates need a real year

**Status:** part of the owner's 27 December request to get the app ready to try.
**Branch:** `fix/right-bill-and-date`, from `main`.
**Size:** about 130 lines of app code and 220 of tests. One migration, no new route or dependency.
**Source:** problems 1, 2 and part of 17 in the 27 December hands-on test. Its screenshots are in `evaluation/visual-proof/hands-on-2026-12-27/` in the main checkout (ignored by Git).

## Problem

**One bill shows another bill's amount (Critical).** The Ask AI panel finds a document's chat by its title. Two documents called "Bill" share one chat, so the €45.00 bill's page says "amount due €80.10" above "Answers are grounded in this document only". Renaming a document loses its chat.

**A two-digit year hides a bill (High).** Typing 10 01 27 saves the year 0027. The check screen shows "10 January 27", which looks right. Overview then says nothing is due.

## Fix 1: a chat belongs to a document by id

- Migration `023_conversation_document`: `conversations.document_id`, nullable, a foreign key to `documents.id` with `ON DELETE CASCADE`, and an index on `(user_id, document_id)`.
- **Filling old rows.** Only chats whose title starts with "[" are looked at. If every saved reply that names a document names the same one, and the chat's owner still has it, the chat gets that id. If no reply names a document and exactly one of the owner's documents has the title in the brackets, it gets that id. Anything else stays empty. A mixed chat is never given to either bill. Downgrade drops the column.
- `POST /conversations` accepts `document_id` and gives a 404 for one that isn't the owner's. List and detail return `document_id`, and detail also returns `is_pinned`, so a pinned chat stops offering "Pin conversation".
- `POST /conversations/{id}/messages` in a document's chat always uses that document. A different `document_id` in the request gives 409 `document_mismatch`, and nothing runs or is saved.
- The panel opens the newest chat with this document's id, and creates one with it. A late reply for one document never appears on another after switching pages.
- Recent chats lists every chat without a document. Mixed old chats therefore show there, so nothing the owner wrote is lost. A normal chat whose title starts with "[" no longer disappears.
- Deleting a document deletes its chat. Today the chat stays in the database, hidden, with text from the deleted document.

## Fix 2: a real year

Due date and billing period must fall between 1 January 2000 and 31 December 2099. The page says "Enter a full year, for example 2027." and the server gives 422. Dates read from a document outside that range count as unread. Bills already saved with a bad year keep their values and can be corrected by confirming again.

## Tests, written first

1. Two documents with the same title have separate chats, in the API and in the page. A renamed document keeps its chat.
2. Another account's document id gives 404 on create, and its chats never appear. A mismatched id gives 409, and no message or reminder is saved.
3. The migration, on a real PostgreSQL database with rows for each case: one document named, several named, none named with one match, none named with two matches, a deleted document, another account's document, a broken saved reply, and a normal chat titled "[…". Upgrade, downgrade and upgrade again.
4. Deleting a document deletes its chat and no other.
5. Switching from one document to another while a reply is on its way.
6. Years 0001, 0027, 1999, 2000, 2099, 2100 and 10000 in the page and the API, for all three dates.
7. A pinned chat shows as pinned after a reload.

## Decided while building

- Migration 023 is stricter than the rule above in four cases, and each leaves the chat empty. The title must be exactly "[title] Chat", which is what the page has always written. One unreadable saved reply is enough to leave a chat empty. So is a reply that names one document while the title is another's. A chat matched only by its title must be newer than the document.
- In a document's chat, naming another bill no longer switches to it. The reply on a document that is not a bill now ends "To ask about a bill, open it first."
- A topic clicked on a summary is asked once, and only in that document's chat.

## Revision 1, 27 December 2026

From the builder's report and the design review of `b507a64`.

- **Panels start fresh for each document.** An open bill correction could follow the owner to another bill, and the server could accept it when both bills had the same unread fields. The bill form, tags, Share, related documents and the PDF page are now keyed by document, and an open delete question closes when another document opens.
- **DocBot keeps a late reply in its own chat.** The dots and the disabled box follow the chat too. A reply still being written is shown again when its chat is reopened, and a question whose chat was deleted is dropped.
- **A form message sits under the field it is about**, is linked to it and moves focus there. The wording is unchanged.
- **Recent chats shows an old "[Bill] Chat" as "Bill chat".** Only the display changes. Search and rename use the shown text.
- A bill request on a document that is not a bill no longer offers an "Open bill" button, which opened that same document.
- **Server, not changed.** The confirmation says nothing about which document it was made from, so the server cannot tell two identical reviews apart. Closing that needs a required `document_id` in `BillConfirmation`, compared with the document in the address, and a 409 `document_mismatch`.

## Revision 2, 27 December 2026

From the code review of `8ffd836`. Where it differs, it replaces the text above.

- **A document has one chat**, enforced by a unique index on `document_id` where it is set. That index also serves the lookup when a document is deleted, so the `(user_id, document_id)` index is gone. `POST /conversations` returns the document's existing chat with 200.
- **Migration 023** gives a document only to the chat used last. A chat older than its document, or a missing date on either, leaves it unassigned. It reads everything first, under a lock that lets the app keep reading, and then changes the table.
- **Work in progress stops when the account changes.** `isCurrentAccount` in `lib/auth.tsx` is checked before each further request, cache write or message, and signing out or in forgets the questions still waiting for a reply.
- A question is sent once, however often Enter is pressed. A document's chat shows a question whose reply is still being written when the owner comes back to it, and a topic clicked meanwhile goes after it in the same chat.
- A remembered chat that no longer exists opens an empty DocBot page. An open rename question closes when the chat changes.

## Revision 3, 27 December 2026

From the re-check of `a1d6c74`. Where it differs, it replaces the text above.

- **The migration is number 023**, after the accounts one. It takes all its locks before it reads, and never waits for one table while it holds another, so it cannot deadlock with a request. Chats and new documents wait until it is done.
- **A session, and not an account, owns work in progress.** `lib/session.ts` replaces `isCurrentAccount`. A session ends at every sign-out and sign-in, in every tab, and lasts through a token refresh. A signed-in request that outlives its session never settles, so nothing after it runs.
- **A document's questions wait in a queue outside the page**, in `lib/waitingReplies.ts`. Each is sent once and in order, wherever the owner is by then, and the chat shows them all.
- Nothing is said about an export, a shared link or a rename after its session has ended.

## Checks

- [ ] The tests fail first, then pass. The full backend and frontend suites pass, and the migration round trip passes.
- [ ] Proof at 1366×768 of two same-named bills with their own answers, the year message and Recent chats, and the main state at 390×844, 820×1180 and 1920×1080.
- [ ] Code review with `reviewer-deep`, because of the migration and ownership. Design review of the proof.
