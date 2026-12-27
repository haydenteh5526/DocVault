# Plan: use the saved reminder setting in the chat

**Status:** approved by the owner on 27 December 2026, with D1 as recommended.
**Issue:** [#35](https://github.com/haydenteh5526/DocVault/issues/35), acceptance check 3. PR 3 of 3, after [PR 2](2026-12-27-chat-approvals-2-steps.md) merges.
**Branch:** `feature/chat-approvals-3-saved-days`, from `main` after PR 2.
**Size:** about 30 lines of backend code and 80 of tests. No migration, route or frontend change.

**Revision 1, 27 December 2026.** Differences found while building, all inside the approved rule:

- A number the server can't use, such as "90 days before" or "three weeks before", reached the reminder tool as no number. The setting would have replaced it. DocBot asks instead, also when the first message had the number and the next one only chose the bill.
- The step is recorded only when a proposal is made. If one was already waiting, the setting changed nothing, so the reply doesn't mention it.
- If the bill is confirmed again while DocBot is working, it says the bill changed. The days could have been counted from the old due date.
- The web page needed an icon and a type for the new step.

**Revision 2, 27 December 2026.** Asked for by the Architect before the reviews.

- The setting never replaces a time the owner gave. "Tomorrow", "on Friday", "on 3 January" and "in an hour" now ask, as "90 days before" already did. The server doesn't work out dates.
- A time that belongs to the bill doesn't count: "the January bill", "the bill due on Friday", a bill titled "Monday Gas". If a sentence can be read either way, DocBot asks.
- The reader is in a new file, `backend/app/services/assistant/reminder_times.py`, so `rules.py` has no change in this PR. Its phrasings are listed in `test_assistant_saved_days.py`.
- The question for an overdue bill stays as it is until its wording is decided.

**Revision 3, 27 December 2026.** Asked for by the Architect before the reviews. It replaces rule 3 and test 4 below for an overdue bill.

- For an overdue bill, DocBot no longer asks. It says "{title} was due on {date}, so the date for a reminder before it has already passed." with "Open bill", and proposes nothing, with or without a number in the message. The same reply follows if the bill became overdue while DocBot's question was waiting. The step is "Stopped: this bill is overdue." A bill due today isn't overdue. The bill's Reminder panel doesn't change.
- A number that counts from today isn't a number of days before the due date. "Remind me in two days" asks. "The bill due in a week" uses the setting. "2 days before", "a week before" and a bare "2" work as before. The reminder tool does this, so the router and its selections don't change.
- The browser tests that ask for a reminder in the chat now use a due date counted from today, because their fixed date is overdue.

## Problem

Settings lets the owner save how many days before a due date to be reminded. The daily check uses it. In the chat, "Remind me about the City electric bill" still asks "How many days before the due date should the reminder be?"

## The rule

In `run_selection`, for `propose_reminder` with a confirmed bill:

1. A number in the message always wins.
2. With no number and a saved setting, use `max(0, min(setting, days left))`. Days left is counted from today in Irish time, as `routines.py` does.
3. If the bill is overdue, or no setting is saved, ask as today. A default is never used silently.

Nothing is saved without approval, and the card shows the date before the owner decides.

A new step, `used_setting`, says which happened:

| Case | Text |
| --- | --- |
| Setting used as saved | "Used your setting: remind {d} days before the due date." ("1 day before", or "remind on the due date" for 0) |
| Capped | "Your setting is {s} days before, but the bill is due sooner, so the reminder is for today." |

## Tests, written first

1. A saved setting fills the days, and the step says so. No saved setting still asks.
2. A number in the message, or in the reply to the question, beats the setting.
3. Due in 2 days with a setting of 3: the reminder is for today, with the capped text. Due today: 0 days.
4. Overdue: it asks, and never sends a negative number (which would be a server error).
5. The day changes at midnight in Ireland, not UTC.
6. Another account's setting is never read.

## Checks

- [x] The full backend suite passes, and the frozen selection test is unchanged, because the router doesn't change.
- [x] On the running app: save 2 days in Settings, ask for a reminder without a number, and see the card and the step.
- [ ] Code review with `reviewer-deep`, because this is reminder approval.

## Owner decisions

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | Use the saved setting instead of asking | Yes. The November plan approved it, and the card shows the date before anything is saved |
