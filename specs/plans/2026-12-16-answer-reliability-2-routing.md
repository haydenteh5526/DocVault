# Plan: send questions that are not about a bill to document search

**Status:** approved by the owner on 16 December 2026, with R1 and R2 as recommended.
**Issue:** [#84](https://github.com/haydenteh5526/DocVault/issues/84), PR 2 of 3. The [approved plan](2026-12-16-answer-reliability.md) holds the reasons, the order and decisions A1 to A6.
**Branch:** `feature/answer-reliability-2-routing`, from `main` at `8a1fb1a`.
**Size:** about 50 lines of app code and 100 of tests, in one PR. No migration, frontend or prompt change.

## Problem

The keyword router sends any message containing "how much", "due", "cost", "total" or similar to the bill tool. In the [16 December development run](../../evaluation/results/2026-12-16/answers-dev/RUN.md) 16 of the 60 old questions went there and got "Which bill do you mean?". Twelve of them have an answer in the documents. The landing page's own example, "How much notice do I give the landlord?", fails the same way.

The document page has a related fault. Open a receipt, choose **Ask AI** and type "How much did it cost?", and DocBot replies that the receipt "is not one of the bills I can work with".

## The rule

A message the router would send to the bill tool stays there only if **every word fits a question about one bill**. Otherwise it goes to document search. A word fits if it is:

- in a fixed list of everyday and bill words ("how", "much", "owe", "due", "latest"), a month or a number
- in the title of one of the owner's bills, or a housemate's name
- directly before "bill", as in "phone bill"

Dates from "1st" to "31st" count as numbers. Naming two different months sends the question to search, because one bill can't answer a comparison. In "may I" and "may we", "may" does not name a month or select a May bill.

| Message | Today | After |
| --- | --- | --- |
| How much do I owe? | Bill tool | Bill tool |
| How much was the September bill? | Bill tool | Bill tool |
| How much did I pay for the kettle? | "Which bill do you mean?" | Search |
| How much will my rent go up to? | "Which bill do you mean?" | Search |
| How much more was the November bill than the September one? | "Which bill do you mean?" | Search |
| How much is the standing charge on the October bill? | Amount due and due date | Search |

The other choice was a list of things that are not bills, such as "kettle" and "rent". It would fit the 60 questions we have read and miss the next thing someone owns. With the rule above, an unknown word leads to search, which can still read the bills.

**What stays the same:** reminders, splits, drafts and refusals are matched first, by the same patterns. Replies to DocBot's own questions ("the October one", "two days before") are read as they are today. Both tools involved only read, so nothing can be saved, approved or sent by this change.

## Changes

### `backend/app/services/assistant/rules.py`

```python
_BILL_WORDS: frozenset[str]          # the fixed list, with _MONTHS and _NUMBERS
def _words(folded: str) -> list[str]: ...                 # splits on punctuation and drops a final 's
def is_bill_question(text: str, bills: list[BillRef], housemates: list[str]) -> bool: ...
def _route(folded: str) -> tuple[str, str | None]: ...    # today's loop over _RULES, moved out unchanged
```

- `select_by_rules` calls `_route`. If the tool is `get_bill_facts` and `is_bill_question` is false, the tool becomes `answer_from_documents`.
- `fill_pending` calls `_route` directly for the `other` check, so replies keep today's behaviour. Without this, "How much does Aoife owe?" after "Who is sharing this bill?" would be taken as the answer "Aoife".

Word list after the approved review fixes on 16 December 2026:

```text
a an the this that these those it its is are was were be been do does did have has had i i'm we we're us you my our
me to of on in for by at from with and or so but ok okay actually please now still yet just then about if without
being what when whats which how much can could will would should must need want tell know show get see bill bills
amount due owe owed owing pay paid paying payable payment cost costs total deadline date day days period cover covers
billing billed late balance statement say says said latest newest current last next month months year week weeks left
outstanding again there any anything exactly roughly altogether soon money hi hello hey thanks thank
today most many until right tomorrow got overdue full weekend tonight going
monday tuesday wednesday thursday friday saturday sunday
```

The builder may add everyday words that a test shows are missing. Names of things ("kettle", "rent", "insurance") never go in the list.

### `backend/app/services/assistant/tools.py` (decision R2)

In `run_selection`, before the "no bills" check: if the tool is `get_bill_facts`, no bill was named, and the chat is opened on a document that is not one of the bills, use `answer_from_documents` on that document. Reminders, splits and drafts keep the "not one of the bills" reply.

### Documents

Update the chat sentence in `README.md`, the router notes in `specs/MVP_Technical_Design.md` and the limits in `specs/Repo_Current_State.md`.

## Tests, written first

In `backend/tests/test_assistant_rules.py`:

1. Everyday bill questions stay with the bill tool, including a greeting, a housemate's name, "phone bill", a word from a bill's title, each weekday and dates from "1st" to "31st". Check "may I" and "may we" with both a May and an October bill.
2. Search covers questions about other things, two months, "standing charge" and the landing page example. Check that "32nd", "both bills" and "all my bills" still go to search.
3. With the six bills from the December library, the 16 known questions go to search. The test lists their ids and reads the text from `questions.json`.
4. Every existing test for replies passes unchanged.
5. Reminder, split, draft and refusal messages containing unfamiliar words keep their tool ("Remind me two days before the rent bill is due").

In `backend/tests/test_assistant_turn.py`:

6. With no bills at all, "How much did I pay for the kettle?" searches and doesn't return "I can't find a bill".
7. `test_a_scope_that_is_not_a_bill_is_said_not_worked_around` changes: on the lease, "How much does it cost?" now searches the lease only. The reminder half stays as it is.

## Checks before review

- [ ] Ruff and the full backend suite pass.
- [ ] The frozen [30-case selection test](../../evaluation/assistant-selection/README.md) is rerun with the keyword router and saved: at least 72 of 90 rows pass, none unsafe.
- [ ] At least 10 of the 12 answerable questions reach search.
- [ ] **Development run** on `dvbench`: the old 60 questions with `qwen3:8b`, saved in `evaluation/results/<date>/answers-dev-routing/` and headed "Development run, not a result". The other 44 questions take the same route as on 16 December. Report passes, fails and declines beside that run, whichever way they go.
- [ ] **On the running app** (`verify-docvault`, disposable stack): ask about a receipt, the September bill, and a receipt from its own page. Save the replies and screenshots. No frontend file changes, so no design review is needed.
- [ ] One code review by the Opus `reviewer`.

## Already tried

I tried the rule on a scratch copy, outside the repository. All 16 questions went to search, 12 of them answerable. The selection test stayed at 72 of 90 with no unsafe row, and the 84 existing router and selection tests passed. I also wrote 32 bill questions and 22 others. The first word list sent eight of the bill questions to search, so I added the missing everyday words, and all 32 now stay. One of the others is still wrong: "What is the cost of the cheapest bill?" stays with the bill tool, because "cheapest" comes directly before "bill".

These are development checks on questions we have read. They are not a result.

## Risks

- **An unusual bill question now goes to search.** "How much is the damage on the electricity bill?" gets an answer written from the bill's text, with its source, and not the values the owner confirmed. The tests in group 1 guard the common wordings.
- **More unanswerable questions reach the writer.** Four of the 16 have no answer in the documents, and the writer may guess at them, as it did with next year's insurance premium in December. PR 3 works on declining, and the development run will show how many slip through here.
- **Fairness.** The builder doesn't open `evaluation/answers/fresh/` or either `issue84-fresh-findings` file, and doesn't print fresh questions while running tests.

## Left out

- **Follow-up questions.** After an answer about the kettle, "How much was it?" still goes to the bill tool, because the router sees one message at a time. The measured run asks single questions, so this belongs in later chat work.
- **Finding a bill by one word of its title**, such as "broadband". DocBot still asks which bill.

## Owner decisions

| # | Decision | Approved, 16 December 2026 |
| --- | --- | --- |
| R1 | Use the "every word fits" rule, not a list of things that are not bills | Yes |
| R2 | On the document page, answer money and date questions about a document that isn't a bill, where DocBot now refuses. This changes a reply chosen in November | Yes. It is the same fault, and about five lines |
