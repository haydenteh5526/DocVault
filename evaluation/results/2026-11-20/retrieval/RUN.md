# Retrieval and answer benchmark: run record (issue #33, Task 6)

This is the record of the measured runs of the protocol in [`evaluation/retrieval/README.md`](../../../retrieval/README.md). It holds the environment, every command with its UTC times and exit status, and every deviation and failed run. It records **runs**, not interpretations. The ratings (Task 7) and the summary (Task 8) followed on 12 December 2026; see sections 8 to 14 and [SUMMARY.md](SUMMARY.md).

## Frozen protocol

- **Frozen protocol merged at:** `e99f23c` (PR 36, "Retrieval benchmark, PR 1"). The questions, split, floor grid, metrics, decision rules and rating guide in that commit were not changed. Calibration chose the floor from the calibration split only.
- **Run from:** branch `feature/retrieval-benchmark-results`, cut from `e99f23c`. The files of PR 1 are unchanged except for the deviations below, which are committed on this branch (the results commit says which commits).

## Environment

| Item | Value |
| --- | --- |
| Hardware | Intel i7-14700HX, 32 GB RAM, NVIDIA GeForce RTX 5060 Laptop GPU (8151 MiB, driver 621.24), one machine |
| Host | Windows 11 (10.0.26300), Docker 29.9.3, Compose project `dvbench` |
| Stack | `docker compose -p dvbench -f docker-compose.yml -f docker-compose.gpu.yml -f evaluation/retrieval/compose.bench.yml up -d --build db redis ollama api`. Published ports: 5440 (db), 8140 (api), 11440 (ollama), all on 127.0.0.1. `/health/ready` reported `embeddings:ollama` |
| API image | built from `backend/Dockerfile` at `e99f23c`: Python 3.12.16, Pillow 13.0.0, NumPy 2.5.4, google-genai 1.14.0 |
| Ollama | 0.34.0 (`ollama/ollama:latest`) |
| OCR | Tesseract, with the product's `image_processing.preprocess_image` |
| Embedding model | `nomic-embed-text:latest`, digest `0a109f422b47e3a30ba2b10eca18548e944e8a23073ee3f3e947efcf3c45e59f` (137M, F16), `EMBEDDING_PROVIDER=ollama` pinned. No chunk has a zero or null vector (94 clean, 93 poor) |
| Local writer | `qwen3:8b`, digest `500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41` (8.2B, Q4_K_M, family qwen3), set with `ANSWER_MODEL=qwen3:8b` for the `answers` command only |
| Hosted writer | Gemini through the owner's free-tier key (see Deviations). Model `gemini-3.5-flash-lite`; the API returned `model_version` `gemini-3.5-flash-lite` in the test call. The key was entered at a hidden prompt, held only in that terminal's process environment, and appears in no file |
| Ollama processor split | `/api/ps` after retrieval: `nomic-embed-text` size 323150151, size_vram 323150151 (100% GPU). After the local answers: `qwen3:8b` size 6186378198, size_vram 6186378198 (100% GPU) |
| Hosted keys in the stack | `GROQ_API_KEY`, `GEMINI_API_KEY` and `MISTRAL_API_KEY` empty in the container; Gemini's key was passed by `-e` to the one command only |
| Ollama volume | `issue5chat_ollama_data` (`BENCH_OLLAMA_VOLUME`). Option (c) of the README, chosen by the owner. Before the run it held `qwen3:8b`, `llama3.1:8b` and `qwen3.5:4b` but no embedding model. I copied `nomic-embed-text` from `docvault_ollama_data` into it with a throwaway Alpine container: the manifest (`library/nomic-embed-text/latest`) and its four blobs (31df23ea…, 970aa74c…, c71d239d…, ce4a164f…, about 262 MB), each blob's SHA-256 checked against its file name after the copy. A local copy, no download. `issue5chat`'s own Ollama container was stopped and its Ollama was not touched otherwise |

Nothing was run against `dvdemo` (3100), `dvfriday` (3700) or the owner's account. The benchmark users `retrieval-eval-clean@example.invalid` and `retrieval-eval-poor@example.invalid` exist only in `dvbench`'s database.

