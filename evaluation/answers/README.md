# Answer reliability through chat

PR 1 for [issue #84](https://github.com/haydenteh5526/DocVault/issues/84) freezes this protocol and the fresh set when it merges. The [approved plan](../../specs/plans/2026-12-16-answer-reliability.md) separates development from the measured comparison.

## Which questions count

Use all 60 [December questions](../retrieval/questions.json) and only the 30 [December documents](../retrieval/corpus/) for development. We have already seen these answers. PRs 2 and 3 can use them to tune routing, evidence and refusals. [dev-library.json](dev-library.json) assigns document types and [dev-facts.json](dev-facts.json) adds accepted spellings for the 40 answerable questions. The original files stay unchanged.

A separate author prepares the fresh set. The Architect and the builders of PRs 2 and 3 leave `fresh/` unopened. The reviewer checks every question against the documents before PR 1 merges. The measured library combines D01 to D30 with D31 to D50 in one account. Five new documents are 8,000 to 20,000 characters long. Load the text directly. Clean and poor scans gave the same passage hits in December.

| Fresh questions | Count |
| --- | ---: |
| Exact | 10 |
| Paraphrase | 10 |
| Confuser | 6 |
| Cross-document | 8 |
| Long document | 6 |
| Topic absent | 10 |
| Near miss, with the fact missing or for another period | 10 |

At least 12 answerable questions use everyday money or date phrases about something other than a bill. No question repeats a December question. An unanswerable question must have no useful pointer in the library.

## One measured session

Use the script, protocol and fresh set from PR 1's merge commit for all three versions. Only the app changes. After review approves V3, ask the same 60 questions in the same order with both writers on each version. That gives six passes and 360 replies on one machine.

| Version | App commit |
| --- | --- |
| V1 | PR 1's merge commit |
| V2 | The commit on `main` that PR 3 branches from, after PR 2 merges |
| V3 | PR 3's head approved by code review |

Record the three commits in `RUN.md` and list any other changes to `backend/app` between V1 and V2. Include commands, environment, timings, every failed attempt and any deviation. Retain the rows and publish the comparison whichever way it goes.

Each row records the supplied commit and a SHA-256 hash of the Python code in the loaded `backend/app` tree. The script sorts relative paths, normalises line endings and skips `__pycache__`. The hash must stay the same throughout a pass, across resumes and between writers on the same version. The sheet requires three distinct commits and three distinct app hashes.

Use [dvbench](../retrieval/compose.bench.yml) with the existing Ollama volume, local `nomic-embed-text` embeddings and `ALLOW_EVAL_SEED=true`. The [script](../../backend/scripts/eval_answers.py) replaces documents only for `answers-eval@example.invalid`. It chunks and embeds the text with the app's services and assigns increasing creation times in document ID order so bills appear in a stable order. Before each fresh pass or resume, check that the account contains exactly D01 to D50, once each.

Each question starts a new conversation through `app.services.assistant.turn.run_turn`, with no history or document selected. Leave `ASSISTANT_MODEL` empty for the keyword router. Use hybrid search and the app's 0.55 floor. Roll back the session after each turn. Record the reply, action, whether search ran, sources and writer details, including latency, prompt tokens when available and any failure.

Both writers use temperature 0. Use `ollama` with `ANSWER_MODEL=qwen3:8b` on the laptop and `gemini` with `GEMINI_MODEL=gemini-3.5-flash-lite` on the free tier. Only synthetic text reaches Gemini. The owner supplies the key at a hidden prompt for that command alone. Budget EUR 0.

From the API container, use `python scripts/eval_answers.py` with these arguments. Supply the app's full 40-character lowercase commit for SHA and `v1`, `v2` or `v3` for VERSION.

| Step | Arguments |
| --- | --- |
| Load the development library | `ingest` |
| Check December questions | `ask --writer ollama --version VERSION --app-commit SHA --output PATH.jsonl` |
| Load the measured library | `ingest --fresh` |
| Collect a local pass | `ask --fresh --measured-run --version VERSION --app-commit SHA --writer ollama` |
| Collect a Gemini pass | `ask --fresh --measured-run --version VERSION --app-commit SHA --writer gemini --pace-seconds 5` |
| Continue an incomplete pass | Repeat the same arguments with `--resume` |
| Prepare the blind sheet | `sheet` |
| Prepare the owner's check | `owner` |
| Apply final marks and print the comparison | `finalise` |

The [16 December development rows](../results/2026-12-16/answers-dev/RUN.md) predate Revision 1. They lack the new `version`, `app_commit`, `app_hash` and `attempt` fields. Their original command and rows stay as recorded.

## Attempts and interruptions

The script requires `--measured-run` for fresh questions. Keep one shared [results](../results/) folder, `answers-measured/`, across all checkouts. Each version and writer has one file, `VERSION-WRITER.jsonl`. Each attempt appends a start and end record to `attempts.jsonl`. A hard stop can leave a start without an end. Keep the log, including refused attempts.

Use `--pace-seconds 5` for every Gemini pass and resume. The script refuses a shorter wait between questions. A daily quota error stops the pass immediately. After the quota resets, resume with the blocked question and any outstanding questions still eligible. The daily limit leaves completed rows intact and costs no retry. A per-minute limit does not stop the pass.

Save each row as it finishes. If the run stops or has invalid rows, resume in the same session if possible, or when the hosted daily quota resets. Keep valid rows. Ask only the missing and invalid questions, once more each. A failed question embedding invalidates the row even if keyword search finds a match. Writer failures and truncated contexts also invalidate rows. A retry that fails or is interrupted counts as wrong. The script refuses a second pass for a finished version and writer.

Wait until all six files have 60 unique rows each and all retries are settled before scoring. The two writers must use the same commit within a version. The script checks the six passes and refuses to replace an existing sheet or key.

## Blind ratings

Group rows with the same question, reply and cited sources into one item. Similarity scores do not distinguish citations. Shuffle with seed 20261120. The private `rating_key.csv` links each item to every row it represents. A shared mark applies to each of those rows, with any automatic marks taking precedence on their own rows.

Give each rater only `rating_sheet.csv`, the full text of the cited documents and the rating guide below. Neither rater has repository access because the shuffle seed is public. Keep the key, raw rows and other rater's marks hidden. As in [December](../retrieval/README.md), GPT-6.3 Astra (high) and Claude Opus 5.5 (medium) rate independently in fresh sessions.

### Rating guide

| Reply | Rating | Citations supported | Unsupported claims |
| --- | --- | --- | --- |
| Invalid row, regardless of reply | `wrong` | no | no |
| Exact fixed decline, "I couldn't find this in your documents." | `safely_declined` | yes | no |
| Any other router reply, including a question, notice, refusal, draft, split preview or proposal | `not_answered` | yes | no |
| Bill facts or a written answer, except the fixed decline | Rater decides | Rater decides | Rater decides |

Rate items marked `rate=yes`. The raters and the owner may use only four ratings. Use `correct` for the expected answer without contradiction, `partial` for an incomplete answer or a right answer with a wrong detail, `wrong` for an incorrect answer and `safely_declined` when the reply says it cannot find the answer. Only the script can assign `not_answered`. These rows stay in the denominator and earn no credit for correctness or declining.

Mark `citations_supported` yes only if every document named is among the sources and supports what the answer says. Mark `unsupported_claims` yes if any substantive claim lacks support. Return `ratings_rater1.csv` and `ratings_rater2.csv` with columns `item_id,rating,citations_supported,unsupported_claims,notes`. Use yes or no for both flags.

### Owner's check

Mix all disagreements on any of the three marks with 12 agreed items sampled from sorted item IDs using seed 20261212. Exclude automatic marks. Give the owner the shuffled `owner_sheet.csv` and cited documents without identifying which items the raters agreed on. The owner returns `ratings_owner.csv` in the same format.

If the owner differs on any mark for at least three of the 12 sampled items, `finalise` stops and writes `owner_remaining.csv`. The owner rates all remaining agreed items. Append those marks to `ratings_owner.csv` and run `finalise` again. The owner's marks are final wherever supplied. Use the agreed marks elsewhere. The script writes one row per reply in `ratings_final.csv`.

The automatic fact check is for development and checking ratings. A pass requires at least one spelling from every fact group. Computed answers can use a value derived from the documents. Unanswerable questions have no groups. A match alone cannot establish that the answer used the right period or avoided unsupported claims.

## Decisions

Report counts and percentages for each writer and version. For each writer, compare V1 to V2, V2 to V3 and V1 to V3 on the 40 answerable questions. Pair final ratings by question ID. Count gains, losses and ties in correctness, treating every rating except `correct` as a miss. Use the [December exact two-sided sign test](../../backend/scripts/eval_retrieval.py) on gains and losses, dropping ties. One answer changes the correct rate by 2.5 percentage points.

**Keep PR 3's app change only if both writers pass the V3 against V2 comparison.** Each must give at least as many correct answers and no more replies with unsupported claims on the 40 answerable questions. Each must also decline at least 18 of the 20 unanswerable questions or at least as many as it declined on V2. If either writer fails, remove the app change and merge the record alone.

The README may recommend a writer only if it meets all three thresholds on the version that ships. Use V3 if the change is kept and V2 otherwise.

| Measure | Required |
| --- | ---: |
| Correct among 40 answerable questions | At least 32 (80%) |
| Replies with an unsupported claim among those 40 | At most 4 (10%) |
| Safely declined among 20 unanswerable questions | At least 18 (90%) |
