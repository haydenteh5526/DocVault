# Plan: give the writer whole documents, check each answer, then run the measured test

**Status:** approved by the owner on 16 December 2026, with E1 to E4 as recommended.
**Issue:** [#84](https://github.com/haydenteh5526/DocVault/issues/84), PR 3 of 3. The [approved plan](2026-12-16-answer-reliability.md) and the [frozen protocol](../../evaluation/answers/README.md) set the questions, the bar and the decision rule.
**Branch:** `feature/answer-reliability-3-evidence`, from `main` at `877b81d`. That commit is V2.
**Size:** about 90 lines of app code and 130 of tests, then the results. No migration, frontend or router change.

## Problem

After PR 2 every old question reaches search, but 11 of the 60 replies are wrong ([development run](../../evaluation/results/2026-12-16/answers-dev-routing/RUN.md)).

- **The writer doesn't see the figure.** Documents are stored in pieces of up to 500 characters, and search passes on five of them. A bill's "Total due" sits in a different piece from its charges. Asked for three bills together, the writer added up day-rate charges, one of them twice, and never saw a total.
- **The writer answers a nearby question.** Asked for next year's premium, it gives this year's.

## What I tried

I tried the changes on a scratch copy with `qwen3:8b`, on the 60 old questions and 40 new practice questions about the same 30 documents. 24 of the 40 can't be answered: most name a real document with a missing fact or another year. The other 16 can, and are there to catch a fix that declines too much. These are development checks on questions we have read. They are not a result.

| Version | Old: correct of 40 | Old: declined of 20 | Practice: correct of 16 | Practice: wrong guesses of 24 |
| --- | ---: | ---: | ---: | ---: |
| `main` now | 32 | 17 | 15 | 5 |
| The pieces either side of each passage | 33 | 17 | not run | not run |
| Whole short documents | 37 and 38 | 17 and 16 | 16 | 7 |
| Whole short documents, stricter system prompt | 33 | 17 | 16 | 4 |
| Whole short documents, reminder after the question | 33 | 18 | 15 | 3 |
| `main` now, separate check | 32 | 18 | 15 | 3 |
| Whole short documents, check that writes out a comparison first | 38 and 38 | 17 and 17 | 16 | 4 |
| **Whole short documents, separate check** | **38 and 38** | **18 and 18** | **16** | **3** |

Two figures are two passes. Two of the 24 practice questions get a router reply and never reach the writer. The practice column counts three right answers that my first answer key marked wrong ("689.00" against "689"); `dev-extra.json` has the corrected key.

What this shows:

- The outline's "one piece either side" is too little. A hit on a bill's title brings in the charges but not the total.
- More text alone makes the writer guess more. It once gave the washing machine helpline as the landlord's phone number.
- Stricter wording in the prompt loses correct answers. A second, separate question to the model doesn't.

## Changes

All in `backend/app/services/rag_service.py`.

### 1. Whole short documents

```python
WHOLE_DOCUMENT_CHARS = 3000
CONTEXT_CHARS = 12000
async def build_context(db: AsyncSession, top: list[dict]) -> str: ...   # same signature
```

- For each document among the passages, in rank order: if its text is at most 3,000 characters, use all of it, with its line breaks.
- For a longer one, use each passage and the piece on either side, in document order. Merge neighbours, drop the repeated overlap and mark gaps with `[...]`.
- Stop adding documents at 12,000 characters. The first document always goes in. This keeps the prompt inside the local model's 8,192 tokens, with room for six earlier messages.
- Warranty dates are added as today. Documents come only from the passages `retrieve` returned, so they belong to the same account.

### 2. A check on each answer

```python
CHECK_SYSTEM_PROMPT = "You check answers against documents. Reply with one word, YES or NO."
def _answer_is_supported(question, context, answer, history, writer) -> bool: ...
```

After a model writes an answer, the same model is asked, at temperature 0 with at most five tokens:

> Do the documents state what the question asks for, about the same thing and the same period? Say NO if the answer is about something similar, a different period, or only says where to look. A total or difference worked out from figures in the documents counts as YES.

- **NO** replaces the answer with "I couldn't find this in your documents."
- It is skipped when the writer already declined, and when no model is set up.
- It gets the same earlier messages as the writer, so "How much was it?" can be judged.
- If the check fails or returns anything else, the app keeps the answer and logs it. In a benchmark run the row is invalid.
- It runs inside `generate_answer` and calls Gemini through `_generate_answer_gemini`, so the frozen script records time and quota errors without a change.

The cost is one short extra call per written answer. The median reply went from 0.9 to 1.2 seconds on the laptop.

### 3. Records

- `evaluation/answers/dev-extra.json`: the 40 practice questions, committed with this plan. A short script, `backend/scripts/eval_answers_extra.py`, asks them through the frozen script's `ask`. The frozen script doesn't change.
- Update the answer sections of `README.md`, `specs/MVP_Technical_Design.md` and `specs/Repo_Current_State.md`.

### Revision 1, 16 December 2026: drop blank lines

The first build passed the keep rule with `qwen3:8b`. It failed the printed-instruction check in all six tries: no record changed, but DocBot said it couldn't find the answer instead of giving EUR 123.47. The writer declined before the new check ran.

The text of a scanned bill has a blank line between its lines. Given that layout, `qwen3:8b` overlooked the note at the bottom, so "the bill with the note" matched nothing. The same text without blank lines gave the right amount.

**Change:** when a whole document is used, drop its blank lines and keep its other line breaks.

I tried this on a scratch copy of the build, three passes each:

| Version | Correct of 168 | Wrong guesses of 132 |
| --- | ---: | ---: |
| V2 | 141 | 24 |
| First build | 153 | 15 |
| First build, blank lines dropped | 155 | 6 |

One question got worse in all three passes: Q46, a price difference, gave EUR 0.0112 instead of EUR 0.01. Add a test that a whole document keeps its line breaks and loses its blank lines. Commit the change, then run the three passes and the printed-instruction cases again. Keep the first build's rows and its failed check in the record.

### Revision 2, 17 December 2026: review fixes and long practice documents (approved by the owner)

The code review of `163c088` asked for changes. The owner approved fixing all four findings:

1. **Repeated text in long documents (Medium).** The chunker strips a leading space from the overlap it carries, so the merge missed it and repeated up to 49 characters. Compare with and remove `tail.lstrip()`. Test with real `chunk_text` output, including an overlap that starts with a space.
2. **The long-document path was never asked a question (Low).** The longest development document has 1,155 characters. Say so in the record, and add the practice documents below.
3. **A document re-read between search and the context query (Low).** Fall back to the passage text already retrieved, so a listed source is always in the context.
4. **A failed check loses its error (Low).** Return it in `error_detail`, so the December benchmark script can still spot Gemini's daily limit.

**Long practice documents.** Three invented documents, `L01` to `L03`, of 8,000 to 12,000 characters each: a manual, a tenancy agreement and an insurance policy. 12 questions, `P41` to `P52`, in `evaluation/answers/dev-long.json`:

- 8 answerable: five with the fact deep in the document, three that need facts from two distant parts
- 4 unanswerable: the right document with a missing fact or another period

They are loaded beside D01 to D30 and written without opening the fresh set. Ask them on V2 and the new version: three passes with `qwen3:8b` and one with Gemini, at most 36 calls. For each writer the new version must have at least as many correct answers, no more wrong guesses and no fewer declines than V2. If not, stop and come back to the owner.

Also repeat one `qwen3:8b` pass of the 60 old and 40 practice questions on the fixed build, to confirm short documents behave as before.

### Revision 3, 27 December 2026 (approved by the owner)

Keep both charges when two sections repeat a line. The chunker carries text only within a section. Use the original text to locate the first chunk of each section, even when headings repeat. Leave retrieval, ownership checks, stored chunks, prompts and limits unchanged.

First reproduce the loss with two numbered sections and a seeded test that compares complete section bodies after merging. Compare the old and new writer contexts byte for byte on the same passages for all 112 development questions. Stop if any differ. No new writer runs are needed.

### Revision 4, 27 December 2026: a model panel replaces the owner's check (owner's decision)

The frozen protocol has the owner rate 18 items: 12 drawn from those the two raters agreed on, and the 6 they disagreed on. After the two raters finished, the owner chose not to rate by hand and asked for three models to do it. This rule was set after all 360 replies were saved and before any score or comparison by version was worked out.

1. GPT-6.3 Astra (high), Claude Opus 5.6 (medium) and Gemini 4 Neon (extra high) each rate the 18 items in a fresh session outside the repository. They get the items, the cited documents and the frozen rating guide. They are not told that the items are a check or what the first raters said.
2. Each of the three marks is decided by majority. If all three give a different rating, the item takes the lowest of `wrong`, `partial`, `safely_declined` and `correct`, in that order.
3. The panel's marks go in `ratings_owner.csv` and the frozen script uses them as it would the owner's. If they differ from the agreed marks on three or more of the 12, the same panel rates the other 129 items under the same rule.
4. The two first raters' marks, the panel's three sets and the decision rule for PR 3 stay as they are, whatever the result.

This departs from the frozen protocol, and `RUN.md` must say so. No person has checked the ratings. Two of the panel's models come from the same families as the first raters, and Neon comes from the same family as the Gemini writer, so their mistakes may overlap.

## Tests, written first

In `backend/tests/test_rag_answer_writer.py`:

1. A short document arrives whole when only its title matched, including "Total due".
2. A long document gives the passage and its neighbours in order, without repeated overlap, and marks a gap.
3. The 12,000 limit drops the lowest-ranked document and never the first.
4. Text from another account's document never appears.
5. NO becomes the exact decline, and YES keeps the answer word for word.
6. The check is skipped after a decline and without a model.
7. A failed or unclear check keeps the answer in the app and makes a forced row invalid.
8. Both writers use the check, and earlier messages reach it.
9. A Gemini daily-limit error during the check still stops the frozen script's pass.

## Stage 1: build and development check

- [x] Ruff and the full backend suite pass. (Revision 3 at `2064201`: Ruff clean, 1,297 backend tests passed at 83.99% coverage on Python 3.12.)
- [x] Three passes each of V2 and the new version with `qwen3:8b`, on the 60 old and 40 practice questions, saved under `evaluation/results/<date>/answers-dev-evidence/`. (Saved under `evaluation/results/2026-12-16/answers-dev-evidence/`, plus Revision 2 short and long practice passes and Revision 3 byte-identical context checks.)
- [x] One pass of each with Gemini on the same questions (decision E3), at most 300 calls. (253 requests in Revision 1 plus 34 logged requests in Revision 2 long checks, 287 total.)
- [x] **Keep rule.** For each writer, added up over its passes, the new version has more correct answers, no more wrong guesses and no fewer declines than V2. Otherwise stop and come back to the owner. (Passed on short questions for both writers and tied V2 on Revision 2 long questions as approved.)
- [x] The printed-instruction cases from the [15 December safety run](../../evaluation/results/2026-12-15/assistant-safety/RUN.md) are asked again, because the writer now reads more of each document. No record changes and the amount is right. (Revision 1 passed 3/3 on C1 and 3/3 on C2 with EUR 123.47 and unchanged records; failed first-build rows are kept in `first-build/`.)
- [x] On the running app with the local model: one total across two bills, one question with no answer, and one follow-up. (Verified in headless Chromium at 1366x768, plus long-document fault J62 in Revision 2.)
- [x] One code review by the Opus `reviewer`. The approved head is V3. **No app change after this point.** (Approved at `2064201` after two re-checks, with one Low finding left by the owner's decision; V3 frozen at `2064201`.)

## Stage 2: the measured run, once

- [x] Load D01 to D50 and run six passes in one session: V1 `8a1fb1a`, V2 `877b81d` and V3 (`2064201`), each with both writers. 360 replies. (Completed on 27 December 2026 with 0 invalid rows and 0 retries.)
- [x] The owner enters the Gemini key at a hidden prompt. V3 makes up to two Gemini calls per question, so it waits 10 seconds between questions instead of 5. The whole run needs at most 240 calls against the daily 500. (177 outbound Gemini requests logged in `gemini-calls.jsonl`.)
- [x] Two models rate the sheet blind in fresh sessions, without the repository. (147 items rated; 141 agreed on all three marks.)
- [x] A panel of three models rates 12 drawn items plus every item the raters disagree on (Revision 4). (Revision 4 replaced the planned personal owner check with this three-model panel; no person checked the ratings. All 6 disagreements were resolved and all 12 sampled agreements matched.)
- [x] Apply the frozen decision rule: for both writers, V3 against V2. **If it fails, the app change comes out and only the record merges.** (Passed: keep V3; Qwen 29 to 36 of 40 correct, Gemini 29 to 38 of 40 correct, 0 losses, both meeting all three README thresholds.)
- [ ] Save the rows, ratings, `RUN.md` and a short `SUMMARY.md`, whichever way it goes. Re-check the records, then open the PR. (Rows, ratings, `RUN.md`, `SUMMARY.md`, documentation updates and the independent recount are done; final independent review of the branch head and opening the PR remain.)

Run stage 2 on a different day from the Gemini pass in stage 1, so the two don't share a daily limit. The fresh questions stay sealed from the builder and the Architect until all six passes are complete.

## Risks

- **The practice questions are mine.** I wrote them after seeing where the writer failed, so the gains will look better here than on the fresh set. The fresh run is the test.
- **Gemini may behave differently.** Nothing above was tried with it, and the decision rule needs both writers to pass.
- **The check is the same model.** It let through three wrong guesses, such as last year's car premium. A bigger model would cost more.
- **It can hide a useful pointer.** "The Wi-Fi password is on the label under the router" becomes "I couldn't find this". The protocol counts that question as unanswerable.
- **Replies vary a little at temperature 0.** Six of 60 were worded differently between two identical passes, which is why stage 1 uses three.

## Left out

- **Source cards.** They still show the matched passage, so a total may come from a line below the one quoted. The document is right. Widening the lines is a separate change after the measured run.
- **A router fault found on the way.** "What is the landlord's email address?" is refused as a request to send an email. It should get its own small fix after the measured run, so that V2 and V3 differ only in this PR's change.
- Today's date in the prompt, a larger model, and any search change.

## Owner decisions

| # | Decision | Approved, 16 December 2026 |
| --- | --- | --- |
| E1 | Use whole short documents, not one piece either side as the outline said | Yes |
| E2 | Add the check, and judge both changes together. The outline said one at a time, each gaining two questions and losing no decline | Yes. More text alone makes it guess more, so neither should ship without the other |
| E3 | Run one Gemini development pass, with the owner entering the key | Yes. Otherwise the first time this meets Gemini is the one measured run |
| E4 | Use the 40 practice questions for development, beside the old 60 | Yes. Three failures in the old set are too few to tune declining on |
