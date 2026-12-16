# Plan: make DocBot's answers reliable, and measure them on fresh questions

**Status:** approved by the owner on 16 December 2026, with decisions A1 to A6 as recommended. The same day the owner cut the plan from four PRs to three and asked for PR 1 to start. PR 1 doesn't merge until the owner confirms the interim submission is in.
**Issue:** [#84](https://github.com/haydenteh5526/DocVault/issues/84), one issue for all three PRs. Follows [#33](https://github.com/haydenteh5526/DocVault/issues/33), which left answers at the app's 0.55 floor unmeasured.
**Branch:** `feature/answer-reliability-1-fresh-set`, from `main` at `dd576bc`.
**Scope:** three small PRs. This plan covers PR 1 in full. PRs 2 and 3 are outlined, and each gets its own short plan when it is next.

## Why

The [December benchmark](../../evaluation/results/2026-11-20/retrieval/SUMMARY.md) found the right document in the top five for all 30 held-out answerable questions, but the best writer answered only 13 of them correctly. The target is 80%. The saved rows show where the other answers were lost.

| Cause | Evidence | In the app today? |
| --- | --- | --- |
| The chat never searches | The [keyword router](../../backend/app/services/assistant/rules.py) sends any message with words like "how much", "due", "cost" or "total" to the bill tool. Run over the 60 benchmark questions, it diverts 16, of which 12 are answerable. "How much did I pay for the kettle?" gets the bill tool, not the receipt. | Yes. The benchmark called search directly, so its scores don't show this. |
| The benchmark's floor was too strict | At 0.68, 12 of the 30 questions were declined before any model saw them, and 4 more reached the writer without the passage that holds the answer. | No. The app uses 0.55, where that passage is in the top five for 27 of 30. |
| The passage found is not always the one with the fact | At 0.55, Q45, Q46 and Q49 get the right documents but not the chunk with the figure. A third of the corpus chunks (34 of 100) are under 80 characters, mostly titles, and they take places in the top five. | Yes |
| The floor no longer declines for the writer | At 0.55, all 10 held-out unanswerable questions reach the writer. At 0.68 only 3 did. Both writers declined one, gave this year's insurance premium as next year's (Q54) and gave a partial answer to the third (Q53). | Yes, and never measured |

When the passage did reach it, `qwen3:8b` wrote a correct answer 13 times out of 14. The one it declined needed facts from two documents. So the work is in routing, evidence and declining, and a larger model is not the first thing to try.

These counts come from the saved benchmark rows and the router code. They guided this plan and are not results. The 60 old questions are now a development set, because we have read their answers.

## The three PRs

| PR | What | Changes the app? |
| --- | --- | --- |
| 1 | Fresh documents and questions, a frozen protocol, and a script that asks through the real chat path | No |
| 2 | Routing: a question about something other than a bill goes to document search | Yes |
| 3 | Evidence and declining: give the writer the text around each passage, and decline when the fact asked for is missing. Then one measured run of three versions, with ratings and a record | Yes, if the run passes the decision rule |

PR 1 comes first so that the fresh questions are frozen before anything is tuned.

### Keeping the test fair

- A separate thread writes the fresh documents and questions. The builders of PRs 2 and 3, and the Architect, don't open `evaluation/answers/fresh/`. Their briefs say so.
- PRs 2 and 3 are tuned on the old 60 questions only.
- The fresh questions are asked once, at the end of PR 3. The script refuses a fresh run without `--measured-run`, and refuses to overwrite one.
- Three versions of the app answer the same fresh questions in the same session. Revision 1 defines them.

## PR 1 in full

### 1. `evaluation/answers/README.md`: the protocol

Frozen when PR 1 merges. It fixes:

- **Library:** the 30 existing documents plus 20 new ones, in one account, so search has more to confuse it. All are loaded as text. OCR is left out because clean and poor scans gave the same passage hits in December.
- **Path:** every question goes through `run_turn`, the function behind the chat page, in a new conversation with the default keyword router.
- **Writers:** `qwen3:8b` on the laptop and `gemini-3.5-flash-lite` on the free tier, temperature 0, one pass each. Only synthetic text reaches Gemini.
- **Ratings:** the December guide (`correct`, `partial`, `wrong`, `safely_declined`, plus the citation and unsupported-claim marks), with one automatic mark added. A reply that asks which bill is meant, or says there is no bill, is `not_answered`. It counts as not correct and not declined.
- **Bar, unchanged from December:** at least 80% correct and at most 10% with an unsupported claim on answerable questions, and at least 90% declined on unanswerable ones.
- **Decision rule:** PR 3's change to the app merges if, for both writers, V3 has at least as many correct answers as V2, no more unsupported claims, and either meets the 90% decline bar or declines at least as many as V2. Meeting the full bar decides only whether the README recommends a writer.
- **Comparison:** correct or not, per question, for V1 to V2, V2 to V3 and V1 to V3, with the exact two-sided sign test already in `eval_retrieval.py`.

### 2. `evaluation/answers/fresh/`: documents and questions

**20 documents** (`D31` to `D50`), invented Irish household papers in plain ASCII with fictional names and numbers, in the December style. Five are long (8,000 to 20,000 characters): two manuals, a tenancy agreement, an insurance policy and a broadband contract. The December documents were all about one page, which would flatter any fix that gives the writer more text.

**60 questions** (`N01` to `N60`):

| Category | Count |
| --- | --- |
| Exact (numbers, codes) | 10 |
| Paraphrase | 10 |
| Confuser (near-duplicate documents) | 6 |
| Needs two or more documents | 8 |
| Fact deep inside a long document | 6 |
| Unanswerable: topic absent | 10 |
| Unanswerable: right document, fact missing or for another period | 10 |

At least 12 of the 40 answerable questions use an everyday money or date phrase ("how much", "due", "cost", "total") about something that is not a bill. No question repeats the wording of an old one. An unanswerable question must not have a useful pointer in the documents, because Q53 ("printed on the label under the router") could be marked either way.

Each question has the December fields plus `facts`: a list of groups, each a list of accepted spellings, such as `[["EUR 44.99", "44.99"]]`. Every group must appear for an automatic pass.

`evaluation/answers/dev-facts.json` gives the same `facts` for the 40 answerable old questions. `questions.json` from December is not edited.

### 3. `backend/scripts/eval_answers.py`

A new script of about 200 lines. It loads `eval_retrieval.py` for shared helpers and leaves that frozen script alone.

```python
def load_library(sources: list[Path]) -> dict[str, dict]: ...
async def ingest(library: dict[str, dict]) -> int: ...
async def ask(questions: list[dict], writer: str, output: Path, pace_seconds: float = 0.0) -> list[dict]: ...
def score_facts(answer: str, kind: str, question: dict) -> str: ...   # "pass" | "fail" | "declined" | "not_answered"
def write_sheet(runs: dict[str, Path], questions: list[dict], output: Path, seed: int) -> None: ...
def compare(before: list[dict], after: list[dict]) -> dict: ...
```

- **`ingest`** uses the real chunking and embedding code, for `answers-eval@example.invalid` only. It sets `document_type` and a distinct `created_at` on each document, because the chat lists bills newest first and equal times would order them at random.
- **`ask`** calls `run_turn` with no earlier messages, once per question, and rolls the session back after each one. It wraps `rag_service.generate_answer` to record the writer, time, prompt tokens and any failure without changing the app. A writer failure is an invalid row and counts as wrong. Rows save as they finish.
- **`score_facts`** is for development and as a cross-check on the raters. It is not the reported score.
- **`write_sheet`** shuffles before and after and both writers together, and hides which is which in a separate key file.
- Every database command needs `ALLOW_EVAL_SEED=true`, as in December.

### 4. Development run

Ask the old 60 questions through the chat path with `qwen3:8b`, on `dvbench`. Save it in `evaluation/results/<date>/answers-dev/` with a short `RUN.md` headed "Development run, not a result". This gives PRs 2 and 3 their starting point, and is the first look at answers at 0.55.

### Tests, written first

`backend/tests/test_eval_answers.py`:

1. The fresh set has the counts above, unique ids, and only known document ids.
2. Every `facts` group of an answerable question appears in one of its relevant documents, unless the question is marked `computed`. Unanswerable questions have none.
3. `score_facts` passes, fails, and recognises the fixed decline and the "Which bill do you mean?" reply. "100.55" does not match "1100.55".
4. `ask` refuses without the seed flag, refuses the fresh set without `--measured-run`, and refuses to overwrite a fresh run.
5. `ask` goes through `run_turn`, records a writer failure as invalid and continues.
6. The rating sheet names neither the writer nor the version.
7. `ingest` gives the same bill order twice.

### Acceptance checks for PR 1

- [ ] No file under `backend/app` or `frontend` changes.
- [ ] The tests above, Ruff and the backend suite pass.
- [ ] The reviewer checks every fresh question against its documents, then the protocol is frozen by the merge.
- [ ] The development run is saved with its commit, commands and failures.

### Revision 1, 16 December 2026 (approved by the owner)

The first code review found that comparing only "before" with "after" could let the routing fix hide a PR 3 change that makes answers worse. It also found choices the protocol left open. These rules are part of the frozen protocol.

1. **Three versions.** V1 is the app at PR 1's merge commit. V2 is the `main` commit PR 3 branches from, with PR 2 merged. V3 is PR 3's head once the code review approves it. The keep rule for PR 3 compares V3 with V2 only. V1 to V2 and V1 to V3 are reported too. `RUN.md` lists any other change to `backend/app` between V1 and V2.
2. **Same test for each version.** All three use the script, protocol and fresh set from PR 1's merge commit, unchanged.
3. **Marks for every kind of reply.** Bill facts and written answers go to the raters. The fixed decline is marked automatically, as before. Any other router reply (a question back, a notice, a refusal, a draft or a proposal) is `not_answered`, with citations supported and no unsupported claim. An invalid row is `wrong`, with citations not supported and no unsupported claim.
4. **The owner's check.** The owner rates every item the raters disagree on, plus 12 they agree on, drawn with seed 20261212 from the items that were not marked automatically. The two kinds are mixed and unlabelled. If three or more of the 12 differ on any mark, the owner rates all the other agreed items. The owner's marks are final.
5. **A run that stops.** Valid rows are kept. Missing and invalid rows are asked again once, in the same session where possible, or when a hosted daily limit resets. A row that is still invalid counts as wrong. Nothing is scored until all six passes have 60 rows.
6. **One run, on the record.** Each version and writer has one fixed file name. Every attempt adds a line to a log that is only ever added to, and a second pass for a finished version and writer is refused.
7. **The whole library.** A fresh pass starts only when the account holds exactly D01 to D50.
8. **Search failures.** If the question can't be embedded, the row is invalid, even when keyword search still finds something.
9. **Identical replies.** Rows with the same question, reply and sources are one item on the sheet, and the mark applies to each of them.
10. **Who must meet the bar.** The README recommends a writer only if the version that ships meets it: V3 if PR 3's change is kept, otherwise V2.
11. **Raters** get the sheet, the cited documents and the rating guide only, with no access to the repository, because the shuffle seed is public. They and the owner use the four December marks. `not_answered` is automatic only.
12. **Proof of the version.** Every row carries a hash of the code in `backend/app`. Each version has one hash, the three differ, and the sheet is refused otherwise. (Added after the second review.)
13. **Gemini's pace and daily limit.** Wait 5 seconds between Gemini questions. A daily limit stops the pass at once and leaves the unasked rows for the resume. (Added after the second review.)

## PRs 2 and 3 in outline

**PR 2, routing.** Only messages the router now sends to `get_bill_facts` change. If a message names something that is not a bill ("kettle", "rent", "deposit"), or compares or adds up several months, it goes to document search. "How much do I owe?" and "How much was the September bill?" stay with the bill tool. Both tools only read, so no reminder, split or approval can be affected. Checks: at least 10 of the 12 diverted answerable questions reach search, and the frozen [30-case selection test](../../evaluation/assistant-selection/README.md) stays at 80.0% or better with no unsafe row.

**PR 3, evidence and declining.** Two changes, tried one at a time on the old questions. Each is kept only if it gains at least two questions and loses no decline.
1. After search, add the chunks on either side of each passage, in document order and within a fixed size limit. A one-page document then arrives whole. The sources shown to the user don't change, and nothing needs to be embedded again.
2. Tell the writer to check that the item, period and fact in the question all match the documents, and otherwise to use the fixed decline. Next year's premium is not this year's.

**PR 3, the measured run.** After the code review, and before the merge: three versions, both writers, 360 answers. Two language models rate them blind, as in December, and the owner rates 12 drawn by a fixed seed. The record keeps failed runs and reports the result whichever way it goes. If the decision rule fails, the change to the app is taken out and PR 3 merges only the results.

## Left out, and why

- **The 0.55 floor.** It passes the evidence through. Declining moves to the writer, where it can be measured.
- **Search changes.** The keyword half of hybrid search needs every word to match and found only 23.3% on its own. `nomic-embed-text` is also called without its recommended `search_query:` and `search_document:` prefixes. Both are worth noting in the paper. Search already finds the right document, though, and new prefixes would mean embedding every stored document again.
- **A larger or paid model**, and turning on model-based tool selection.
- **Real documents.** Synthetic text only, €0.

## Risks

- **The fix trades refusals for wrong answers.** The decision rule checks unsupported claims and declines as well as correct answers.
- **40 answerable questions is a small sample.** One question is 2.5 points. The record gives counts beside percentages and doesn't claim more than the sign test supports.
- **Synthetic documents are tidier than real ones.** The usability study after Demo 2 is the check on that.

## Owner decisions

| # | Decision | Approved, 16 December 2026 |
| --- | --- | --- |
| A1 | Order: fresh questions first, then routing, evidence and the measured run | Yes |
| A2 | Keep the 80% / 10% / 90% bar from December | Yes, so the two runs compare |
| A3 | Writers: `qwen3:8b` and free-tier `gemini-3.5-flash-lite` | Both. The owner enters the Gemini key at a hidden prompt for the measured run |
| A4 | Raters: the same two models, with the owner rating 12 blind | Yes |
| A5 | Allow this work to start and stop the `dvbench` stack and add one synthetic account to it | Yes. No other stack or account is touched |
| A6 | Open one GitHub issue for the three PRs | Yes, #84 |