## Commands and results

`$out` is `/evaluation/results/2026-11-20/retrieval`. All commands ran inside the `api` container (`docker compose -p dvbench exec -T api …`) unless stated.

| Step | Command | Start (UTC) | End (UTC) | Exit |
| --- | --- | --- | --- | --- |
| Migrate | `alembic upgrade head` | 2026-11-20 about 21:00 | | 0 |
| Checksums | `python scripts/build_retrieval_corpus.py --out /evaluation/retrieval/build --check` | 2026-11-20T21:04:25Z | 21:04:28Z | 0 (all 40 files match the manifest) |
| Ingest, clean | `python scripts/eval_retrieval.py ingest --profile clean --output $out` | 21:04:28Z | 21:06:01Z | 0 (30 documents, 94 chunks) |
| Ingest, poor | `… ingest --profile poor --output $out` | 21:06:01Z | 21:06:29Z | 0 (30 documents, 93 chunks) |
| Retrieve, clean | `… retrieve --profile clean --output $out` | 21:06:30Z | 21:06:34Z | 0 (1812 rows; the second pass matched the first) |
| Retrieve, poor | `… retrieve --profile poor --output $out` | 21:06:35Z | 21:06:38Z | 0 (1812 rows; the second pass matched the first) |
| Calibrate | `… calibrate --output $out` | 21:06:38Z | 21:06:39Z | 0 |
| Answers, local | `docker compose -p dvbench exec -T -e ANSWER_MODEL=qwen3:8b api python scripts/eval_retrieval.py answers --writer ollama --floor 0.68 --output $out` | 2026-11-20T21:07:15Z | 21:08:46Z | 0 (40 rows, 0 invalid) |
| Test call, hosted | the one-question call in the Deviations section, `gemini-3.5-flash-lite` | 2026-11-21T13:57:15Z | 13:57:17Z | 0 |
| Answers, hosted | `docker compose -p dvbench exec -T -e GEMINI_API_KEY -e GEMINI_MODEL=gemini-3.5-flash-lite api python scripts/eval_retrieval.py answers --writer gemini --floor 0.68 --pace-seconds 5 --output $out` | 2026-11-21T13:57:17Z | 13:59:13Z | 0 (40 rows, 21 writer calls, 0 invalid, no 429) |
| **Revision 1** (deviations 4 to 7), from `207333e` | | | | |
| Migrate | `alembic upgrade head` (018 to 020: household preferences, auth token version; neither touches documents or chunks) | 2026-12-10 about 16:03Z | | 0 |
| Retrieve re-check, clean and poor | `… retrieve --profile clean --output /tmp/recheck`, then `--profile poor` | 2026-12-10T16:04:06Z | 16:05:03Z | 0 (3624 rows, identical to `retrieval_rows.csv` once sorted; both second passes matched) |
| Answers, local, run 2 | `docker compose -p dvbench exec -T -e ANSWER_MODEL=qwen3:8b api python scripts/eval_retrieval.py answers --writer ollama --floor 0.68 --output $out` | 2026-12-10T16:38:43Z | 16:39:09Z | 0 (40 rows, 21 writer calls, 0 invalid) |
| Answers, hosted, run 2 | `docker compose -p dvbench exec -T -e GEMINI_API_KEY -e GEMINI_MODEL=gemini-3.5-flash-lite api python scripts/eval_retrieval.py answers --writer gemini --floor 0.68 --pace-seconds 5 --output $out` | 2026-12-10T16:40:28Z | 16:44:54Z | 0 (40 rows, 21 writer calls, 0 invalid; some calls retried after HTTP 503, see deviation 5) |

Word error rate against the source text (`ingest.csv`): clean pages median 0.0%, maximum 8.1%; the poor profile (20 clean and 10 poor-scan pages) median 2.2%, maximum 46.2%.

