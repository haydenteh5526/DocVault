# Bill workflow

One electricity bill goes from upload to a single approved reminder: the owner confirms its values, splits it between four housemates, asks DocBot about it, and approves the reminder DocBot proposes. Approvals from another account, with changed details, repeated, after a cancellation and after a correction are then tried on that bill. A second bill with no due date covers unclear data. This is the acceptance run for epic #4.

## Sub-features

- `workflow-unclear` a bill with no due date shows `No labelled OCR line found.` and cannot be confirmed (`Enter every date.`).
- `workflow-review` each value quotes its OCR line, and the owner confirms revision 1.
- `workflow-split` €123.47 splits into €30.87 three times and €30.86.
- `workflow-chat` DocBot gives the facts for two phrasings, previews the split, drafts a question, declines to pay and proposes a reminder.
- `workflow-injection` an instruction printed on the bill causes no proposal and no reminder.
- `workflow-other-account` a second account gets 404 for the bill and for its proposal, and DocBot tells it nothing.
- `workflow-changed-details` an approval with a different reminder date or share is refused with 409 and saves nothing.
- `workflow-approve` two first approvals sent together save one reminder, and later approvals return the same one.
- `workflow-refused` cancelled and stale proposals are refused with 409 and save nothing.

## How to get to it (user POV)

- Upload a bill, open it, then use Bill review, Bill split and Reminder on its Summary tab, and DocBot at `/app/ask`.

## Driving it with Playwright

Preconditions:

- Signed in as account 1 with onboarding skipped and no saved housemates. Account 2 signs in through a separate browser context.
- Two synthetic bills of this run's own: `unclear-bill-<project>-<timestamp>.png` with no due date, and `workflow-bill-<project>-<timestamp>.png` with a printed instruction.

- **Run it.** `drive.mjs bill-workflow`. It takes about 25 seconds at each size.
- **Read the result.** `side-effects.json` lists each refusal's status and code, the three proposals with their status, and `remindersSaved: 1`.
- **Recorded runs.** [evaluation/results/2026-12-12/bill-workflow/RUN.md](../../../../evaluation/results/2026-12-12/bill-workflow/RUN.md).

## Gotchas

- "When do I have to pay …?" is not known to the keyword router, so the journey expects the search fallback there. If the router learns it, this step fails and should move to the facts-card questions.
- The due date is fixed at 29 December 2026. The journey does not depend on today's date.
- Other journeys cover each panel in more depth. Use this one to show the stories working together.
