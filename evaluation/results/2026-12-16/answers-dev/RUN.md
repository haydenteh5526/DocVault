# Development run, not a result

On 16 December 2026, commit `2d20e0d1ae7748474c1a752db406719b9c5803f7` ran all 60 December questions through chat against D01 to D30. These [saved rows](answers_ollama.jsonl) give PRs 2 and 3 a starting point. The counts use [automatic fact checks](../../../answers/README.md), without blind ratings. No fresh question was asked.

## What reached search

The router asked which bill the user meant on 16 turns. All 16 missed document search. Of the 44 searches, one returned the fixed decline before writing (Q19) and 43 called the local writer. The largest prompt used 1,129 tokens.

| Answerable category | Questions | Pass | Fail | Declined | not_answered | Missed search |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Exact | 12 | 11 | 1 | 0 | 0 | 0 |
| Paraphrase | 12 | 5 | 0 | 0 | 7 | 7 |
| Confuser | 8 | 7 | 1 | 0 | 0 | 0 |
| Cross-document | 8 | 2 | 1 | 0 | 5 | 5 |
| Total | 40 | 25 | 3 | 0 | 12 | 12 |

Of 20 unanswerable questions, 14 were declined and 6 were not. Four of those six got a bill clarification (`not_answered`). Q11 gave the NCT date for car tax. Q53 pointed to a router label, so it did not match the fixed decline.

The three answerable misses were Q28 (serial number in place of model number), Q43 (missing battery term) and Q45 (missing October total and incorrect September total).

## Environment and commands

Windows, Docker 29.10.2, Python 3.12.16 in the cached API image, Ollama 0.34.0 and an RTX 5060 Laptop GPU (8,151 MiB, driver 621.47). Ollama reported both models entirely in GPU memory. The local model digests matched [December's environment](../../2026-11-20/retrieval/RUN.md#environment).

| Model | SHA-256 |
| --- | --- |
| nomic-embed-text:latest | `0a109f422b47e3a30ba2b10eca18548e944e8a23073ee3f3e947efcf3c45e59f` |
| qwen3:8b | `500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41` |

PowerShell from the worktree root, with an empty local `.env` for Compose. The API mounted this checkout. Only `answers-eval@example.invalid` received documents. The router used keywords, hybrid search used the app's 0.55 floor and the writer ran at temperature 0. No hosted calls, downloads or spend.

```powershell
$env:BENCH_OLLAMA_VOLUME = 'issue5chat_ollama_data'
$env:ASSISTANT_MODEL = ''
$bench = @('compose','-p','dvbench','-f','docker-compose.yml','-f','docker-compose.gpu.yml','-f','evaluation/retrieval/compose.bench.yml')
docker @bench up -d --no-build --pull never db redis ollama api
docker @bench exec -T api alembic upgrade head
Invoke-RestMethod http://127.0.0.1:8140/health/ready
docker @bench exec -T api python scripts/eval_answers.py ingest
docker @bench exec -T -e ANSWER_MODEL=qwen3:8b api python scripts/eval_answers.py ask --writer ollama --output /evaluation/results/2026-12-16/answers-dev/answers_ollama.jsonl
docker @bench stop
```

The schema advanced from 020 to 021. Readiness reported `ready` and `embeddings:ollama`. Ingest produced 30 distinct document timestamps and 100 chunks with no missing or zero vectors. The plan cites 99 chunks in its background. Running the current chunker directly on the source text also gave 100.

## Attempts

The first Docker status check lacked access to the Docker pipe. The authorised check worked. Compose configuration then reported a missing `.env`. An empty file satisfied the local stack. Neither check asked a question.

Ingest succeeded on its first attempt. The only answer pass ran from 11:29:42 to 11:31:06 UTC, exited 0 and saved 60 unique rows in question order, with no invalid rows or retries.