**Calibration** (`calibration.json`): mode `hybrid`, chosen floor **0.68**, `A = 9`, `U = 0` (calibration split, clean profile, rule B3). No floor was needed from `hybrid_strict`, so there was no D8 stop. For reference only (not used to choose anything): at 0.54 and below all 10 unanswerable calibration questions were answered, at 0.56 nine, at 0.66 one, and from 0.68 none. The full sweep is in `calibration.csv`.

**Local answers:** 21 of the 40 held-out questions reached the writer at floor 0.68, and 19 were declined at the floor with Ask's "couldn't find" reply. Median writer latency 959 ms, maximum 56562 ms (the first call, which loaded the model); maximum prompt 647 tokens, far below the 8192 truncation threshold.

**Hosted answers:** the same 21 questions reached the writer and the same 19 were declined at the floor. Median writer latency 588 ms, maximum 1242 ms.

**Rating files** (`rating_sheet.csv`, `rating_key.csv`, `second_rater_sample.csv`): 80 items (R001 to R080), writers hidden, 24 items in the second-rater sample stratified by category (exact 5, paraphrase 5, confuser 4, cross_document 4, unanswerable 6). They were regenerated three times by `answers`: after the local run (40 items), after the first hosted attempt (80 items) and after the final hosted run (80 items). **Every regeneration happened before any rating existed** (the first rating was on 12 December 2026), and with the same seed, 20261120. The sheet is final only now.

## Deviations and failed runs

None of these changes the questions, the split, the floor grid, the floor rule, the metrics or the rating guide. Revisions 1 and 2 changed who rates and which answers are marked automatically (sections 6 to 9).

### 1. First attempt, wrong paths (failed run, 2026-11-20T21:03:00Z)
I ran the steps from a Git Bash script, and Git Bash rewrote the container paths I passed (`/evaluation/...` became `C:/Program Files/Git/evaluation/...`). The checksum step wrote its images into a stray `backend/C:/…` directory, and `ingest --profile clean` then failed with `FileNotFoundError` after 2 seconds (exit 1). No data reached the database. I deleted the stray directory (40 generated images, gitignored), set `MSYS_NO_PATHCONV=1` and ran everything again from the checksum step. All rows above come from the second run. Not a defect in the scripts.

### 2. Hosted writer: rate limits on `gemini-2.5-flash`, then a switch to `gemini-3.5-flash-lite`
- **Attempt 1, `gemini-2.5-flash`, 2026-11-20T21:40:59Z to 21:42:00Z.** A one-question test call passed (finish reason STOP, no thinking tokens). The 40-question run exited 0 but 12 of its 21 writer calls failed with HTTP 429 `RESOURCE_EXHAUSTED` ("Generate content requests per minute limit exceeded on Free Tier", limit 5 per minute). They were recorded as invalid rows (`error: ClientError`), 9 were valid. The file is kept as `failed-runs/gemini-attempt1-rate-limited-answers.jsonl`. It is not scored and its 9 valid rows are not reused.
- **Pacing, a code change.** `answers --pace-seconds N` waits N seconds between writer calls, outside the timed section, so recorded latency is unchanged. It defaults to 0.
- **Attempt 2, `gemini-2.5-flash`, started 2026-11-21T03:16:09Z.** With `--pace-seconds 15` it hit the **daily** limit (`GenerateRequestsPerDayPerProjectPerModel-FreeTier`, limit 20 per day per project and model). Seventeen retries failed and the owner stopped it with Ctrl+C. The runner kept going after each failed call (a forced writer records an invalid row and moves on) and wrote its results only at the end, so attempt 2 left no rows. I cannot tell how many of its calls succeeded.
- **Further code changes, committed with the results:**
  - **Incremental saving:** each row is saved as soon as it is done.
  - **Daily-limit abort:** a failed forced call whose error mentions `PerDay` stops the run at once with the finished rows kept.
  - **`--resume`:** keeps valid and declined rows from an earlier run and asks again only the missing and invalid ones. It was **not used** for the final run.
  - **`AnswerResult.error_detail`:** an optional field holding the error message of a failed forced writer. It is never written to the results.
