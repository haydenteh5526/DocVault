# Plan: approve or cancel a reminder in the chat

**Status:** waiting for the owner's approval.
**Issue:** [#35](https://github.com/haydenteh5526/DocVault/issues/35), acceptance check 4. PR 1 of 2. [PR 2](2026-12-27-chat-approvals-2-steps.md) shows the steps behind each reply.
**Branch:** `feature/chat-approvals-1-reminder-card`, from `main` at `0c6c0fd`.
**Size:** about 200 lines of frontend code, two lines of backend copy and 250 of tests. No migration, route or dependency.
**Replaces:** Task A1.2 of the [20 November plan](2026-11-20-agent-experience.md), written before the Overview page, the DocBot name and the phone layout.

## Problem

DocBot can prepare a reminder in the chat, but the owner has to open the bill to approve it. The card in the chat also goes out of date. After the reminder is approved or cancelled on the bill, the card still says "Requires approval", even after a reload. It leaves out the billing period, the number of days before the due date and each person's share, all of which the approval saves.

The Ask AI panel on a document shows only text. It says "Open the bill to approve or cancel it" on the bill's own page, and the Summary tab doesn't show the new proposal until the page is reloaded.

## What the owner sees

One card, in DocBot (`/app/ask`) and in a document's Ask AI panel (decision C1). It reads the proposal's current state from the server.

| State | Badge | Line under it | Buttons |
| --- | --- | --- | --- |
| Reading the state | none | Checking this reminder… | Open bill |
| Waiting | Requires approval | Proposal {n} · not saved yet | Approve and save, Cancel proposal, Open bill |
| Approved | Saved | Saved · reminder for {date} | Open bill |
| Cancelled | Cancelled | Proposal {n} was cancelled. No reminder was saved. | Open bill |
| Bill or split changed | Out of date | Proposal {n} is out of date and was not saved. {reason} Ask again for a new one. | Open bill |
| Bill deleted | none | This bill has been deleted. | none |
| State can't be read | none | Could not check this reminder. | Try again, Open bill |

If the bill already has a saved reminder, the cancelled and out-of-date lines end with "Your saved reminder is unchanged." instead of "No reminder was saved.", as the bill's panel does.

Every state except "Bill deleted" lists what an approval saves: bill, amount due and revision, due date, billing period, remind on with the days before, and the split with each person's share and days at home. A date in the past says "This date has already passed." Under the details of a waiting proposal: "Nothing is sent to anyone. The reminder is saved in your account only."

The bill's own panel gains the "Billing period" row, because an approval saves it and the panel doesn't show it today.

DocBot's reply becomes "I've prepared a reminder for {title} on {date}, {n} days before €{amount} is due on {due date}. Nothing is saved until you approve it." The mobile app shows the same text. Saved conversations keep their old text.

## How approval stays exact

The approve and cancel routes, `reminders.py` and their tests don't change.

1. "Approve and save" sends the proposal id and the details on the card. The server compares them with the stored proposal and refuses any difference (`details_mismatch`).
2. The buttons show only when the server says this proposal is waiting. A chat message never approves anything.
3. The server locks the document, saves once and gives the same result to a repeat. The buttons are disabled while a request runs.
4. If the bill or split changed, the server refuses, saves nothing, and the card shows the out-of-date state.

## Changes

| File | Change |
| --- | --- |
| `frontend/src/components/ReminderDetails.tsx` | **New.** `ReminderDetailsList`, `daysWording`, `WHAT_HAPPENED`, `DEFAULT_WHAT_HAPPENED` and `REASON`, moved out of `BillReminder.tsx` without rewording. Adds the "Billing period" row |
| `frontend/src/components/ReminderCard.tsx` | **New.** `ReminderCard({ documentId, title, proposal, onOpenDocument })`: the table above |
| `frontend/src/components/BillReminder.tsx` | Imports the moved pieces |
| `frontend/src/components/AssistantAction.tsx` | The `reminder_proposal` case returns `ReminderCard`. The comment "Nothing here saves or approves anything" is corrected |
| `frontend/src/pages/AskAI.tsx` | Removes the "Reminder proposed" pill, which repeats the card |
| `frontend/src/pages/DocumentDetail.tsx` | `DocumentChat` keeps each message's `action`, shows `AssistantActionCard`, and refreshes the bill and Overview after a proposal, as `AskAI` does |
| `backend/app/services/assistant/tools.py` | The proposal reply and the "already waiting" reply |

`ReminderCard` details:

- It reads `useQuery(['document', documentId], () => getDocument(documentId))` and finds the proposal by `id`. A 404, or a document without that proposal, is the "Bill deleted" state.
- Approve calls `approveReminder(documentId, proposal.id, proposal.details)`. Cancel calls `cancelReminder(documentId, proposal.id)`.
- After either succeeds: `storeReminderProposal`, then invalidate `['document', documentId]` and `['overview']`.
- On a 409: show `WHAT_HAPPENED[code]` and "No reminder was saved." or "Nothing was changed." in a `role="alert"`, then read the state again.
- On any other failure, use the panel's words: "Could not confirm that the reminder was saved. Try again: approving again cannot save it twice." and "Could not cancel the proposal. Try again."
- After a decision, focus moves to the status line (`tabIndex={-1}`, `role="status"`), so it doesn't fall back to the page when the buttons go.
- Buttons wrap, and are at least 44 px high on a touch screen of any width. The card uses the existing tokens and adds no motion.

## Defects in today's screens

The captures are in `evaluation/visual-proof/plan-chat-approvals/` in the main checkout (ignored by Git).

| Defect | Capture | In this PR |
| --- | --- | --- |
| The card says "Requires approval" after approval and after cancellation | `14`, `15` | Fixed |
| After a proposal in the Ask AI panel, Summary says "No reminder yet" and the sidebar "All caught up". Proposing again there fails | `22`, `26` | Fixed |
| The Ask AI panel has no card or link | `21` | Fixed (C1) |
| The card's button opens the top of the bill, about 1,100 px above the reminder | `18` | Fixed. "Open bill" goes to `/app/documents/{id}?tab=info#bill-reminder-heading` |
| The reply and the card never name the bill | `10` | Fixed in both |
| "Open the bill" is said on the bill's own page | `21`, `27` | Fixed. The "already waiting" reply says "Approve or cancel it in the bill's Reminder section." |
| "Answers are grounded in this document only" is 10 px at 2.24:1 | `21`, `41` | Fixed: 12 px in `text-muted-foreground` |
| Overview doesn't warn about a reminder date in the past, a toast covers its content, and "nothing new" shows while reminders wait | `53`, `55`, `56` | Left |
| Activity's cards touch and show two links to one bill | `01b`, `10` | Left |
| The draft box cuts off its last lines, and a reload loses edits | `05`, `17` | Left |
| Chat's upload button is 40 px, and Download is 36 px at 820 px wide | `40`, `41` | Left |

## Tests, written first

`ReminderCard.test.tsx`:

1. Each row of the state table, with the exact copy and buttons.
2. Every detail the approval saves is on the card, including shares and days at home. The body sent equals the details shown.
3. A double click on "Approve and save" sends one request.
4. A 409 for a changed bill saves nothing, shows the reason and removes the buttons. A 500 keeps them.
5. Approved in the bill's panel while the card is open: the card shows "Saved" after its next read, with no buttons.
6. Focus lands on the status line after approve and after cancel.

`AskAI.test.tsx` and `DocumentDetail.test.tsx`: the card appears after a proposal and after a reload, on both surfaces, and the bill and Overview are refreshed. `BillReminder.test.tsx`: unchanged except for the new "Billing period" row. `test_assistant_tools.py`: the two new replies.

`e2e/app.spec.ts`: the existing scenario checks "not saved when proposed" and clicks "Open bill to see its status" (lines 472 to 549). Change those two strings and keep the rest. Add one scenario: propose in the chat, approve on the card, reload, see "Saved", then open the bill and find one saved reminder and one "approved" entry in its history. `e2e/phone.spec.ts`: no small targets or sideways scroll at 320 px with a waiting card.

## Checks

- [ ] The tests above fail first, then pass. The full frontend and backend suites pass.
- [ ] Every test in `backend/tests/test_reminders.py` passes unchanged.
- [ ] Proof: every state at 1366×768 on both surfaces, and the waiting card with a split at 320×700, 390×844, 820×1180 and 1920×1080.
- [ ] Code review with `reviewer-deep`, because this is reminder approval. Design review of the proof.

## Left out

- Approving from the Overview list or the Activity rail. Both keep their links to the bill.
- Showing a proposal DocBot didn't make in this chat. "Already waiting" replies keep their "Open bill" link.
- Sources in the document's Ask AI panel.
- The defects marked "Left" above. They go on issue [#57](https://github.com/haydenteh5526/DocVault/issues/57) if the owner agrees.
- A document's chat is found by its title, so two documents with the same title share one. The card still names its own bill and approves only that one. It needs its own fix.

## Owner decisions

| # | Decision | Recommendation |
| --- | --- | --- |
| C1 | Show DocBot's cards in the document's Ask AI panel too | Yes. The panel tells the owner to open the bill they are already on |
| C2 | Replace "not saved when proposed" and "Open bill to see its status" | Yes. The old words covered for a card that couldn't show the current state |
| C3 | Remove the "Reminder proposed" pill | Yes. The card's badge says the same thing |
