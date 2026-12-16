# Development run, not a result

All 60 December questions reached document search on 16 December 2026. The 16 that previously got "Which bill do you mean?" included all 12 answerable misses. The other 44 kept their route. These counts compare [the earlier rows](../answers-dev/answers_ollama.jsonl) with [this run](answers_ollama.jsonl) by question ID using automatic fact checks. No fresh questions or blind ratings were used.

After this run, `12f963a367dbe36a8c323019a1d32c3fd8cda782` expanded the word list and changed how the router reads dates and "may". A router-only check against `d373b1c` found the same tool choice on all 60 questions.

| Set | Run | Pass | Fail | Declined | not_answered |
| --- | --- | ---: | ---: | ---: | ---: |
| Answerable | Earlier | 25 | 3 | 0 | 12 |
| Answerable | Routing | 32 | 8 | 0 | 0 |
| Unanswerable | Earlier | 0 | 2 | 14 | 4 |
| Unanswerable | Routing | 0 | 3 | 17 | 0 |
| All | Earlier | 25 | 5 | 14 | 16 |
| All | Routing | 32 | 11 | 17 | 0 |

| IDs | Earlier route and mark | New route and mark |
| --- | --- | --- |
| Q05, Q06, Q30, Q32, Q33, Q47 | Bill clarification, not_answered | Search, pass |
| Q04, Q09, Q10, Q36, Q46, Q49, Q54 | Bill clarification, not_answered | Search, fail |
| Q13, Q56, Q60 | Bill clarification, not_answered | Search, declined |
| Q28 | Search, fail | Search, pass |

No previous pass or decline was lost. Q28 gave the television model this time, so one of the seven extra passes came on an unchanged route. Q48 changed emphasis only. The other 42 replies were identical.

Q04 omitted the requirement for written notice and Q36 omitted the router hire price. Q09, Q10, Q46 and Q49 got calculations wrong. Q54 gave this year's insurance premium as next year's. Even Q30, an automatic pass, quoted the correct EUR 44.99 then gave a false total of EUR 53.39. The receipt already included VAT.

## Run

Windows, Docker, Python 3.12.16, local Ollama. The model digests matched the [earlier run](../answers-dev/RUN.md#environment-and-commands). Only `answers-eval@example.invalid` received D01 to D30. Keyword routing, hybrid search at 0.55 and the local writer at temperature 0 cost EUR 0. The development command requires a version label, so `v2` here identifies the branch build, before merge.

```powershell
$env:BENCH_OLLAMA_VOLUME = 'issue5chat_ollama_data'
$env:ASSISTANT_MODEL = ''
$bench = @('compose','-p','dvbench','-f','docker-compose.yml','-f','docker-compose.gpu.yml','-f','evaluation/retrieval/compose.bench.yml')
docker @bench up -d --no-build --pull never db redis ollama api
docker @bench exec -T api alembic upgrade head
Invoke-RestMethod http://127.0.0.1:8140/health/ready
docker @bench exec -T api python scripts/eval_answers.py ingest
docker @bench exec -T -e ANSWER_MODEL=qwen3:8b api python scripts/eval_answers.py ask --writer ollama --version v2 --app-commit d373b1c8abe1379f21f6d1ea3ce068d8c5d72511 --output /evaluation/results/2026-12-16/answers-dev-routing/answers_ollama.jsonl
docker @bench stop
```

The sandbox denied the initial Docker inventory check. It succeeded with Docker access. The first readiness request ended early during startup. The retry returned `ready` and `embeddings:ollama` before ingest. The [selection check](../assistant-selection/rules/RUN.md) ran before ingest. Ingest loaded 30 documents on the first attempt. The only answer pass ran from 22:00:43 to 22:01:41 UTC and exited 0 with 60 unique rows in order, 59 writer calls, no invalid rows and no retries. The stack stopped with its volumes intact.