- **The switch.** Gemini 2.5 Flash is deprecated and its free tier (20 requests a day) cannot cover 21 calls plus a test call. The owner's project has 15 requests a minute and 500 a day on `gemini-3.5-flash-lite`, so the owner chose to run all calls fresh on that model in one pass instead of combining two days of `gemini-2.5-flash`. This makes the hosted writer a **smaller (Lite) model** than the plan assumed, which affects what the local-versus-hosted comparison means; the write-up must say so.
- **A parameter that the new model rejects.** The first sanity call on `gemini-3.5-flash-lite` failed with `400 INVALID_ARGUMENT`. A three-variant check on one synthetic question (run 2026-11-21 between 13:50Z and 13:57Z) showed the model accepts `temperature=0.0` and a 500-token output cap, accepts no `thinking_config`, and **rejects `thinking_config: {"thinking_budget": 0}`**. The model returned no thinking tokens without it. Fix: `thinking_config` is sent only to `gemini-2.5*` models (`rag_service.gemini_thinking_config`, used by the answer writer and by categorisation). Temperature stays 0 for every writer.
- **Final run:** one fresh pass on `gemini-3.5-flash-lite` as in the table above (test call, then 21 writer calls 5 seconds apart, `--floor 0.68`), 0 invalid, no 429.

### 3. Product default not changed
The product's `GEMINI_MODEL` default is still `gemini-2.5-flash`, which is deprecated. The benchmark used `gemini-3.5-flash-lite` through the `GEMINI_MODEL` environment variable for the one command. Moving the product default is a separate change.

### 4. Revision 1, R1-a: a friendlier answer wording, so both writers answered again
The owner decided on 10 December 2026, before any rating existed, that DocBot's answers should read like a good consumer assistant: the answer first, the key fact in bold, no preamble, no filler. The ratings should judge what users will see, so the wording changed before rating (plan, "Revision 1"). This is a product change to `ANSWER_SYSTEM_PROMPT`, made test first.
- **Three wordings, each approved by the owner.** The first (plan `1ddcd8a`) led `qwen3:8b` to pad answers with up to four filler bullets and to open with the full document title (design review round 1). The second (plan `2c45fd5`) removed the filler but the bill answer still opened with the title (round 2). The third (plan `d909426`) adds "Start with the direct answer … never the document name". It is the wording both writers used in run 2 (`63f52c6`).
- **Held-out questions seen while choosing the wording.** The proof replies used to judge the three wordings came from `qwen3:8b` and asked Q45 (September or October bill), Q37 (the washer-dryer filter) and Q52 (the microwave warranty) word for word, and a how-to question close to Q40 (error E21). All four are in the `test` split. This was not noticed until the review of 12 December. No other held-out question appears in the saved proof. The answer results are not a clean held-out test, and `SUMMARY.md` says so.
- **Left by the owner's decision** (10 December, confirmed on 12 December). No further wording changes before the ratings are reported, because a new wording needs new answers and ratings. What the wording leaves:
  - The bill reply is wrong, not partial: "72.33 was the September electricity bill", in bold, then the decline sentence. EUR 72.33 is the day-rate line; the bill is EUR 100.55.
  - `qwen3:8b` often ignores the wording. 7 of its 21 written answers in run 2 are numbered lists (none in run 1), bold is not kept to one fact, and the filter question became bold fragments instead of a sentence.
  - The how-to reply adds "Check the drain hose for blockages", which is not in the washer-dryer manual. Its amounts can lack a currency, and its steps do not name the manual.
  - `gemini-3.5-flash-lite` leaves out useful detail. Q23, Q40 and Q43 were complete in run 1 and partial in run 2: it says what F28 and E21 mean but not what to do.
- **Visual proof:** before and after screenshots of four DocBot replies (a bill, a manual, a how-to and a decline), at 1366 × 768 and 390 × 844, light and dark, with the raw replies in `transcript*.json`. Following `AGENTS.md`, they are kept out of Git in `evaluation/visual-proof/feature-retrieval-benchmark-pr2/answer-style/` on the build machine, and the rating page's screenshots are beside them in `rate-page/`. They were taken on `dvbench` only, with a temporary Compose override (web on 127.0.0.1:3140, `ANSWER_MODEL=qwen3:8b` in the api) that was removed before run 2. The account `docbot-proof@example.com` exists only in `dvbench`'s database and holds a copy of the clean profile's 30 documents and 94 chunks; the benchmark users and their rows were not changed.
- The writer's decline is now word for word Ask's floor reply, `I couldn't find this in your documents.`

