# Worker failure run: protocol

Schedule task 3.1, [issue #72](https://github.com/haydenteh5526/DocVault/issues/72). This run breaks the worker, its queue and the embedding service on purpose, and records what happens to the owner's document. It follows the [plan](../../specs/plans/2026-12-15-worker-failure-2-recover-stuck.md) and its correction of 15 December 2026. Results go in `evaluation/results/<run date>/worker-failure/RUN.md`.

## Stack

The Compose project is `dvfailure`: `api`, `worker`, `db`, `storage`, `redis`, `mailpit` and `ollama`, all on new volumes. It is started from `docker-compose.yml`, the verification override that keeps `.env` out of every container, and [compose.failure.yml](compose.failure.yml). Ports bind to 127.0.0.1 only.

| Setting | Value | Default |
| --- | --- | --- |
| `DOCUMENT_JOB_TIMEOUT_S` | 60 | 900 |
| `STUCK_GRACE_S` | 30 | 300 |
| `STUCK_SWEEP_INTERVAL_S` | 15 | 300 |

A document is therefore stuck 90 s after its read was queued or began, and the next sweep marks it, so by about 105 s.

The run has two phases on the same volumes:

| Phase | `OLLAMA_URL` | Effect | Scenarios |
| --- | --- | --- | --- |
| A | blank | No embedding provider. The app stores placeholder zero vectors, as CI does, so a read can complete. | F1, F2, F3, F4, and bill 1 of F6 |
| B | `http://ollama:11434` | `api` and `worker` are recreated. Ollama runs with no model, so each embedding request gets its real "model not found" error. | F5, F6 |

Before the first scenario in each phase, every outside-service key is probed inside `api` and `worker` and must be blank. The list is the one in `stack.mjs` without `OLLAMA_URL`, which is recorded.

## Data

Everything is synthetic and drawn by the script. Each scenario uses its own new account and its own one-page bill image with different text, so no cached vector is reused between phases.

F3 and F4 use a scanned PDF. Its page count is set before the first scenario: the script times Tesseract on five pages in the worker container, then uses enough pages for about 120 s. The timing and the page count are recorded.

## Scenarios

Each scenario runs once, in order. A script polls the document's status through the API every second and records each change.

| Id | Break | Pass |
| --- | --- | --- |
| F1 | Stop the worker and upload a bill. Start the worker once "no heartbeat" has been seen and the bill has waited 10 s. | Upload returns 201 "pending". `/health/ready` is 200 with worker "no heartbeat" within 120 s. The document ends "complete". |
| F2 | Stop the worker and upload a bill. Leave the worker stopped. When the document is "failed", press "Try again", then start the worker. | "failed" between 90 and 110 s after the upload. "Try again" returns 200 "pending". The document ends "complete" with no duplicate chunks. |
| F3 | Upload the long PDF. Kill the worker 5 s after the document is "processing", then start it again. | Never "complete". Ends "failed" within 110 s of the last time a read began. No duplicate chunks. Record whether the timeout or the sweeper marked it. |
| F4 | Upload the long PDF with the worker running. | Ends "failed" 60 to 75 s after the read began, and the worker log names the document. |
| F5 | Stop Redis and upload a bill. | 201 with "failed", not 500. The account has one document. `/health/ready` is 200 with cache and worker both "unavailable". |
| F6 | The account's bill 1 completed in phase A. In phase B, upload bill 2 with Redis and the worker running. | Bill 2 ends "failed" with 0 chunks, so it has no all-zero vector. A search for a word printed only on bill 1 returns bill 1 as a keyword result. |

"Try again" is pressed before the worker starts in F2 because the first job is still queued. A worker that started first would read the document by itself, and the retry would not be tested. Both jobs then run, so the chunk count also shows whether a double read leaves duplicates.

Duplicate chunks are rows that share a document and a `chunk_index`. In F3 and F4 the worker is restarted afterwards, because a cancelled job's OCR thread keeps running until the process ends.

A scenario that fails, or a run that stops, stays in the record. Any rerun or change of protocol is listed as a deviation.

## Commands

From the repository root, with Docker running and Python that has `httpx` and `Pillow`:

```
python evaluation/worker-failure/run_failure.py up
python evaluation/worker-failure/run_failure.py run --out evaluation/results/<run date>/worker-failure
python evaluation/worker-failure/run_failure.py down
```

`down` removes the project's containers, volumes, network and images.
