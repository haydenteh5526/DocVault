# Worker failure run, 15 December 2026 (issue #72, task 3.1)

Part of [#72](https://github.com/haydenteh5526/DocVault/issues/72). The [protocol](../../../worker-failure/README.md) was committed as `e855cdf` before the run. Each scenario ran once, in order, in its own new account.

## Result

All six scenarios passed on the first attempt.

| Id | Break | Expected | Observed |
| --- | --- | --- | --- |
| F1 | Worker stopped, bill uploaded, worker started | 201 "pending", "no heartbeat" within 120 s, then "complete" | 201 "pending". "no heartbeat" at the first check after the upload. "complete" within 2.3 s of starting the worker |
| F2 | Worker stopped and left stopped | "failed" after 90 to 110 s, then "Try again" works | "failed" 96 s after the upload. "Try again" returned 200 "pending". "complete" once the worker was back. 2 chunks, no duplicates |
| F3 | Worker killed while reading the long PDF, then started | "failed", never "complete", no duplicate chunks | "failed" 60 s after the second read began, marked by the job timeout. 0 chunks |
| F4 | Long PDF with the worker running | "failed" after 60 to 75 s, document named in the log | "failed" 60 s after the read began. The log names it |
| F5 | Redis stopped, bill uploaded | 201 "failed", one document, cache and worker "unavailable" | As expected, but the upload took 15.3 s |
| F6 | Ollama running with no model | Bill 2 "failed" with 0 chunks, bill 1 still found | As expected. Bill 1 came back as a keyword result |

## Environment

| Item | Value |
| --- | --- |
| Commit | `e855cdf30dd1373b988ae450cf31c3dcaf2f3613`, branch `fix/worker-stuck-recovery`, migration 021 at head |
| Host | Windows 11, Docker Desktop (engine 29.10.2, Compose 5.8.1), 28 logical processors, 16.6 GB for Docker |
| Stack | Project `dvfailure`, new volumes, ports on 127.0.0.1 only |
| Limits | Job timeout 60 s, grace 30 s, sweep every 15 s |
| Phase A | `OLLAMA_URL` blank: F1 to F4 and bill 1 of F6 |
| Phase B | `OLLAMA_URL=http://ollama:11434`, and `ollama list` was empty: F5 and F6 |
| Keys | All 16 outside-service settings blank in `api` and `worker`, probed before each phase |
| Long PDF | 53 scanned pages, 18.1 MB. Five pages took 11.4 s in the worker container |

## Timelines

Times are UTC. "Read began" is `processing_started_at`. Status was polled about once a second, so a change can be up to about 1.5 s older than its recorded time. Every event is in [events.json](events.json).

### F1, worker down and back

| Time | Event |
| --- | --- |
| 16:01:22.260 | Worker stopped |
| 16:01:22.313 | Upload: 201 "pending" |
| 16:01:22.484 | `/health/ready`: 200, worker "no heartbeat" |
| 16:01:33.220 | Worker started |
| 16:01:34.621 | Worker log: `Processed document be438ad1-…` |
| 16:01:35.528 | "complete" seen; `/health/ready` worker "ok" just after |

Rows: 1 document, 2 chunks, 0 duplicates.

### F2, worker stays down

| Time | Event |
| --- | --- |
| 16:01:38.953 | Upload: 201 "pending" |
| 16:03:15.031 | API log: `Marked 1 stuck document(s) failed: abddfdc7-…` |
| 16:03:15.472 | "failed" seen; `/health/ready` worker "no heartbeat" |
| 16:03:15.707 | "Try again": 200 "pending" |
| 16:03:16.088 | Worker started. It picked up the first job and the retry together |
| 16:03:17.448 and 16:03:17.849 | Both jobs finished |
| 16:03:18.987 | "complete" seen, and still "complete" 20 s later |

Rows: 1 document, 2 chunks, 0 duplicates after both reads.

### F3, worker killed while reading

| Time | Event |
| --- | --- |
| 16:03:42.247 | Upload: 201 "pending" |
| 16:03:42.462 | First read began |
| 16:03:49.339 | Worker killed (exit code 137), document still "processing" |
| 16:03:49.716 | Worker started |
| 16:04:52.707 | ARQ ran the job again: `try=2 delayed=70.51s` |
| 16:05:52.709 | Worker log: `Processing of document 0ed84762-… was cancelled (job timeout or worker shutdown)` |
| 16:05:53.327 | "failed" seen, and unchanged for the next 150 s |

The job timeout marked the document, not the sweeper. ARQ waits about 70 s here (the job timeout plus 10 s) before it repeats a killed job. That second read reset the start time before the 90 s limit. Rows: 1 document, 0 chunks, 0 duplicates.

### F4, read longer than the job timeout

| Time | Event |
| --- | --- |
| 16:08:28.951 | Upload: 201 "pending" |
| 16:08:29.338 | Read began |
| 16:09:29.306 | Worker log: `Processing of document 38c36bab-… was cancelled (job timeout or worker shutdown)` |
| 16:09:30.449 | "failed" seen, and unchanged 20 s later |

Rows: 1 document, 0 chunks.

### F5, Redis down

| Time | Event |
| --- | --- |
| 16:10:06.231 | Redis stopped |
| 16:10:08.425 | The worker lost its connection and exited with code 1 |
| 16:10:10.401 | `/health/ready`: 200, cache and worker both "unavailable: ConnectionError" |
| 16:10:21.469 | API log: `Enqueue failed for document 749e89c9-…`; processing inline |
| 16:10:25.743 | API log: `Ollama embeddings returned HTTP 404` |
| 16:10:25.753 | Upload returned 201 "failed" after 15.3 s |
| 16:10:32.247 | Redis and the worker started again by the script: cache and worker "ok" |

Rows: 1 document, 0 chunks.

### F6, Ollama has no model

| Time | Event |
| --- | --- |
| 16:09:57.255 | Phase A, bill 1: 201 "pending", then "complete" at 16:09:58.898 with 2 chunks |
| 16:10:32.287 | Phase B, bill 2: 201 "pending" |
| 16:10:33.408 | Worker log: `Failed to process document 85152d1f-…`, `Ollama embeddings returned HTTP 404` |
| 16:10:33.878 | "failed" seen |
| 16:10:35.016 | Search for JUNIPER, printed on bill 1: bill 1, match type "keyword" |
| 16:10:35.071 | Search for SAFFRON, printed on bill 2: no results |

Bill 2 has 0 chunks, so no empty vector was stored. A failed read saves no text, so nothing printed on bill 2 can be found until it is read again. Bill 1's two zero vectors are the phase A placeholder.

## What the run also showed

- The worker exits when it loses Redis, and Compose has no restart policy for it. After a Redis outage someone has to start it again. Until then, new uploads are queued and the sweeper marks them failed.
- With Redis down, an upload waits about 15 s before it is read inline: six connection attempts over 11 s, then about 4 s for the cache's own attempt.
- A failed first cache connection makes that API process use its in-memory cache until it restarts, even after Redis returns. The API log shows the switch in F5. That it lasts comes from reading `cache.py`; the run did not measure it.

A separate check on the test database, outside this protocol, called `process_document` twice at once for a document that already had saved text. It left two copies of the same chunk. F2 did not show this because a first read changes the saved text, which locks the row until the other read finishes. Duplicates need a document that was read before, failed on a later read, and has two jobs queued.

## Follow-up checks, same day

The owner approved fixes for two of these findings. Both were checked after the run, which was not repeated.

**Worker restart (`fe65290`).** Compose now has `restart: unless-stopped` on the worker. On a new `dvfailure` stack with the phase A settings and blank keys, Redis was stopped for 65 s and started again. Events are in [restart-check.json](restart-check.json).

| Time (UTC) | Event |
| --- | --- |
| 17:09:35.613 | Redis stopped |
| 17:09:37.760 | The worker lost its connection and exited |
| 17:09:41 to 17:10:27 | Docker restarted it four times, about 15 s apart. Each time it could not reach Redis and exited again |
| 17:10:40.238 | `/health/ready`: 200, cache and worker both "unavailable: ConnectionError" |
| 17:10:40.840 | Redis started |
| 17:10:43.481 | Worker log: `Starting worker for 3 functions`, after its fifth restart |
| 17:10:43.860 | `/health/ready`: cache and worker "ok" |
| 17:10:45.995 | A bill uploaded at 17:10:44.043 is "complete", with 2 chunks and no duplicates |
| 17:10:49.058 | The container healthcheck reports "healthy" |

Nobody started the worker by hand. The stack and its volumes were removed afterwards.

**Duplicate chunks (`862d2c0`).** A read now locks the document before it replaces the chunks. `test_two_reads_of_a_previously_read_document_leave_one_set_of_chunks` found two chunks instead of one before the change and again with the lock removed, and passes with it. After the first review, `938d7b3` moved the embeddings ahead of the lock, so a document can be opened while they are generated. The same test still fails with the lock removed.

## Attempts and deviations

- No scenario was repeated and no attempt failed.
- The stack was started once before the protocol was committed, to test the script's setup, the healthcheck and the PDF size. No scenario ran on it, and it was removed with its volumes. That check found the first PDF over the 20 MB upload limit, so the page images were compressed more.
- The plan's F1, F2, F3 and F6 were corrected before the protocol was committed. The correction is in the [plan](../../../../specs/plans/2026-12-15-worker-failure-2-recover-stuck.md).
- `/health/ready` was not read between the kill and the restart in F3. A killed worker cannot remove its heartbeat, so by ARQ's 61 s expiry the endpoint can report "ok" for up to that long after a kill.

## Files

[events.json](events.json) has every recorded event. The container logs are [worker-phase-a.txt](worker-phase-a.txt), [worker-phase-b.txt](worker-phase-b.txt), [api-phase-a.txt](api-phase-a.txt) and [api-phase-b.txt](api-phase-b.txt), without the status polling and health requests.

Afterwards `dvfailure` was removed. No container, volume, network or image of the project was left.
