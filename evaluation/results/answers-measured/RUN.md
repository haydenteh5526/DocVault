# Answer reliability through chat, 27 December 2026

We collected 360 replies in one session on the same laptop. The [frozen protocol](../../answers/README.md) covers the ratings and decision rule for [issue #84](https://github.com/haydenteh5526/DocVault/issues/84). Ratings and the decision on PR 3 are pending.

## Frozen versions

| Version | App commit | SHA-256 of the loaded Python app |
| --- | --- | --- |
| V1 | `8a1fb1a76ec86d08e6fd0fdae4325ad978efe11d` | `3f216e36122a20275ad503ea0447d2747fa2aa00cf3e30f8d7bd5b7e02e84cd0` |
| V2 | `877b81d9a554483e2000f1841534aaa2b72fc85e` | `ffe9091a45b9e1a730d20b2d2a61f4522ab1e2e0670b13e8136f81ca34f2a595` |
| V3 | `2064201fda59f05b8d984b7d3cd6ff2e975f292e` | `b9827f5db753a71687a57f37e0029a50cf27d849debdc46f641cca7fabc3a83d` |

Only the routing work changed the app between V1 and V2. The changes in `assistant/rules.py` and `assistant/tools.py` route questions beyond one bill to search, handle an open document outside the bill list, and keep payment questions and ordinal dates with the right bill. Between V2 and V3 only `rag_service.py` changed.

All three used the same read-only export of V1's scripts, protocol, original library and fresh set. Before the first pass, I checked the three app fingerprints against Git and verified the loaded files against V1. SHA-256 values below use LF line endings.

| File | SHA-256 |
| --- | --- |
| `eval_answers.py` | `e208324184806ac2a575b07731ee0c3a52eb414aeddd6b0b8781c24bc7ea5365` |
| `eval_retrieval.py` | `339ede288e7beb127a291ec38fa741ac33b4c5a324743c94ea3ee4f535e70f6a` |
| Protocol | `a0c5981241854363993193a5e2224950e74b32a9ffac5c9b8fed125cf568364d` |

## Run conditions

We used a separate Docker Compose project, `dvmeasure84-2712`, in place of the protocol's `dvbench`. It used the cached development API image `dvbench-api:latest` (image ID `sha256:c517d4d77b9338e3d83e04c4df24f4144fbfadbe9764d79dcfec3f47a4685588`), an empty PostgreSQL database at migration 021 and a read-only model cache. Windows stayed awake through a temporary execution request. The power plan stayed unchanged. After collection I released the wake request and removed the disposable stack and its volumes.

I checked that the shared results folder was empty. The frozen ingest loaded synthetic text directly. The account `answers-eval@example.invalid` held exactly D01 to D50, once each, before every pass. Each turn started with no history or selected document. The keyword router, hybrid search, 0.55 floor and local `nomic-embed-text` embeddings (`0a109f422b47`) stayed fixed. Both writers used temperature zero. The local writer was `qwen3:8b` (`500a1f067a9f`). The hosted writer was `gemini-3.5-flash-lite` on the free tier. Additional spend was EUR 0.

## Attempts

Times are UTC on 27 December, from [the frozen script's attempt log](attempts.jsonl). The [request counter](gemini-calls.jsonl) counted each outbound Gemini generation request before sending it, including any internal retries. It would stop before request 241. Only the Gemini processes received the API key, by environment variable name.

| App | Writer | Start | End | Rows | Invalid | Question retries | Gemini requests |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| V1 | Local | 02:45:16 | 02:46:45 | 60 | 0 | 0 | 0 |
| V2 | Local | 02:46:50 | 02:48:25 | 60 | 0 | 0 | 0 |
| V3 | Local | 02:48:30 | 02:50:04 | 60 | 0 | 0 | 0 |
| V1 | Gemini | 02:50:09 | 02:55:43 | 60 | 0 | 0 | 31 |
| V2 | Gemini | 02:55:58 | 03:01:42 | 60 | 0 | 0 | 54 |
| V3 | Gemini | 03:01:57 | 03:13:06 | 60 | 0 | 0 | 92 |
| Total | | | | 360 | 0 | 0 | 177 |

Each pass finished on its first attempt. No question needed a retry or a resume. We made no hosted test call. The counter records requests, including any transport retries through the client, without recording the key, questions or replies.

## Commands and handoff

I exported each commit's `backend/app` with `git archive`. Each version had its own backend working directory, with V1's `backend/scripts`, `evaluation/answers` and `evaluation/retrieval` mounted alongside it. All versions wrote to this one results folder. The API container used `ALLOW_EVAL_SEED=true`, `EMBEDDING_PROVIDER=ollama`, a local Ollama URL and an empty `ASSISTANT_MODEL`.

The commands below show the arguments passed to the unchanged script. The wrapper ran the script in the same Python process as the request counter. For each pass, VERSION and SHA came from the table above. The local passes set `ANSWER_MODEL=qwen3:8b`. Hosted passes set `GEMINI_MODEL=gemini-3.5-flash-lite`. As approved in [Stage 2](../../../specs/plans/2026-12-16-answer-reliability-3-evidence.md), PACE was five seconds for V1 and V2 and ten for V3 because the answer check can make a second call.

```text
python scripts/eval_answers.py ingest --fresh
python scripts/eval_answers.py ask --fresh --measured-run --version VERSION --app-commit SHA --writer ollama
python scripts/eval_answers.py ask --fresh --measured-run --version VERSION --app-commit SHA --writer gemini --pace-seconds PACE
python scripts/eval_answers.py sheet
```

The frozen sheet command ran only after all six passes had 60 unique rows and no outstanding retry. It grouped identical replies with the same question and sources, then shuffled the 201 items with seed 20261120. The private mapping has 360 rows. The blind sheet and private mapping are held separately outside Git. The raters get only the sheet, cited documents and guide. They have no repository access. No ratings or comparisons were made in this step.

## PR 3 review

The owner left one Low finding for after the test. Editing or restoring text through a direct API call leaves the stored chunks unchanged. If section breaks move, the writer can receive the same charge twice. The measured library used the original text and its matching chunks throughout.
