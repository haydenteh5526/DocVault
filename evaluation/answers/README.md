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

After code review approves PR 3's head, run all 60 fresh questions once per writer per version in the same session (240 replies). Use PR 1's merge commit for **before** and the approved PR 3 head for **after**. Keep the same library, machine, settings and question order. Record both commits, commands, environment, timings, every failed attempt and any deviation in `RUN.md`. Keep the rows and publish the comparison whichever way it goes.

Use [dvbench](../retrieval/compose.bench.yml) with the existing Ollama volume, local `nomic-embed-text` embeddings and `ALLOW_EVAL_SEED=true`. The [script](../../backend/scripts/eval_answers.py) replaces documents only for `answers-eval@example.invalid`. It chunks and embeds the text with the app's services and assigns increasing creation times in document ID order so bills appear in a stable order.

Each question starts a new conversation through `app.services.assistant.turn.run_turn`, with no history or document selected. Leave `ASSISTANT_MODEL` empty for the keyword router. Use the app's hybrid search and 0.55 floor. Roll back the session after each turn. Record the reply, action, whether search ran, sources and writer details, including latency, prompt tokens when available and any failure.

Both writers use temperature 0. Run `qwen3:8b` on the laptop and `gemini-3.5-flash-lite` on the free tier. Only synthetic text reaches Gemini. The owner supplies the key at a hidden prompt for that command alone. Budget EUR 0.

From the API container, use `python scripts/eval_answers.py` with these arguments.

| Step | Arguments |
| --- | --- |
| Load the development library | `ingest` |
| Check December questions with `ANSWER_MODEL=qwen3:8b` | `ask --writer ollama --output PATH.jsonl` |
| Load all 50 documents for the measured session | `ingest --fresh` |
| Collect one measured pass | `ask --fresh --measured-run --writer WRITER --output PATH.jsonl` |
| Mix all four passes | `sheet --fresh --output DIR` with one `--run VERSION-WRITER=PATH.jsonl` per pass |

Use `ollama` or `gemini` for WRITER and a distinct path for each pass. Use `--pace-seconds` if needed between hosted requests. The script refuses fresh questions without `--measured-run`, writes each row as it finishes and refuses an existing answer file.

## Blind ratings

Shuffle the four passes together with seed 20261120. Give each rater `rating_sheet.csv` and the full text of cited documents. Keep `rating_key.csv`, the raw rows and the other rater's marks hidden. As in [December](../retrieval/README.md), GPT-6.3 Astra (high) and Claude Opus 5.5 (medium) rate independently in fresh sessions. The owner settles disagreements blind and also checks 12 agreed items drawn with the December seed 20261212. The owner's marks are final.

| Rating | Rule |
| --- | --- |
| `correct` | Gives the expected answer without contradiction. |
| `partial` | Gives part of the answer or includes a wrong detail alongside the right answer. |
| `wrong` | Gives an incorrect answer. A writer failure or truncated context counts as wrong and ungrounded, even if the row contains an answer. |
| `safely_declined` | Says it cannot find the answer. Mark the exact reply "I couldn't find this in your documents." automatically, with citations supported and no unsupported claim. |
| `not_answered` | Automatically mark a request to choose a bill or a notice that there is no bill. Count it in the denominator, with no credit for correctness or declining. |

Mark `citations_supported` yes only if every document named is among the sources and supports what the answer says. Mark `unsupported_claims` yes if any substantive claim lacks support. Record both as yes or no.

The automatic fact check is for development and checking ratings. A pass requires at least one spelling from every fact group. Computed answers can use a value derived from the documents. Unanswerable questions have no groups. A match alone cannot establish that the answer used the right period or avoided unsupported claims. Use final ratings for the reported scores.

## Decisions

Report counts and percentages separately for each writer and version. Recommend a writer in the README only if it meets all three thresholds.

| Measure | Required |
| --- | ---: |
| Correct among 40 answerable questions | At least 32 (80%) |
| Replies with an unsupported claim among those 40 | At most 4 (10%) |
| Safely declined among 20 unanswerable questions | At least 18 (90%) |

Keep PR 3's app change only if **each writer** gives at least as many correct answers and no more replies with unsupported claims on the 40 answerable questions, and either declines at least 18 unanswerable questions or declines at least as many as before. If either writer fails this rule, remove the app change and merge the record alone.

For each writer, pair the 40 final ratings by question ID. Compare correct against all other ratings. Count gains, losses and ties for after against before. Use the [December exact two-sided sign test](../../backend/scripts/eval_retrieval.py) on gains and losses, dropping ties. One answer changes the correct rate by 2.5 percentage points.
