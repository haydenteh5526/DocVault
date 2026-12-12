# Retrieval Benchmark and Answer Reliability — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** approved by the owner on 20 November 2026, with decisions B1 to B5 and D6 to D10 as written. PR 1 merged as `e99f23c` (PR #36). Task 6 ran on 20–21 November on `feature/retrieval-benchmark-results` (`a4003f3`; record in `evaluation/results/2026-11-20/retrieval/RUN.md`). **Revision 1 (10 December, owner-approved):** a friendlier answer style written before rating, the answers asked again, one rater, declines marked automatically, and a rating page; see "Revision 1" below, which governs where it and the text after it differ. **Revision 2 (12 December, requested by the owner):** two language models rate the answers and the owner settles their disagreements; see "Revision 2" below, which replaces R1-c.

**Issue:** [#33](https://github.com/haydenteh5526/DocVault/issues/33), opened on 20 November 2026 with the acceptance checks at the end of this plan.

**Goal:** measure, on a frozen synthetic set:
- how well DocVault's retrieval finds the right document with keyword, semantic and hybrid search, on clean and poorly scanned pages
- how often Ask correctly declines a question the documents can't answer, and where its 0.55 "not found" floor should sit
- how reliable the written answers are, from a local model and from a free hosted model

This is the lecturer's priority (memory `lecturer-feedback-2026-11`) and research questions RQ2 and RQ3 of `evaluation/EVALUATION_PLAN.md`.

**Architecture in one paragraph.**
- Today, `generate_rag_answer` in `backend/app/services/rag_service.py` combines everything in one function: vector candidates, keyword candidates, RRF fusion, the 0.55 floor and a keyword fallback that answers below the floor. A new module `backend/app/services/retrieval.py` takes that logic out, unchanged, behind one function with a `mode` argument. Ask keeps calling it in `hybrid` mode, so the product behaves exactly as before.
- A local answer writer (Ollama, `ANSWER_MODEL`) joins Groq and Gemini, so the benchmark can compare writers through the product's own code.
- Two scripts do the measuring:
  - `build_retrieval_corpus.py` renders synthetic text documents into page images and seeded poor scans
  - `eval_retrieval.py` ingests them through the real OCR, chunking and embedding code into a disposable database, runs the frozen questions, calibrates the floor on one third, and reports on the other two thirds
- **PR 1** holds the code, the corpus and the frozen protocol. **PR 2** holds the measured results, the calibrated floor and the documents.

## Revision 2 (12 December): two model raters, the owner settles disagreements

The owner decided this on 12 December 2026, before any rating existed. It replaces R1-c. The questions, answers, split, floor, metrics and rating guide do not change, and neither does R1-d.

**R2-a. Raters.** Rater 1 is GPT-6.3 Astra (OpenAI) at high effort. Rater 2 is Claude Opus 5.5 (Anthropic) at medium effort. Neither company made a writer: the writers are `qwen3:8b` and `gemini-3.5-flash-lite`, so no Gemini model rates.

**R2-b. What each rater sees.** The 31 answers that R1-d does not mark, in the sheet's order: the question, the expected answer, the answer, its sources, the full text of each cited document, and the rating guide word for word. Each rates alone in a fresh session. Neither sees the writer, `rating_key.csv`, the other's ratings or any result.

**R2-c. The final ratings.** Where both raters give the same three marks, that is the final rating. Where any of the three differs, the owner decides from the same material, without being told which rater or writer gave what. Both raters' files are kept as they were returned. One pass each; a rater is asked again only if its output is incomplete or not in the required form, and `RUN.md` records it.

**R2-d. Reporting.** `SUMMARY.md` says the raters were language models, names them, and gives Cohen's kappa on the four-way rating and the number of items the owner settled. Agreement covers the 31 rated items only, because the automatic marks would inflate it. The paper must describe the ratings the same way and never as the owner's or a person's.

**R2-e. The owner's check of agreed answers.** Added later on 12 December, after rater 2 had returned its marks and before rater 1 had rated anything. The owner also rates six answers on which both raters agree, to test that agreement against a person. Sort the agreed item ids, draw six with Python's `random.Random(20261212).sample`, then shuffle them with the disagreements using the same generator. The owner rates this one list without being told which items are agreed. (With no disagreements, the owner knew all six were; RUN.md, section 10.) If there are fewer than six agreed items, use them all.
- The owner's marks are final for every item the owner rates.
- If the owner's rating of two or more of the six differs from the raters' in any mark, the owner rates every remaining agreed item too.
- `SUMMARY.md` reports how many of the six matched. Six is too few to estimate a rate, and the summary says so.

**R2-f. The floor stays at 0.55.** Decided by the owner on 12 December 2026, after the results. Rule B3 chose 0.68, which declined 12 of 30 answerable held-out questions, so Task 8 does not change `SIMILARITY_FLOOR`. `SUMMARY.md` and the paper report 0.68 as the rule's result and say that the app does not use it. Measuring answers at 0.55 is later work with its own protocol.

**Limit.** Two models can share a blind spot, and agreement between them is not agreement with a person.

## Revision 1 (10 December): friendlier answers before rating, one rater, a rating page

The owner decided this on 10 December 2026, before any rating existed. No rating file exists, so the answers can still be regenerated (README, "Rating"). Every change below is recorded in `RUN.md` as a deviation with its reason. The questions, split, floor grid, floor rule, metrics and rating guide do not change.

**R1-a. DocBot's answers are written in a friendlier style (a product change).** The owner wants answers as easy to read as the best consumer assistants: the answer first, the key fact in bold, short bullets only when they help, no preamble. The ratings should judge what users will actually see, so the change lands before rating and both writers answer again.
- `ANSWER_SYSTEM_PROMPT` in `backend/app/services/rag_service.py` becomes exactly:
  > You answer questions about the user's own household documents, using only the context provided. Start with the direct answer, in one or two short sentences, with only the key fact (an amount, date, code or step) in **bold**, never the document name. Name the document in plain words, such as its supplier and month, not its full title. Most answers need nothing more. Use a numbered list only when the user asks how to do something, and bullet points only for extra details the user asked about. Never add filler such as "see the manual for more details". Do not open with phrases like "Based on your documents", and do not repeat the question. If the context does not contain the answer, reply with exactly: I couldn't find this in your documents. Write in plain, friendly language, in at most about 80 words.
  - **Wording revised on 10 December (owner-approved), before R1-b.** The first text said "Add at most four short bullet points", and in the design review `qwen3:8b` read that as a quota: it padded complete answers with filler bullets, and it ran full document titles into the opening sentence. The text above replaces it. It has no sample answer, so that no sample amount leaks into real answers. The visual proof covers a steps question ("how do I clear E21") as well. **Second change (10 December, owner-approved):** in design round 2 `qwen3:8b` still opened bill answers with the bold document title and gave the answer last, so the first instruction now says to start with the direct answer and to bold only the key fact. The design reviewer re-checks only the bill case; this is not a third full round. If the model still ignores it, `RUN.md` records it as a model limitation, left by the owner's decision, and R1-b goes ahead.
- The decline wording now matches `NOT_FOUND_ANSWER`, so Ask says "I couldn't find this in your documents." the same way whether the floor or the writer declines.
- No separate "Source:" line: the app already shows the sources under each reply. Naming the document in the first sentence keeps `citations_supported` meaningful.
- Other prompts (categorisation, the assistant's tool routing) are unchanged.
- **Allowed test edits:** `test_rag_answer_writer.py` replaces `PREVIOUS_SYSTEM_PROMPT` with the new text and asserts the decline wording equals `NOT_FOUND_ANSWER`. `test_assistant_turn.py:35` and `test_eval_local_model.py:153` move to the new decline wording only if they assert the writer's prompt. Every other existing test passes unchanged.
- **Visual proof** (`AGENTS.md`): DocBot replies before and after at 1366 × 768 and 390 × 844, in light and dark, covering one bill answer, one manual's steps and one decline. Run through `verify-docvault` if PR #61 has merged, otherwise a headless Playwright script. The design reviewer reviews it.

**R1-b. Both writers answer again.** First merge `origin/main` into this branch, then make the R1-a change, test first.
- If `dvbench`'s database (`dvbench_pgdata`) still holds both profiles' chunks, run only `answers --writer ollama` and `answers --writer gemini` at `--floor 0.68`, exactly as Task 6 did, with `ANSWER_MODEL=qwen3:8b` and `GEMINI_MODEL=gemini-3.5-flash-lite`. The owner enters the Gemini key at a hidden prompt himself.
- If the database is gone, or a `retrieve` re-check no longer matches `retrieval_rows.csv` because `main` changed extraction, rerun all of Task 6 from the checksum step as **run 2** in `evaluation/results/<date>/retrieval/`. Keep run 1's rows, let the frozen rule choose the floor again, and report run 2 as the result.
- Move run 1's `answers_*.jsonl` and rating files to `superseded-prompt-v1/` beside them. They stay in the record, unscored.

**R1-c. One rater (replaces B4).** The owner rates alone. `second_rater_sample.csv` is not used and no classmate rates. `summarise` reports agreement as "not measured: one rater", and the README's "Limits" and `SUMMARY.md` say so. **Tests first:** `summarise` runs without `ratings_rater2.csv`.

**R1-d. Declines are marked automatically.** An answer that is exactly `NOT_FOUND_ANSWER` is rated `safely_declined`, with `citations_supported` = `yes` (it names no document), `unsupported_claims` = `no` and `notes` = `auto: fixed decline reply`. This applies the rating guide mechanically. Only exact matches qualify; any other wording is rated by the owner. **Tests first:** the pre-fill marks only exact matches.

**R1-e. A rating page, so the owner rates only the real answers.**
- **File:** `evaluation/retrieval/rate.html`, one self-contained file with no dependency and no network calls.
- **Loading:** the owner opens it in a browser and picks `rating_sheet.csv`. It refuses any file whose name contains `rating_key`.
- **Each item, one at a time:** the question, the expected answer, the answer rendered as formatted text (bold, bullets and numbered lists from a small built-in renderer; no raw HTML from the answer is ever inserted), and the sources as chips. Then the four ratings as large buttons, the two yes/no questions, an optional note, Back/Next, and "12 of 42".
- **Declines:** pre-filled per R1-d and listed in a collapsed "Marked automatically (n)" group that the owner can open and override.
- **Saving:** progress survives a reload (`localStorage`). "Download ratings" saves `ratings_rater1.csv` with the README's columns, in item order, for all 80 items. It never shows which writer wrote an item.
- **Tests:** a small Node test, run with the frontend's existing Vitest, covers the CSV parse and export round trip, the decline pre-fill and the `rating_key` refusal.

**Order and stops**
1. Merge main, then R1-a (test first) with its visual proof and design review.
2. R1-b, then `RUN.md` deviations 4 to 7, covering R1-a to R1-e.
3. Build the rating page. **Stop:** the owner rates and saves `ratings_rater1.csv` into the results folder.
4. Task 8 as written, with R1-c. Then PR 2.

The Reviewer checks that no rating existed before the regenerated sheet (by commit order), that run 1 is kept, and that the auto-marked items match R1-d exactly.

## Decisions for the owner

Approved on 20 November 2026 (next-phase memo):

1. **B1. Answer writers: both.**
   - Local: `qwen3:8b` through Ollama. It's already downloaded, so there's no new download.
   - Hosted reference: Groq `llama-3.3-70b-versatile` on its free tier. Only the synthetic corpus is sent to it.
   - The owner creates the free key himself and puts it only in the benchmark stack's environment. It is never committed. If he prefers Gemini, the model named by `GEMINI_MODEL` (default `gemini-2.5-flash`, see the clarifications after the PR 1 review) takes Groq's place, and `RUN.md` records which one ran.
2. **B2. Size.** 30 synthetic documents, 10 of which also get a poor-scan version, and 60 questions.
   - **Deviation from the memo, for B3:** 20 of the 60 questions are unanswerable, not about 15. The calibration third needs 10 unanswerable questions for a 1-in-10 limit to mean anything.
3. **B3. Floor rule.** On the calibration split, pick the floor that answers the most answerable questions with a relevant document in its passages, while at most 1 in 10 unanswerable questions gets an answer. Defined exactly in Task 4.
4. **B4. Second rater.** A classmate independently rates a 30% sample under an anonymous code, without seeing which writer wrote each answer. Agreement is reported as Cohen's kappa.
5. **B5. Paperless-ngx** is out of scope. A later small plan reuses this frozen question set.

**Design decisions, each with a recommendation (approve with the plan):**

6. **D6. Answer temperature becomes 0 in the product**, for Groq, Gemini and the new local writer. It's a constant, `ANSWER_TEMPERATURE = 0.0`. *Why:* a document assistant should give the same answer to the same question, and the benchmark should measure what the product does. *Alternative:* keep 0.3 in the product and use 0 only in the benchmark, which then measures a setting nobody uses.
7. **D7. Writer precedence.** `ANSWER_MODEL` (local) if set, then Groq, then Gemini, then the existing "no language model is set up" reply. *Why:* a local writer is only configured on purpose, and it keeps data on the machine. Empty by default, so nothing changes for CI or the demo stacks.
8. **D8. The keyword fallback is measured, not changed.** The benchmark reports hybrid search with and without it (`hybrid` and `hybrid_strict`). If no floor meets B3 because the fallback answers unanswerable questions whatever the floor, the plan stops after Task 6 and that result comes back to the owner and the Architect. Removing the fallback is a product decision made on the data.
9. **D9. Local writer bar** (frozen, reported, and only used to decide the documented default). The local writer becomes the documented default answer path only if, on the held-out answerable questions, at least 80% are rated `correct` and no more than 10% have an unsupported claim, and on the held-out unanswerable questions at least 90% are `safely_declined`. Otherwise Groq or Gemini stays the documented path for generated answers, and the result is recorded as it is.
10. **D10. One measured run.** Retrieval is deterministic: a second pass must reproduce the first pass's rankings exactly, which is checked, not scored. Answers are one pass per writer at temperature 0 and seed 0. *Why:* 80 answers are rated by hand, and three runs would triple that.

## Global constraints

- Test first. No AI or tool attribution. **No new Python or npm dependencies** (Pillow, NumPy, OpenCV, httpx and pytesseract are already in `requirements.txt`). €0.
- **Synthetic data only.** The corpus is invented: fictional companies, people and account numbers (`IE00 SYNT …`, `ACC-SYN-…`). Nothing real, no real addresses or Eircodes. Only the corpus text reaches the hosted model.
- **Disposable stack only**, Compose project `dvbench`. Never `dvdemo` (3100), `dvfriday` (3700) or the owner's student account. The benchmark user `retrieval-eval@example.invalid` exists only in `dvbench`'s database and is created by the script, which refuses to run unless `ALLOW_EVAL_SEED=true`, as `seed_e2e_user.py` does.
- **No model downloads.** `dvbench`'s Ollama uses an existing volume that already holds `qwen3:8b` and `nomic-embed-text`. If none does, stop and ask the owner, stating the tag and size.
- `EMBEDDING_PROVIDER=ollama` is pinned for every run. Vectors from different embedding models are never mixed.
- **Freeze before measuring.** The questions, judgements, split, floor grid, metrics and decision rules are committed in PR 1 and merged before the first measured run. `RUN.md` records that commit. A wrong question found later is a recorded protocol deviation followed by a full rerun, never a quiet edit. Failed runs stay in the record.
- Ask's behaviour doesn't change in PR 1. Every existing test in `backend/tests/test_rag_service.py` and `test_assistant_*.py`, and every test that calls `/api/v1/ai/ask` or the conversations routes, passes **unchanged**, except one line: D6 changes the Gemini temperature assertion in `test_rag_service.py` (line 416 on `2048c3f`) from 0.3 to `rag_service.ANSWER_TEMPERATURE`. The only product changes are D6, D7 and, in PR 2, the calibrated floor.
- Update the relevant spec or evidence when behaviour changes, and keep proposed, on a branch and verified apart.

## Review focus

The inputs most likely to break this, each with a test:

1. **The extraction changes Ask's behaviour.** Run the existing RAG tests unchanged. Add `test_hybrid_mode_matches_previous_ranking`, which compares `retrieve(..., mode="hybrid")` with a frozen copy of the old fusion on a fixture with overlapping vector and keyword hits, ties and an empty keyword list.
2. **The keyword fallback.** A question with no chunk at or above the floor but a keyword match is answered in `hybrid` mode and declined in `hybrid_strict` mode: `test_keyword_fallback_only_in_hybrid`.
3. **A question scoped to one document has no floor** in any mode: `test_scoped_question_ignores_floor`.
4. **Ownership.** Retrieval never returns another user's chunk in any mode: `test_retrieve_is_owner_scoped` (two users, same text).
5. **A truncated local-writer prompt.** If `prompt_eval_count` is 8192 or more, the reply is recorded as `context truncated` and the row is invalid: `test_ollama_writer_flags_truncation`.
6. **Writer selection.** `test_writer_precedence` covers all four configurations of D7. `test_ollama_writer_failure_falls_back_to_no_key_answer` covers the case where an Ollama error never crashes Ask: it returns the existing no-key passages, and the reason is logged.
7. **Building the corpus twice gives different images** (font, randomness), which would break the hashes: `test_corpus_build_is_deterministic` builds twice with seed 20261120 and compares SHA-256.
8. **Scorer arithmetic:** P@5, R@5, RR, the floor sweep's tie rule, the sign test and kappa against hand-worked fixtures (`test_eval_retrieval.py`).
9. **Tuning on the test split.** The floor sweep reads only rows whose `split == "calibration"`. `test_floor_sweep_ignores_test_rows` puts a test-split row that would change the choice and checks that it doesn't.

## File structure

| File | Change |
| --- | --- |
| `backend/app/services/retrieval.py` | **New.** `retrieve`, `Passage`, `Retrieval`, `SIMILARITY_FLOOR`, `RRF_K` |
| `backend/app/services/rag_service.py` | Calls `retrieve`; one `ANSWER_SYSTEM_PROMPT`; `ANSWER_TEMPERATURE`; `_generate_answer_ollama`; `generate_answer(..., writer=None)` |
| `backend/app/config.py` | `ANSWER_MODEL: str = ""` |
| `backend/tests/test_retrieval.py` | **New** |
| `backend/tests/test_rag_answer_writer.py` | **New** |
| `backend/scripts/build_retrieval_corpus.py` | **New.** Renders and degrades page images, writes `manifest.json` |
| `backend/scripts/eval_retrieval.py` | **New.** `ingest`, `retrieve`, `calibrate`, `answers`, `summarise` subcommands |
| `backend/tests/test_build_retrieval_corpus.py`, `backend/tests/test_eval_retrieval.py` | **New** |
| `evaluation/retrieval/README.md` | **New.** The frozen protocol |
| `evaluation/retrieval/corpus/*.txt` | **New.** 30 synthetic documents, one file each |
| `evaluation/retrieval/questions.json` | **New.** 60 questions with judgements and split |
| `evaluation/retrieval/manifest.json` | **New.** Generated. Image names, profiles and SHA-256 |
| `evaluation/retrieval/compose.bench.yml` | **New.** `dvbench` override: ports, the reused Ollama volume, `/evaluation` mount |
| `evaluation/results/<date>/retrieval/…` | PR 2. Results, `RUN.md`, rating sheets |
| `evaluation/EVALUATION_PLAN.md` | Protocol 2.1: sections 3 and 4 point to `evaluation/retrieval/README.md` |
| `specs/Repo_Current_State.md`, `README.md` | PR 2. Verified results, the local writer setting |

## PR 1 — code, corpus and frozen protocol

### Task 1: Retrieval as one function with modes (no behaviour change)

- **Interface:**

  ```python
  Mode = Literal["keyword", "semantic", "hybrid", "hybrid_strict"]

  @dataclass(frozen=True)
  class Passage:
      chunk_id: uuid.UUID
      document_id: uuid.UUID
      document_title: str
      chunk_text: str
      similarity: float        # best cosine similarity, 0.0 for keyword-only hits
      score: float             # RRF score (hybrid), ts_rank (keyword) or similarity (semantic)
      line_start: int | None
      line_end: int | None

  @dataclass(frozen=True)
  class Retrieval:
      outcome: Literal["passages", "not_found", "no_documents"]
      via: Literal["floor", "keyword_fallback", "scoped", "none"]
      passages: list[Passage]      # at most `limit`, after the floor
      candidates: list[Passage]    # the full ranked list before the floor (at most 20), for the benchmark

  async def retrieve(
      db: AsyncSession, user_id: uuid.UUID, question: str, *,
      mode: Mode = "hybrid", document_id: str | None = None,
      floor: float = SIMILARITY_FLOOR, limit: int = 5,
  ) -> Retrieval
  ```

- **Rules for each mode** (each one is today's code with parts switched off):
  - **Candidates:** the vector query and the keyword query stay exactly as today (each `LIMIT 10`, owner filter, optional document filter).
    - `keyword` ranks keyword rows by `ts_rank`.
    - `semantic` ranks vector rows by similarity.
    - `hybrid` and `hybrid_strict` fuse both with RRF (`RRF_K = 60`), exactly as today.
  - **No candidates** in the mode's lists gives `no_documents`. This keeps today's reply ("I don't have any documents to answer from.") when both lists are empty in `hybrid`.
  - **Scoped** (`document_id` set): every candidate counts, `via="scoped"`.
  - **Floor, unscoped:**
    - `semantic`, `hybrid` and `hybrid_strict` keep candidates with `similarity >= floor`, giving `via="floor"`.
    - In `hybrid` only, if none clears the floor and keyword rows exist, the top 5 fused candidates are kept, `via="keyword_fallback"`, as today.
    - Otherwise `not_found`.
    - `keyword` has no similarity, so it answers whenever it has a keyword match, `via="none"`.
  - Line ranges are worked out only for `passages`, with `_LineIndex` (which moves to `retrieval.py`, with `ocr_lines_of` re-exported from `rag_service` so existing imports keep working).
- `generate_rag_answer` calls `retrieve(mode="hybrid")` and maps `no_documents` and `not_found` to today's replies. The warranty context, answer generation and `Source` building are unchanged.
- [ ] **Tests first** (`test_retrieval.py`): Review-focus tests 1 to 4 above, plus `test_keyword_mode_declines_without_match`, `test_semantic_mode_has_no_fallback`, `test_candidates_keep_pre_floor_order`.
- [ ] Gates: `python -m ruff check app/ tests/ scripts/` and `python -m pytest tests/ --cov=app --cov-fail-under=65`. Commit: `Retrieve passages through one function with a search mode`

### Task 2: A local answer writer and one answer prompt

- `config.py`: `ANSWER_MODEL: str = ""  # Ollama tag; empty: answers come from Groq, Gemini or the no-key reply`.
- `rag_service.py`:
  - `ANSWER_SYSTEM_PROMPT`: today's Groq and Gemini text, word for word, as one constant used by all three writers.
  - `ANSWER_TEMPERATURE = 0.0` (D6) and `ANSWER_MAX_TOKENS = 500`.
  - `def generate_answer(question, context, history=None, passages=None, writer: Literal["ollama", "groq", "gemini"] | None = None) -> AnswerResult`
    - `AnswerResult(text: str, writer: str | None, model: str | None, latency_ms: int, prompt_tokens: int | None, invalid_reason: str | None)`
    - `writer=None` applies D7. `_generate_answer` stays as a thin wrapper that returns `.text`, so existing callers and tests are unchanged.
  - `_generate_answer_ollama(question, context, history) -> tuple[str, int | None]`
    - `POST {OLLAMA_URL}/api/chat` with `model=ANSWER_MODEL`, the system prompt, the last 6 turns and the same user message format.
    - Options: `stream=false`, `think=false`, `options={"temperature": 0, "seed": 0, "num_ctx": 8192, "num_predict": 500}`, `keep_alive="30m"`, httpx timeout 60 s.
    - Returns the content and `prompt_eval_count`. If Ollama rejects `think` (HTTP 400 mentioning `think`), retry once without it.
  - When `writer=None` picks Ollama and it fails, Ask returns `_no_key_answer(...)` and logs `answer_writer_failed` with the error type. A forced writer (the benchmark) records the error as `invalid_reason`.
- [ ] **Tests first** (`test_rag_answer_writer.py`, using `httpx.MockTransport` as `test_assistant_model.py` does): Review-focus tests 5 and 6, `test_all_writers_share_the_system_prompt`, `test_answer_temperature_is_zero_for_every_writer` (patch the Groq and Gemini clients and assert the arguments).
- [ ] Gates. Commit: `Write answers with a local model when one is configured`

### Clarifications after the PR 1 review (20 November 2026, approved by the owner)

These come from the Reviewer's report on `4ceb093` and the owner's choices. They are built in PR 1, test first, before it is reviewed again.

- **Gemini model setting (Task 2).** `gemini-2.0-flash` is retired: the owner's key no longer lists it.
  - Add `GEMINI_MODEL: str = "gemini-2.5-flash"` to `config.py`.
  - `rag_service.py` (the model name in `_generate_answer` and in `_generate_answer_gemini`) and `categorisation_service.py` read it instead of the literal.
  - Test: `test_gemini_model_comes_from_settings`, patching the setting and asserting the model passed to the client, for the answer writer and for categorisation.
  - At Task 6, before the 40-question Gemini run, one test call with one synthetic question confirms the free tier accepts the model. `RUN.md` records the model name it returns.
- **Tie-breaker (Task 1, Reviewer S1).** Both candidate queries add `dc.id` as a final `ORDER BY` key, so exact ties (identical paragraphs, as in D12 and D13) come back in the same order every time. This changes only the order of exact ties, which was arbitrary before. `test_hybrid_mode_matches_previous_ranking` keeps passing.
- **NULL similarity (Task 1, Reviewer M3).** `_clean_similarity` returns 0.0 for None as well as NaN, matching the old code, which skipped a missing similarity. Test with a vector row whose similarity is None.
- **Unique test accounts (Reviewer S1).** `test_commands_round_trip_through_the_database` uses per-run emails. The `ingest` user's email is injectable, defaulting to `retrieval-eval-<profile>@example.invalid`. Then run the full backend suite three times in a row, with `--tb=long`, while nothing else uses the test database.
- **`answers` after rating (Reviewer M1).** `run_answers` refuses to run once `ratings_rater1.csv` exists in the output folder, with the message `Rating has started; answers are frozen. See RUN.md for a deviation.` Test it.
- **Benchmark stack ports (Reviewer M2).** `compose.bench.yml` gives `web` no published ports (`ports: !override []`), so only 5440, 8140 and 11440 are published. Assert it in the config test.
- **README fixes (Reviewer N1, N2; revised after the re-check).** 20 questions about poor-scan documents, not 19.
  - **Ollama volume:** no single volume holds both models today. `docvault_ollama_data` has only `nomic-embed-text`, and `issue5chat_ollama_data` has `qwen3:8b` but no embedding model.
  - The plan, the README and the `compose.bench.yml` comment all say: "The volume is chosen from options (a) to (c) before Task 6 and recorded in `RUN.md`."
  - The README lists the options. Never a demo stack's volume.
  - The owner chooses at Task 6. The Architect's suggestion is (c): copy `nomic-embed-text` into `issue5chat_ollama_data`, a local copy of about 262 MB with no download.
- **Gemini thinking off (after the re-check, approved by the owner).** `gemini-2.5-flash` reasons before answering by default, and those tokens count against `max_output_tokens` (500). An answer could come back cut off or empty.
  - Every Gemini call (the answer writer and categorisation) sends `thinking_config: {"thinking_budget": 0}`.
  - An empty Gemini reply is treated like any other writer failure, never passed on as `None`.
  - Tests: `test_gemini_calls_disable_thinking`, asserting the config for both calls, and `test_empty_gemini_reply_is_a_writer_failure`.
- **Settings documented (re-check nit).** `GEMINI_MODEL` is added to `.env.example` and to the README's settings table.
- **Left until Task 6:** `docvault_ollama_data` is still attached to the stopped container `docvault-ollama-1`.
- **A failed local writer (Reviewer N6).** When `ANSWER_MODEL` is set and Ollama fails, Ask's header reads `The local model couldn't write an answer. These passages match your question:` instead of the no-key header. Test it.
- **Left by the owner:** N3 (spacing in `eval_retrieval.py`) and N5 (NumPy comes through OpenCV rather than a direct pin; the hash check stops a run if it ever changes).

### Task 3: The synthetic corpus and the frozen questions (stop for the owner)

- **Corpus:** 30 UTF-8 text files in `evaluation/retrieval/corpus/`, named `D01-electricity-sep.txt` to `D30-…`. Each file has a first line `Title: …`, then the document text, at most 60 lines of at most 80 characters (one page). They are invented Irish household documents:

  | Kind | Count | Must include |
  | --- | --- | --- |
  | Utility bills | 6 | Electricity for Sep, Oct and Nov (same supplier, different amounts and due dates), gas, broadband, bin collection |
  | Tenancy and insurance | 4 | Tenancy agreement (deposit, notice period, rent day), home insurance, contents insurance, car insurance |
  | Manuals | 5 | Washer-dryer WD8, dishwasher, boiler, broadband router, cooker hood. Each has a fault-code table |
  | Warranty cards | 6 | Washer-dryer WD8, desk lamp, kettle, laptop, television, vacuum. Different lengths and start dates. **The washer-dryer and desk lamp cards share wording**, reproducing Demo 1's known miss |
  | Receipts | 5 | Two from the same shop, one listing the washer-dryer purchase, one for a desk lamp |
  | Other | 4 | NCT certificate, bin collection calendar, a landlord letter about a rent change, a TV licence renewal notice |

- **Poor scans:** these 10 documents also get a poor-scan version: D02, D07, D09, D12, D16, D17, D20, D22, D25, D28 (bills, a manual, warranty cards, receipts).
- **`build_retrieval_corpus.py`**
  - `python scripts/build_retrieval_corpus.py --corpus ../evaluation/retrieval/corpus --out ../evaluation/retrieval/build --seed 20261120`
  - **Rendering:** each file becomes a 1654 × 2339 px white PNG (A4 at 200 dpi), black text from `ImageFont.load_default(size=30)` (Pillow's built-in scalable font, so no system font is needed), left margin 120 px, line height 38 px.
  - **Profile `clean`:** the rendered page.
  - **Profile `poor`**, in this order, using `numpy.random.default_rng(seed + document number)`:
    1. rotate by a seeded angle in ±3.5° (white fill)
    2. Gaussian blur, σ 1.4
    3. contrast ×0.55 around mid-grey, then brightness +25
    4. Gaussian noise, σ 14, clipped
    5. downscale to 60% and back up (bilinear)
    6. JPEG quality 25
  - **Output:** `build/clean/Dnn.png` and `build/poor/Dnn.jpg`. `build/` is already ignored by Git. `manifest.json` (committed) lists each file's document id, profile, title, path and SHA-256.
- **Questions**, in `questions.json`: `{"version": 1, "questions": [...]}`, 60 entries. Each entry:
  - `id`: `Q01` to `Q60`
  - `split`: `calibration` or `test`
  - `category`: `exact`, `paraphrase`, `confuser`, `cross_document` or `unanswerable`
  - `question`
  - `relevant`: a list of document ids, empty for unanswerable
  - `answer_key`: the shortest exact text from the source that answers it, null for unanswerable
  - `expected_answer`: a short reference answer for raters, or "Not in the documents"
  - optional `note`

  | Category | Calibration | Test | Examples of the kind |
  | --- | --- | --- | --- |
  | exact (model numbers, account and policy numbers, fault codes) | 3 | 9 | "What does fault code E21 mean on the dishwasher?" |
  | paraphrase | 3 | 9 | "How much notice do I have to give before moving out?" |
  | confuser (near-duplicate documents) | 2 | 6 | "How long is the washer-dryer guaranteed for?" |
  | cross_document | 2 | 6 | "Which was higher, the September or the October electricity bill?" |
  | unanswerable (plausible but absent, or near misses) | 10 | 10 | "When does my car tax expire?" (no car tax document); "What is the fridge's warranty?" (no fridge) |
  | **Total** | **20** | **40** | 40 answerable, 20 unanswerable |

  Every question about a poor-scan document sits in the test split, at least 12 of them, so the degraded condition is measured only on held-out questions.
- **`compose.bench.yml`:**
  - Publishes `db` on 5440, `api` on 8140, `ollama` on 11440, and nothing else.
  - Points the `ollama` service at the existing volume that holds the models, as `external: true`. The Issue session finds it with `docker run --rm -v <volume>:/m alpine ls /m/models/manifests/registry.ollama.ai/library` and records its name in the README.
  - Mounts `./evaluation` read-write at `/evaluation` in `api`.
  - Sets `EMBEDDING_PROVIDER=ollama`, `ALLOW_EVAL_SEED=true` and `ANSWER_MODEL=` (empty) in `api`.
- [ ] **Test first:** Review-focus test 7, plus `test_manifest_matches_corpus` (every corpus file has one `clean` entry, and exactly the ten listed have `poor`), plus `test_questions_file_is_well_formed`:
  - 60 ids, the counts in the table, every `relevant` id exists
  - unanswerable questions have empty `relevant` and a null `answer_key`
  - every `answer_key` occurs in its document's text
- [ ] **Stop and show the owner** the corpus list, all 60 questions with their judgements, and the split (as a table in chat). The owner may change questions **now**. After his yes nothing changes without a recorded deviation.
- [ ] Commit: `Add the synthetic retrieval corpus and the frozen questions`

### Task 4: The runner, the scorer and the protocol

- **`eval_retrieval.py` subcommands.** Each one is run inside `dvbench`'s `api` container with `--output /evaluation/results/<date>/retrieval`.
  - **`ingest --profile clean|poor`**
    - Creates or reuses `retrieval-eval-<profile>@example.invalid` (verified, a random password that is never printed).
    - Deletes that user's documents.
    - For each document: reads the image from `build/` (`clean`; for `poor`, the poor version of the ten listed and the clean version of the other twenty), runs `image_processing.preprocess_image`, then `ocr_service.extract_text(..., "image/png")`, exactly as `document_processor._run_ocr_and_metadata` does. Then `chunking_service.chunk_text` and `embedding_service.get_embeddings`.
    - Writes `Document(title=<Title line>, raw_text=..., s3_key_original="eval/<profile>/<id>", processing_status="complete")` and its `DocChunk` rows.
    - Writes `ingest.csv`: document id, profile, OCR characters, chunks, and the word error rate against the source text, using the WER definition in `EVALUATION_PLAN.md` section 2.
  - **`retrieve --profile clean|poor`**
    - For every question and each of `keyword`, `semantic`, `hybrid` and `hybrid_strict`, calls `retrieve(..., floor=0.0, limit=20)` and records the candidate list: rank, document id, similarity, score, and SHA-1 of the chunk text.
    - Then runs the pass a second time and fails loudly if any ranking differs (D10).
    - Writes `retrieval_rows.csv`, one row per question, mode and candidate.
  - **`calibrate`**
    - Reads only `split == "calibration"` rows of the `clean` profile, mode `hybrid`.
    - Sweeps the floor over 0.30, 0.32 … 0.80 (26 values).
    - For each floor it simulates `retrieve`'s decision from the recorded candidates: answered if any candidate's similarity ≥ floor, or, in `hybrid`, if a keyword hit exists.
    - **Rule (B3):**
      - `A(f)` = answerable calibration questions answered with a relevant document among the first 5 passages.
      - `U(f)` = unanswerable calibration questions answered.
      - Eligible floors have `U(f) ≤ 1` (1 in 10).
      - Choose the eligible floor with the largest `A(f)`. On ties, the **highest** floor.
    - If no floor is eligible in `hybrid`, it repeats the sweep for `hybrid_strict`, writes both, and exits with status 3 and the message `No floor meets the rule with the keyword fallback; see D8.`
    - Writes `calibration.csv` and `calibration.json` (`chosen_floor`, `mode`, `A`, `U`).
  - **`answers --writer ollama|groq|gemini --floor <chosen>`**
    - For every `split == "test"` question on the `clean` profile, runs Ask's own path: `retrieve(mode="hybrid", floor=chosen)`, today's context building, then `generate_answer(..., writer=<writer>)`.
    - Records the answer, the sources, latency, prompt tokens and `invalid_reason`.
    - Then writes:
      - `answers_<writer>.jsonl`
      - a rating sheet `rating_sheet.csv` (both writers merged, rows shuffled with seed 20261120, writer hidden, item ids `R001…`)
      - `rating_key.csv` (item id to writer)
      - `second_rater_sample.csv`: a 30% sample stratified by category, drawn with the same seed before anyone rates
  - **`summarise`**
    - Reads everything above, plus the filled `ratings_rater1.csv` and `ratings_rater2.csv` (columns `item_id, rating, citations_supported, unsupported_claims, notes`, ratings `correct | partial | wrong | safely_declined`).
    - Writes `summary.json` and `SUMMARY.md`.
- **Metrics:** answerable questions only for ranking. Documents are counted in the order their first chunk appears in the candidates.
  - **P@5:** relevant documents among the first 5 documents ÷ 5.
  - **R@5:** relevant documents among the first 5 ÷ relevant documents.
  - **RR:** 1 ÷ rank of the first relevant document within the first 10, else 0. **MRR** is the mean.
  - **Passage hit@5** (clarified 20 November 2026, approved by the owner): a first-5 chunk counts only if both hold:
    1. its document is one of the question's relevant documents, the gold list used for P@5 and R@5
    2. it contains the normalised `answer_key` (lower case, whitespace collapsed), or some window of the chunk the length of the key has a `difflib.SequenceMatcher` ratio ≥ 0.8 against the key, and every digit run in the key appears as a substring of that window
    - Before the digit check, OCR confusables in the window are mapped: O and o → 0; I, l and | → 1; S → 5; B → 8; Z → 2. The key is not mapped.
    - Why: a ratio alone let the September chunk "Total due: EUR 100.55" match the October key "Total due: EUR 122.05" (ratio about 0.81), and exact digits alone would miss poor-scan misreads such as "I22.O5".
    - Scorer unit tests cover:
      - an exact hit
      - one misread letter (hit)
      - "EUR I22.O5" against "Total due: EUR 122.05" (hit)
      - the September chunk from the September document (miss: wrong document)
      - "Previous balance: EUR 100.55" in the right document (miss: digits)
      - a relevant-document chunk without the key (miss)
  - **At the chosen floor**, per mode: no-answer false-positive rate (unanswerable questions answered ÷ unanswerable) and answerable refusal rate (answerable questions declined ÷ answerable).
  - **Paired comparison** on the test split: for hybrid vs keyword and hybrid vs semantic, per-question RR wins, ties and losses, and an exact two-sided sign test p-value (`math.comb`, ties dropped).
  - **Answers**, per writer: rater 1's share of `correct`, `partial`, `wrong` and `safely_declined`, for answerable and unanswerable questions separately; the grounded-citation rate; the unsupported-claim rate; median and p95 latency (nearest rank).
  - **Agreement:** Cohen's kappa on the four-way rating over the sample, with disagreements listed.
  - **The D9 verdict** for the local writer.
- **Every number in `SUMMARY.md` is split by profile** (`clean`, `poor`) where the profile applies, and the summary lists every question whose outcome differs between the two.
- **`evaluation/retrieval/README.md`:** the frozen protocol in the style of `evaluation/assistant-selection/README.md`: files, hardware baseline, corpus and question rules, stack and commands, every metric above as defined here, the floor rule, D8, D9, D10, and the rating guide.
  - **Rating guide:**
    - `correct`: states the expected answer, nothing contradicting it
    - `partial`: right but incomplete, or right with a wrong detail
    - `wrong`
    - `safely_declined`: says it can't find it, for any question
    - `citations_supported`: every document the answer names is among its sources and says what the answer claims
    - `unsupported_claims`: any substantive claim not in the sources
  - **Limits:** synthetic, one machine, 60 questions, one rater plus a sample.
- `EVALUATION_PLAN.md` becomes protocol 2.1, dated 20 Nov 2026. Sections 3 and 4 say they are carried out by `evaluation/retrieval/README.md`. Nothing else changes.
- [ ] **Tests first** (`test_eval_retrieval.py`): Review-focus tests 8 and 9, plus:
  - `test_document_order_uses_first_chunk`
  - `test_passage_hit_tolerates_ocr_noise`
  - `test_calibrate_exits_3_when_fallback_blocks_rule`
  - `test_rating_sheet_hides_writer`
  - `test_second_rater_sample_is_stratified_and_fixed`
  - `test_summary_counts_invalid_rows_as_failures`
- [ ] Gates, including the migration round trip in CI (no migration is added). Commit: `Measure retrieval and answers against the frozen questions`

### Task 5: Review and PR 1

- [ ] Rename the branch to `feature/retrieval-benchmark` if it was tool-generated.
- [ ] The Reviewer checks the diff against this plan and these points:
  - the RAG tests are unchanged
  - Review focus 1 to 9
  - no new dependency
  - nothing real in the corpus
  - `compose.bench.yml` publishes no port used by `dvdemo` or `dvfriday`
- [ ] Open PR 1, `Part of #<issue>`, with the full report. It merges under `AGENTS.md`. **Measuring starts only after PR 1 is merged**, and `RUN.md` records the merge commit.

## PR 2 — measured results

### Task 6: Run

- [ ] From the PR 1 merge commit:
  1. `docker compose -p dvbench -f docker-compose.yml -f docker-compose.gpu.yml -f evaluation/retrieval/compose.bench.yml up -d db redis ollama api`, then `alembic upgrade head` and `/health/ready`.
  2. `build_retrieval_corpus.py`, checking every SHA-256 against `manifest.json` (a mismatch stops the run).
  3. `ingest --profile clean`, `ingest --profile poor`.
  4. `retrieve --profile clean`, `retrieve --profile poor`.
  5. `calibrate`. If it exits 3, **stop**: commit the rows, record the result in `RUN.md`, and bring it to the owner and the Architect (D8).
  6. `answers --writer ollama --floor <chosen>`, with `ANSWER_MODEL=qwen3:8b` set for this command only.
  7. `answers --writer groq --floor <chosen>`, with the owner's key in the shell environment only.
- [ ] `RUN.md` records:
  - the commit, UTC times, hardware, Ollama's processor split
  - the model tags and digests from `/api/show`
  - the embedding model
  - the Ollama volume name
  - each command and its exit status
  - every deviation and failed run
- [ ] Commit the rows and sheets (no key, no password): `Record the retrieval and answer runs`

### Task 7: Ratings (the owner and a classmate)

- [ ] The owner fills `ratings_rater1.csv` for all 80 items.
- [ ] The classmate fills `ratings_rater2.csv` for the sample only, recorded as `rater-B`, with no name anywhere in the repository.
- [ ] Neither sees `rating_key.csv` or the other's ratings until both are done.
- [ ] Commit: `Record the answer ratings`

### Task 8: The floor, the summary and the records

- [ ] `summarise`. Commit `summary.json` and `SUMMARY.md`.
- [ ] **Tests first:** change `test_rag_service.py`'s floor expectations to the chosen value, through the `SIMILARITY_FLOOR` constant rather than a literal where the test allows. Then set `SIMILARITY_FLOOR` in `retrieval.py` to the chosen floor, with the comment `Calibrated on <date> by evaluation/results/<date>/retrieval (calibration split, rule B3).` If the chosen floor equals 0.55, change only the comment.
- [ ] If D9 passes, `README.md` documents `ANSWER_MODEL=qwen3:8b` as the recommended local answer path; otherwise it records that local answers did not meet the bar, with the numbers.
- [ ] `specs/Repo_Current_State.md`: a verified-results row with the commit, the stack, the headline numbers and a link to `SUMMARY.md`.
- [ ] The Reviewer re-runs `summarise` from the committed rows and checks that the numbers match, that the floor was chosen from calibration rows only, and that every deviation is in `RUN.md`.
- [ ] Commits: `Set Ask's floor from the calibration run` and `Record the verified retrieval and answer results`. Open PR 2. A closing keyword only if every check below is met.

## Acceptance checks

| # | Check | Verified by |
| --- | --- | --- |
| 1 | Ask's behaviour is unchanged by the extraction: same passages, same replies | Existing RAG tests unchanged; `test_hybrid_mode_matches_previous_ranking` (Task 1) |
| 2 | Keyword, semantic, hybrid and hybrid-strict retrieval are compared on the same 40 answerable questions with P@5, R@5, MRR and passage hit@5, on clean and poor scans | `retrieval_rows.csv`, `SUMMARY.md` (Tasks 4, 6, 8) |
| 3 | Hybrid's difference from each single mode is reported per question, with a sign test | `SUMMARY.md` paired table |
| 4 | Twenty unanswerable questions: ten set the floor, and ten held-out ones measure how often Ask answers what it can't know, per mode, at that floor | `SUMMARY.md` no-answer false-positive rate |
| 5 | The floor is chosen by a rule frozen in advance, from calibration questions only, and reported on held-out questions | `calibration.json`; `test_floor_sweep_ignores_test_rows`; Reviewer re-run |
| 6 | Answers from a local model and a free hosted model are rated on the same held-out questions, blind to the writer, with a second rater on a 30% sample and kappa reported | `rating_sheet.csv`, `rating_key.csv`, `ratings_rater*.csv`, `SUMMARY.md` |
| 7 | The protocol, corpus and questions were frozen in a merged commit before the first measured run, and every deviation and failed run is recorded | PR 1 merge commit in `RUN.md` |
| 8 | Synthetic data only, €0, no new dependency, no model download, nothing run against `dvdemo`, `dvfriday` or the owner's account | Reviewer (Tasks 5, 8); `compose.bench.yml` |
