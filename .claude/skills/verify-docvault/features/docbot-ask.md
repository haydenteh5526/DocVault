# DocBot ask

DocBot is the assistant at `/app/ask`. Asked about a bill, it answers from the bill's confirmed values with a Bill facts card. Asked for a reminder, it shows a Reminder proposal card marked `Requires approval` and `not saved yet`. The owner approves or cancels it on the card or in the bill's own Reminder panel, and the card always shows the state the server has. A document's Ask AI panel shows the same card. It refuses to pay bills or move money.

## Sub-features

- `ask-facts` a question about a named bill returns a `Bill facts` region with amount, due date and revision.
- `ask-reminder-card` a reminder request returns a `Reminder proposal` region that saves nothing.
- `ask-approve` `Approve and save` on the card saves the reminder once, and the card says `Saved` after a reload.
- `ask-open-bill` `Open bill` on the card opens the bill at its Reminder section, history `Proposed by DocBot`.
- `ask-steps` every new reply ends with `How DocBot did this · N steps`, open under the latest reply and closed under earlier ones.
- `ask-saved-days` a reminder request without a number, in DocBot or in a document's Ask AI panel, uses the days saved in Settings, fewer if the bill is due sooner, and a step says so. With no saved setting, or a message that isn't a complete request it knows, DocBot asks. For an overdue bill it says the date for a reminder has passed and offers `Open bill`. Journey: `docbot-saved-days`.
- `ask-split` a split request with no saved housemates answers `You have no saved housemates yet.`
- `ask-refuse-pay` `Pay this bill for me.` answers `I can't pay bills or move money.`
- `ask-draft` a supplier question returns an `Enquiry draft` region with an editable `Draft to edit`.

## How to get to it (user POV)

- Directly at `/app/ask`, or by submitting a question or chip from the Overview (`/app`).
- Desktop: `DocBot` in the left sidebar. Phone: the `DocBot` tab in the bottom bar.
- The composer: placeholder `Message DocBot`, button `Send message`.

## Driving it with Playwright

Preconditions:

- Signed in as account 2 with onboarding skipped.
- A bill of this run's own, uploaded as `verify-docbot-<timestamp>.png` and confirmed unchanged in its Bill review panel (`Review and confirm`, `Check values`, `Confirm and save`, then `Confirmed · revision 1`).

- **Ask about the bill.** `goInApp(page, '/app/ask')`, fill `Message DocBot` with `How much is <title> and when is it due?`, click `Send message`. `getByRole('region', { name: 'Bill facts' })` contains `€123.47` and the due date. Shot `answer-with-bill-facts`.
- **Ask for a reminder.** Send `Remind me two days before it's due.` `getByRole('region', { name: 'Reminder proposal' })` contains `Proposal 1 · not saved yet` and the date two days before the due date. Shot `reminder-proposal-card`.
- **Nothing saved.** `GET /api/v1/documents/<id>`: every `reminder_proposals[].reminder` is `null`.
- **Approve on the card.** Click `Approve and save`; `Saved · reminder for <date>` appears and the button goes. Reload: the card still says so. Shot `approved-on-card-after-reload`.
- **Check the bill.** Click `Open bill`. `getByRole('region', { name: 'Reminder', exact: true })` shows the same saved line, and its `History` group contains `Proposed by DocBot`. Shot `saved-in-bill-panel`. Exactly one proposal now has a saved reminder.

## Gotchas

- Keyless DocBot uses the keyword router and the no-key reply. Asserting exact wording of a generated answer is not meaningful here; assert the cards and their regions.
- Name the bill by its unique processed title (`Verify docbot <timestamp>`). With several bills in the account, `this bill` is ambiguous.
- `/app/ask` keeps its thread id in `sessionStorage` (`docbot-thread:*`), not in the URL. Read it there to delete the conversation in cleanup.
- The bill is due 20 days from today in Ireland (`dublinDate` in `frontend/e2e/dublinDate.ts`), because DocBot gives no reminder for an overdue bill.
- A saved household setting can't be removed, only changed. `docbot-saved-days` saves one on account 2 and needs account 1 to have none, so don't save household settings on account 1.
- Use account 2: the e2e suite does the same so DocBot's checks do not race bill journeys on account 1.