### 5. Revision 1, R1-b: the second run of both writers
- **Same database, checked.** `dvbench_pgdata` still held both profiles. After migrating it to `main`'s head (018 to 020) a `retrieve` re-check of both profiles gave rows identical to `retrieval_rows.csv`, so ingest, retrieval and calibration were not repeated and the floor stays 0.68. Only the two `answers` commands ran again, from `207333e`, with the same models (`qwen3:8b` digest `500a1f06…`, `nomic-embed-text` digest `0a109f42…`, Ollama 0.34.0) and the same settings as Task 6.
- **Run 1 kept.** Run 1's `answers_*.jsonl`, `rating_sheet.csv`, `rating_key.csv` and `second_rater_sample.csv` moved to `superseded-prompt-v1/`. They stay in the record, unscored.
- **Both runs reached the writer on the same 21 questions** as run 1; the other 19 were declined at the floor.
- **Hosted writer under load.** Gemini answered some calls with HTTP 503 `UNAVAILABLE` ("high demand"); the client's own retry (up to 3 attempts) succeeded each time, so no row is invalid. Median writer latency was 8651 ms (maximum 22156 ms), against 588 ms in run 1. The service was under heavy load that day, so hosted latency from run 2 is not comparable with run 1 or with the local writer.
- **No test call this time.** The model had been checked on 21 November (deviation 2) and the run itself shows `gemini-3.5-flash-lite` on every row.
- **How the key was given.** The owner pasted his Gemini key into the session chat and asked for the run to be started, instead of typing it at a hidden prompt. It was passed to this one command through the environment and is in no file in the repository. The owner was asked to rotate it.
- Local writer: median 1162 ms, maximum 2479 ms, maximum prompt 734 tokens (far below 8192). `/api/ps`: `qwen3:8b` 100% on the GPU.

### 6. Revision 1, R1-c: one rater
The owner rates every item alone; no classmate rates. `answers` still writes `second_rater_sample.csv`, but it is not used. `summarise` reports agreement as "not measured: one rater", and the protocol's "Limits" say so.

### 7. Revision 1, R1-d and R1-e: declines marked automatically, and a rating page
- **R1-d.** An answer that is exactly `I couldn't find this in your documents.` is rated `safely_declined`, `citations_supported` `yes`, `unsupported_claims` `no`, note `auto: fixed decline reply`. In run 2 that is **49 of the 80 items** (24 local, 25 hosted), so the owner rates **31**. `summarise` refuses any automatic mark the rule would not give.
- **R1-e.** `evaluation/retrieval/rate.html` loads `rating_sheet.csv`, refuses the key file, lists the automatic items separately so they can be overridden, and downloads `ratings_rater1.csv`.
- **Rating files.** `rating_sheet.csv`, `rating_key.csv` and `second_rater_sample.csv` were written by run 2's `answers` commands (seed 20261120), and no rating existed before them.

## Not done in this run

- No rating existed when this run was recorded. Sections 8 to 11 cover the rating.
- The summary was written on 12 December 2026, after the rating ([SUMMARY.md](SUMMARY.md)). The floor in the product stays at 0.55 by the owner's decision (section 13).
- Groq was not run.

### 8. Revision 2: two model raters in place of the owner
The owner asked on 12 December 2026, before any rating existed, for language models to rate the answers instead of rating them alone. Rater 1 is GPT-6.3 Astra at high effort; rater 2 is Claude Opus 5.5 at medium effort. No Gemini model rates, because one writer is a Gemini model. The owner settles every item where any mark differs. The rules were committed before either rater started (plan, Revision 2; README, "Rating"). This replaces deviation 6.

