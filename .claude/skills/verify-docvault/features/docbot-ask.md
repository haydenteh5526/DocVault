# DocBot ask

DocBot is the assistant on the home screen and at `/app/ask`. Asked about a bill, it answers from the bill's confirmed values with a Bill facts card. Asked for a reminder, it shows a Reminder proposal card marked `Requires approval` and `not saved when proposed`; approval happens only in the bill's own Reminder panel. It refuses to pay bills or move money.

## Sub-features

- `ask-facts` a question about a named bill returns a `Bill facts` region with amount, due date and revision.
- `ask-reminder-card` a reminder request returns a `Reminder proposal` region that saves nothing.
- `ask-open-bill` `Open bill to see its status` on the card opens the bill with the proposal awaiting approval, history `Proposed by DocBot`.
- `ask-split` a split request with no saved housemates answers `You have no saved housemates yet.`
- `ask-refuse-pay` `Pay this bill for me.` answers `I can't pay bills or move money.`
- `ask-draft` a supplier question returns an `Enquiry draft` region with an editable `Draft to edit`.

## How to get to it (user POV)

- The DocBot home after sign-in (`/app`), or `/app/ask`.
- Desktop: `DocBot` at the top of the left sidebar. Phone: the `DocBot` tab in the bottom bar.
- The composer: placeholder `Message DocBot`, button `Send message`.

## Driving it with Playwright

Preconditions:

- Signed in as account 2 with onboarding skipped.
- A bill of this run's own, uploaded as `verify-docbot-<timestamp>.png` and confirmed unchanged in its Bill review panel (`Review and confirm`, `Check values`, `Confirm and save`, then `Confirmed · revision 1`).

- **Ask about the bill.** `goInApp(page, '/app/ask')`, fill `Message DocBot` with `How much is <title> and when is it due?`, click `Send message`. `getByRole('region', { name: 'Bill facts' })` contains `€123.47` and `23 November 2026`. Shot `answer-with-bill-facts`.
- **Ask for a reminder.** Send `Remind me two days before it's due.` `getByRole('region', { name: 'Reminder proposal' })` contains `not saved when proposed` and `Remind on 21 November 2026`. Shot `reminder-proposal-card`.
- **Nothing saved.** `GET /api/v1/documents/<id>`: every `reminder_proposals[].reminder` is `null`.
- **Approve in the bill.** On the card click `Open bill to see its status`. `getByRole('region', { name: 'Reminder' })` shows `Approve this reminder` and its `History` group contains `Proposed by DocBot`. Click `Approve and save`; `Saved · reminder for 21 November 2026` appears. Shot `approved-in-bill-panel`. Exactly one proposal now has a saved reminder.

## Gotchas

- Keyless DocBot uses the keyword router and the no-key reply. Asserting exact wording of a generated answer is not meaningful here; assert the cards and their regions.
- Name the bill by its unique processed title (`Verify docbot <timestamp>`). With several bills in the account, `this bill` is ambiguous.
- `/app/ask` keeps its thread id in `sessionStorage` (`docbot-thread:*`), not in the URL. Read it there to delete the conversation in cleanup.
- Use account 2: the e2e suite does the same so DocBot's checks do not race bill journeys on account 1.
