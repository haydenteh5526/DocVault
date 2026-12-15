# Plan: worker failure, PR 2 of 3, recover stuck documents (issue #72)

**Status:** approved by the owner on 15 December 2026; built by Opus Medium as the fallback while Astra is out of quota
**Issue:** [#72](https://github.com/haydenteh5526/DocVault/issues/72) (schedule task 3.1), after PR 1 ([#73](https://github.com/haydenteh5526/DocVault/pull/73))
**Branch:** `fix/worker-stuck-recovery`, one PR, from `main` at `fec9ef4`. One migration and no UI change.

## Why

PR 1 made failures end in "failed". Three gaps remain. A document can still sit at "pending" or "processing" forever when the worker is down, killed or restarted, or when a job is cancelled before its first commit. Nothing reports whether the worker is alive. And task 3.1's actual test, a recorded run that breaks the worker on purpose, hasn't been done. This PR closes all three. PR 3 then shows the failed state on the document page.

## Changes

### 1. Migration 021: when the current read began

New file `backend/alembic/versions/021_processing_started_at.py`, revision `021`, revises `020`:

```python
def upgrade() -> None:
    op.add_column("documents", sa.Column("processing_started_at", sa.DateTime(), nullable=True))
    # Documents already waiting get a start time of now, so the sweeper gives them the full grace period.
    op.execute(
        "UPDATE documents SET processing_started_at = timezone('utc', now()) "
        "WHERE processing_status IN ('pending', 'processing')"
    )


def downgrade() -> None:
    op.drop_column("documents", "processing_started_at")
```

Model (`backend/app/models/base.py`, `Document`): `processing_started_at: Mapped[datetime | None]`. It holds naive UTC like the app's other timestamps. It is not added to the API response.

`updated_at` cannot be used for this, because `GET /documents/{id}` writes it on every read, and the detail page polls that endpoint every 3 seconds.

### 2. Set the start time

Set `processing_started_at = datetime.utcnow()` in three places: on upload when the document is created as "pending", in `reprocess_document` when it is reset to "pending", and in `process_document` when it sets "processing". It is never cleared; it only matters while the status is pending or processing.

### 3. One job timeout, settable for the failure run

`backend/app/config.py`: add `DOCUMENT_JOB_TIMEOUT_S: int = 900`, `STUCK_GRACE_S: int = 300` and `STUCK_SWEEP_INTERVAL_S: int = 300` (0 turns the sweep loop off). `WorkerSettings.job_timeout` reads `settings.DOCUMENT_JOB_TIMEOUT_S`. The defaults leave today's behaviour unchanged.

### 4. The sweeper

New module `backend/app/services/stuck_documents.py`:

```python
async def mark_stuck_documents_failed(db: AsyncSession, now: datetime | None = None) -> list[uuid.UUID]:
    """Mark documents pending or processing for longer than the job timeout plus grace as failed. Returns their ids."""
```

One conditional statement: `UPDATE documents SET processing_status = 'failed' WHERE processing_status IN ('pending', 'processing') AND processing_started_at < :cutoff RETURNING id`, where cutoff is `now - (DOCUMENT_JOB_TIMEOUT_S + STUCK_GRACE_S)`. Rows with a null start time are left alone. Commit, then log `"Marked %d stuck document(s) failed: %s"` when any were marked.

It runs in the **API**, not the worker, so it still runs when the worker is down. In `main.py`'s lifespan, start an `asyncio` task that calls the sweeper every `STUCK_SWEEP_INTERVAL_S` seconds in its own session, catches and logs any exception so the loop never dies, and is cancelled cleanly on shutdown. Skip starting it when the interval is 0. Several API processes can run it at once safely, because the update is conditional.

A document marked failed while its job is still queued corrects itself: when the worker picks the job up, `process_document` moves it back to "processing" and then "complete".

### 5. "Try again" locks the row

In `reprocess_document`, load the document with `select(Document).where(Document.id == document_id, Document.user_id == user_id).with_for_update()` (404 if missing) before the 409 check. Of two requests at the same instant, the second waits, sees "pending" and gets 409.

### 6. Worker heartbeat

- `WorkerSettings.health_check_interval = 60`. ARQ then writes its health-check key in Redis every minute. Confirm the key name from the installed ARQ 0.26.3 (expected `arq:queue:health-check`) and use ARQ's own constant rather than a hard-coded string if one exists.
- `/health/ready`: when `REDIS_URL` is set, add `checks["worker"]`: `"ok"` if that key exists, `"no heartbeat"` if it doesn't, `"unavailable: <ErrorClass>"` if Redis can't be reached. Like `cache`, it doesn't change the overall status or HTTP code. Without Redis, report `"inline"`.
- `docker-compose.yml`: the worker's healthcheck becomes `["CMD", "arq", "--check", "app.worker.WorkerSettings"]`, keeping the interval at 30s, with `start_period` at 90s to allow for the first heartbeat.

### 7. Additions approved by the owner after the build (15 December 2026)

Raised by the builder after the failure run:

- **One read writes a document's chunks at a time.** A document read before, failed on a later read, then given two queued reads can end up with both sets of chunks. In `process_document`, lock the document's row (`SELECT ... FOR UPDATE` on that `documents` row, in the session that replaces the chunks) before deleting and re-inserting its chunks, so a second read waits and then replaces the first one's chunks rather than adding to them. Test: `test_two_reads_of_a_previously_read_document_leave_one_set_of_chunks` (Postgres), which must fail with the lock removed.
- **The worker restarts after a Redis outage.** Add `restart: unless-stopped` to the `worker` service in `docker-compose.yml`. Check on a disposable stack: stop Redis until the worker exits, start Redis, and record that the worker comes back and its heartbeat returns. Add the result to the run record as a follow-up check.

## Tests (write first)

| File | Test | Proves |
| --- | --- | --- |
| `tests/test_stuck_documents.py` (new, Postgres) | `test_stale_pending_and_processing_documents_are_marked_failed` | Both statuses past the cutoff become "failed", and their ids are returned |
| same | `test_recent_finished_and_unstarted_documents_are_left_alone` | Within the cutoff, "complete", "failed" and a null start time are unchanged |
| same | `test_a_job_that_runs_after_the_sweep_still_completes` | A swept document processed afterwards ends "complete" |
| `tests/test_document_processing_api.py` | `test_upload_and_retry_record_when_the_read_began` | Upload and "Try again" set `processing_started_at` |
| same | `test_two_retries_at_once_start_one_read` | Two concurrent "Try again" calls on a failed document: one 200 and one 409, and one enqueue |
| `tests/test_document_processor.py` | `test_processing_records_when_the_read_began` | `process_document` sets the start time when it sets "processing" |
| `tests/test_health.py` (or the existing health tests) | `test_ready_reports_the_worker_heartbeat` | Key present gives "ok"; key absent gives "no heartbeat"; Redis down gives "unavailable"; all return 200 |
| `tests/test_worker.py` | `test_worker_settings_register_expected_jobs_and_limits` (updated) | `job_timeout` follows the setting and `health_check_interval` is 60 |
| `tests/test_main.py` (or nearest) | `test_sweep_loop_survives_an_error_and_stops_on_shutdown` | A raising sweep is logged and the loop carries on; the task is cancelled on shutdown; interval 0 starts nothing |

CI runs the migration round trip (`alembic upgrade head`, downgrade, upgrade).

## The failure-injection run (task 3.1)

Protocol first, committed before the run: `evaluation/worker-failure/README.md` with the scenarios, settings and what counts as a pass, plus `evaluation/worker-failure/compose.failure.yml`.

**Stack.** A disposable Compose project `dvfailure`, built the way `.claude/skills/verify-docvault/compose.verify.yml` keeps the repo's `.env` out of every container, with `api`, `worker`, `db`, `storage`, `redis`, `mailpit` and `ollama`. The only differences from the verify stack:
- `OLLAMA_URL=http://ollama:11434`, with the `ollama` service on a fresh empty volume. No model is downloaded, so every embedding request gets Ollama's real "model not found" error.
- `DOCUMENT_JOB_TIMEOUT_S=60`, `STUCK_GRACE_S=30` and `STUCK_SWEEP_INTERVAL_S=15`, so the run takes minutes instead of hours.

Before the first scenario, probe `api` and `worker` with the key list `stack.mjs` uses (minus `OLLAMA_URL`) and record that every key is blank. Bind ports to 127.0.0.1 only. Never touch `docvault`, `dvdemo`, `dvfriday`, `dvbench`, `dvauth`, `fyp` or the paused `dvsafety` work.

**Data.** Synthetic files only: a one-page bill image, and a scanned PDF with enough pages that Tesseract needs more than 60 seconds on this machine (adjust the page count and record it).

| Id | Break | Expected |
| --- | --- | --- |
| F1 | `docker compose stop worker`, then upload the bill | 201 "pending"; `/health/ready` worker "no heartbeat" within 2 minutes. Start the worker: the document completes. |
| F2 | Same as F1, but leave the worker stopped | The sweeper marks it "failed" after about 90 s; "Try again" works once the worker is back. |
| F3 | Upload the long PDF, then `docker kill` the worker while it is "processing" | No "complete" from the killed run. The document ends "failed" within the cutoff, or "complete" if ARQ runs the job again. Record which, with timestamps. No duplicate chunks (count `doc_chunks` for it). |
| F4 | Upload the long PDF with the worker running | The 60 s timeout cancels the job; the document ends "failed", and the log names it. |
| F5 | `docker compose stop redis`, then upload the bill | Inline processing on the request: 201 with "failed" (Ollama has no model), no HTTP 500, one document row; `/health/ready` cache and worker both "unavailable". |
| F6 | Redis and worker running, upload the bill | "failed" because Ollama returns errors; no empty vector stored (count chunks with an all-zero embedding: 0). Search for a word on the bill still returns a keyword result. |

**Plan correction, 15 December 2026, raised by the builder.** As written, F1 and F2 cannot complete and F6's search cannot match the failed bill: with `OLLAMA_URL` set and no model, every document with text fails, and a failed read saves no text or chunks. The run therefore has two settings phases on the same `dvfailure` stack and volumes:

- **Phase A, `OLLAMA_URL` blank** (as in the verify stack): F1, F2, F3 and F4, so completion is possible.
- **Phase B, `api` and `worker` recreated with `OLLAMA_URL=http://ollama:11434` and no model:** F5 and F6.
- **F6:** in phase A the scenario's fresh account uploads bill 1, which completes. In phase B it uploads bill 2, whose text differs from bill 1's (so no cached vector from phase A is reused): expected "failed" with 0 chunks, and a search for a word on bill 1 still returns a keyword result.
- **F3:** start the worker again after the kill, so ARQ's re-run can be observed. The PDF needs more than 60 seconds, so the re-run also times out and "failed" is the expected end state, whether the sweeper or the timeout gets there first. Record which.

Run each scenario once, in a fresh account. Record in `evaluation/results/<run date>/worker-failure/RUN.md`: commit, settings, each scenario's timeline (status changes with timestamps), the `/health/ready` output, the relevant worker log lines, row counts, failed attempts and deviations. Then tear the stack down, including its volumes.

## Checks

- `backend/`: ruff and pytest with coverage, on a disposable database.
- `verify-docvault` upload and DocBot journeys once (default settings), to confirm normal behaviour is unchanged.
- No UI change, so no visual proof or design review.

## Docs to update

`specs/Repo_Current_State.md` (stuck-document recovery and the worker heartbeat), `evaluation/README.md` (link the run), and the README's environment section for the three new settings.

## Review

This PR has a migration and touches data safety, so it gets `reviewer-deep` depth. Opus builds it as the fallback while Astra is out of quota, so Neon reviews it in a fresh read-only thread, as for PR 1.

## Owner decisions

None needed. Judgement calls, for the record:
- The sweeper runs in the API, not the worker, because it must still work when the worker is down.
- Stuck means the job timeout plus 5 minutes (20 minutes by default). A slow but healthy job finishes or is cancelled before then.
- The run uses Ollama with no model to produce real error responses, instead of downloading a model or faking the server.

## Out of scope

The document page's failed state and retry wording (PR 3), automatic retries, metrics counters, CI with a real worker and Redis, and the AWS worker healthcheck in Terraform.
