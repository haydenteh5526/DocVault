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

**Revision 4, 27 December 2026.** Approved by the Architect after the code review, which found about 40 more phrasings that gave a wrong date or quietly used the setting. It replaces the way Revisions 1 to 3 recognise a time.

- DocBot uses a number or the setting only when it understands the whole message. Otherwise it asks.
- The title of the bill the reminder is for is taken out once, when the words round it can only mean the bill. "On Monday Gas" and a bill called "Tomorrow" ask. Other bills' titles are never taken out.
- A month, with or without a year, is taken out only when it matches this bill's title, due date or billing period, and comes between "the", "my", "our" or "about" and a kind of bill, "bill" or "one".
- One exact phrase gives the days: 0 to 60 days, as a number of days or weeks followed by "before", "early" or "ahead", or "on the due date". "A" counts as one.
- Every word left must be in one short list of words that carry no time. So "the bill due on Friday" asks, and so does any phrase nobody thought of.
- An answer to "how many days?" is a bare number or an exact phrase. Anything else about time asks again. Another kind of request is still handled as a new request.
- An answer to "which bill?" follows the same rule, and a new number replaces the earlier one.
- The days come only from the owner's message. If a local model saw a number the message doesn't hold, DocBot asks.
- `read_list_number` in `rules.py` now ignores replies over 40 characters, because a number followed by many spaces was slow to read. The [selection test](../../evaluation/results/2026-12-27/assistant-selection/rules-list-number/RUN.md) gives the same replies.
- The capped step gives the date instead of "today", because a chat can be reopened later.
- The document's Ask AI panel is part of the proof.

**Revision 5, 27 December 2026.** Approved by the Architect after the code re-check. Revision 4 took out the words it understood and judged what was left, so each rewrite could hide something: "the gas one" became "bill". This replaces its reader. Its other points stay, apart from the replies below.

- The whole message must match one complete shape. Nothing is removed first except case, extra spaces, one final ".", "!" or "?", an opening greeting or "please", and a closing "please" or "thanks", each with an optional comma. No match, or any other punctuation, means DocBot asks.
- A request is an opening, such as "remind me" or "set a reminder", then the bill, with at most one time phrase before or after it. The bill can be left out when there is a time phrase.
- The bill fills one slot after "about", "for", "to pay" or "before … is due". It is this bill's exact title, or "it", "this" or "that", or "the", "my", "our", "this" or "that", then an optional month (with or without a year) and an optional kind, then "bill" or "one". The month and kind must be this bill's own.
- A title that fills the slot is the bill, even if it holds a word such as "Mon". A title made only of times or numbers, such as "Tomorrow" or "10 January", asks unless "bill" follows it.
- The time phrase is 0 to 60 days, given in days or weeks "before", "early" or "ahead", or "on the due date". Without one, the setting is used.
- A reply to "which bill?" is a list number, the exact title or the bill slot, with at most one time phrase after it. Without a time, the first request is read. Anything else asks.
- A reply to "how many days?" is a bare number, a time phrase or a full request with one. Any other reply is a new request if the router picks another tool or another bill, if it is a question, if it starts with a verb such as "show", or if it is longer than eight words. Otherwise DocBot asks again.
- A number that only a local model saw also asks after "which bill?".

Added to Revision 5 after the builder listed what now asks. Nothing is rewritten here either.

- If this bill's title names no kind, any one kind fits the slot. If it names one, only that kind fits.
- A reply to "which bill?" may leave out the article and "bill" or "one": "October", "October 2027", "October bill", "electricity". A time after this short form needs a comma, because "October 5 days before" could mean 5 October.
- More openings: "nudge me", "alert me", "notify me", "set me a reminder", "I would like a reminder" and "I need you to remind me". A request can start with "and" or "also".
- One optional comma between the bill and a time phrase after it, and between a time phrase and the request after it, as in "Two days before it's due, remind me about this bill".
- "The deadline" means the due date, and "ahead of" means "before".
- An answer to "how many days?" that names another of the owner's bills is a new request, with or without a number. The bills are compared before the days are read, because a month can fit both.
- If a reminder message names a kind of bill that isn't in the chosen bill's title but is in another bill's, DocBot asks "Which bill do you mean?" instead of asking for days. The number of days survives the choice. The rule doesn't run on the answer to that question, because the owner has chosen.