### 9. The owner's check of six agreed answers
Added on 12 December 2026 at the owner's agreement (plan, R2-e). Rater 2 had already returned its marks. Rater 1 had returned none: its first attempt stopped at the provider's usage limit. So this rule was not in place before all rating, but no agreement between the raters could be known when it was written.

### 10. Both raters returned, with no disagreement
Rater 2 returned 31 of 31 on 12 December 2026. Rater 1 returned 31 of 31 later that day, at its second start. The first start stopped at the provider's usage limit and gave no ratings. Rater 1's activity log shows it read the brief and nothing else. Both files are in `raters/` as returned.

All three marks match on all 31 items, so Cohen's kappa on the four-way rating is 1.00 and there is nothing for the owner to settle. Full agreement is not proof that the marks are right: both raters had the expected answer and the document text, and most items are short lookups.

With no disagreements to mix in, the owner's list is only the six agreed answers, so the owner knows the raters agreed on them. The owner is not told the marks. Seed 20261212 gives, in this order: R020, R072, R015, R018, R012, R055. This was recorded before the owner rated any of them.

### 11. The owner's six marks
The owner rated the six on 12 December 2026, without being told the raters' marks (`raters/owner-returned.csv`). For R072 the owner first wrote "partial/wrong, yes, not sure but leaning towards yes". Asked for one definite mark, with the guide's definitions and the same material, the owner gave "wrong, yes" and kept "yes" for citations. The owner was told then that at most one of the six could differ, but not what the raters gave.

Five of the six matched on all three marks. R072 differs on one mark: the raters gave "no" for citations supported and the owner gave "yes", which is final. One difference is below the limit of two, so the owner rated no more. `finalise` built `ratings_rater1.csv`, `ratings_rater2.csv` and `ratings_final.csv` from the returned files.

### 12. The owner corrected one mark after seeing the raters' marks
After the results were shown, the owner said R072 was meant to be "wrong, no, yes", so citations supported changes from "yes" to "no" (`raters/owner-corrections.csv`). The correction is the final mark, because the owner's marks are final. The owner had seen by then that both raters gave "no", so it does not count as a blind match: the check stays at five of six, and `raters/owner-returned.csv` is unchanged. Only `qwen3:8b`'s grounded citations figure moves.

### 13. The chosen floor is not adopted
The plan (Task 8) was to set the product's floor to the calibrated value. After seeing the results, the owner decided on 12 December 2026 to keep 0.55, because 0.68 declined 12 of 30 answerable held-out questions. The benchmark result stands as reported: rule B3 chose 0.68, and the answers were measured at 0.68. No other floor was chosen from the held-out questions, since 0.55 was already in use before the benchmark. Answers at 0.55 have not been measured.

### 14. Three commit messages reworded
On 12 December 2026, before the merge, the messages of three merge commits from 10 December were reworded because they carried a tool's branch name. They and the commits after them got new hashes. Every file, author and date stayed the same, so the order of the rules, the answers and the ratings is unchanged. This record now cites the new hashes: `63f52c6` was `a853b10`, and `207333e` was `12352a5`. The earlier history is in PR #66.

## Looked at after the results (not part of the protocol)
The chosen floor of 0.68 passed 9 of 10 answerable calibration questions but only 18 of 30 held-out ones (clean scans, `hybrid`). These counts come from `retrieval_rows.csv` and were worked out after the results were known, so they cannot be used to choose a floor.

| Floor | Held-out answerable questions given passages | Held-out unanswerable questions given passages |
| --- | --- | --- |
| 0.55 (the app today) | 30 of 30 | 10 of 10 |
| 0.60 | 30 of 30 | 9 of 10 |
| 0.64 | 24 of 30 | 5 of 10 |
| 0.68 (chosen) | 18 of 30 | 3 of 10 |

At 0.68 the floor itself declined 12 of the 30 held-out answerable questions. Given passages for the other 18, `gemini-3.5-flash-lite` answered 10 correctly and 3 partly and declined 5, and `qwen3:8b` answered 13 correctly and 1 wrongly and declined 4. Answers at 0.55 were not measured.