**Revision 6, 28 December 2026.** Approved by the Architect after the third code re-check. Every wrong bill it found had one cause: when the router found no single bill, DocBot fell back to the last one talked about, although the message named another. One function now decides the bill for a reminder. It is used for a new request and for the answers to "which bill?" and "how many days?", and it replaces the comparisons added to Revision 5.

It takes the message, the bill that would be used and the owner's bills, and gives a bill or "ask which bill":

1. A title written out in full is the bill, and the longest one wins. Two different titles, or one title on two bills, ask. A title that is only a time counts when "bill" follows it.
2. Otherwise it takes the words of the message that are in any of the owner's titles, such as a kind, a month, a year or "Vodafone". Everyday words, and a month that belongs to a date, don't count. "Electric" and "electricity" are one word, and so are "Jan" and "January".
3. If the bill's title has all of them, or no other title has the missing ones, that bill is used.
4. If another title has a missing one, DocBot asks which bill. The bill's dates don't count here, so December's bill, due in January, doesn't answer to "the January bill" when there is a January bill.

A generated test runs conversations over many pairs and triples of titles and checks one rule, written without this function: a card is never for a bill whose title lacks a kind or month the owner named when another bill's title has it, and never for a shorter title when a longer one was written out.

Also fixed: "3 days", "a week", "2 please" and "on the day" as answers; "on the day it's due", "before due date", "in advance", "set up a reminder", "reminder for" and "remind me of" in requests; a full request in answer to "which bill?" keeps its days; a title such as "Monday bill" doesn't need "bill" twice; and a number that was rejected is forgotten when DocBot asks for days.

**Revision 7, 28 December 2026.** Approved by the Architect after the fourth code re-check.

- The question names the bill: "How many days before {title} is due should I remind you? It's due on {date}." A wrong pick then shows before the card.
- The bill the router picked counts only if its title is written out in full or shares a word with the words the message names. Otherwise the panel's bill is used, then the last one talked about, or DocBot asks which. The router reads the month in "on 3 January" and in "May I" as a bill.
- "Internet" and "broadband" are one kind of bill, and so are "phone" and "mobile". The reader and the rule share one table. The exact word comes first: they count as one kind only when no bill's title has the word the owner used. "The mobile bill" asks which bill when the last one was "Eir phone" and another is "Vodafone mobile". "Electric" and "electricity" stay one word.
- The everyday words that don't tell bills apart are taken from the reader's own shapes, so the two can't drift apart.
- A list number is a choice, so the rule doesn't run on it.
- While "which bill?" is open, a number is kept only from the reminder request it is about. Another tool or subject ends that request.
- "Cancel the reminder", "never mind" and the like close a question about a reminder. DocBot says "OK, I won't prepare a reminder." The step is "Stopped: you cancelled this request."
- The generated test also covers dates, "May I", the two pairs of kinds, titles with everyday words, other tools in between and the number on each card.

**Merge with `main` at `f8fa65c`, 28 December 2026.** A document's own chat never moves to another bill, as `main` decided. If a reminder there names another bill, DocBot now says so instead of preparing one for the open bill: "This chat is only about {title}. To set a reminder for another bill, open it first." The step is "Stopped: you named another bill." The other bills' titles are used only to notice this and never appear in the reply. Another document with the same title doesn't count. The generated test uses this rule for the panel.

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
| Capped | "Your setting is {s} days before, but the bill is due sooner, so the reminder is for {date}." |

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
