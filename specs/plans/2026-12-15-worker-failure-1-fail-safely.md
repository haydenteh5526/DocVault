# Plan: worker failure, PR 1 of 3, fail safely (issue #72)

**Status:** approved by the owner on 15 December 2026; built by Opus Medium as the fallback while Astra is out of quota
**Issue:** [#72](https://github.com/haydenteh5526/DocVault/issues/72) (schedule task 3.1)
**Branch:** `fix/worker-failure-safety`, one PR. No migration and no UI change.

## Why

Read-only research on `main` at `2198308` found that a failed or cancelled job can leave a document "processing" forever, Ollama errors are stored as empty vectors, inline failures return HTTP 500, and "Try again" can start a second run of a document that is already being read. This PR makes each of those fail in a visible, recoverable way. PR 2 adds stuck-document recovery, the worker heartbeat and the failure-injection run. PR 3 shows the failed state on the document page.

## Changes

### 1. Cancelled and failed jobs never stay "processing"

File: `backend/app/services/document_processor.py`.

Add a helper and use it in both failure paths of `process_document`:

```python
async def _mark_failed(doc_id: uuid.UUID) -> None:
    """Mark the document failed in a fresh session, but only while it is still marked as being read."""
    async with async_session() as db:
        doc = (await db.execute(select(Document).where(Document.id == doc_id))).scalar_one_or_none()
        if doc and doc.processing_status == "processing":
            doc.processing_status = "failed"
            await db.commit()
```

Replace the current `except Exception:` block with:

```python
        except asyncio.CancelledError:
            # The worker's job timeout or a shutdown. CancelledError is not an Exception, so handle it here.
            logger.warning("Processing of document %s was cancelled (job timeout or worker shutdown)", doc_id)
            await db.rollback()
            await asyncio.shield(_mark_failed(doc_id))
            raise
        except Exception:
            logger.exception("Failed to process document %s", doc_id)
            await db.rollback()
            await _mark_failed(doc_id)
            raise
```

The `== "processing"` guard means a run that loses to a concurrent run cannot turn a finished document back to "failed". If ARQ runs a cancelled job again after a shutdown, the document goes from "failed" back to "processing" and then to "complete" as usual. If `db.rollback()` itself raises during cancellation, the shielded call must still run: put the rollback in its own `try`/`except Exception` inside the cancel branch.

### 2. Ollama errors fail the document

File: `backend/app/services/embedding_service.py`.

- Add `class EmbeddingError(RuntimeError): """An embedding provider answered with an error."""`.
- In `_ollama_embeddings`, raise `EmbeddingError(f"Ollama embeddings returned HTTP {resp.status_code}")` on any non-200 response, and `EmbeddingError("Ollama embeddings returned no vector")` when the response has no `embedding` list. Never append a zero vector there.
- `get_embeddings` already caches only after the provider call returns, so a raised error caches nothing. Keep the existing `provider == "none"` zero-vector fallback unchanged; CI and keyless stacks rely on it.

### 2b. Search and DocBot fall back to keywords when embeddings fail

Plan correction, 15 December 2026, raised by the builder: `get_embedding` is also called by `backend/app/routers/search.py` (the semantic branch) and `backend/app/services/retrieval.py` (DocBot's vector candidates). Neither catches errors, so change 2 alone turns an Ollama error into HTTP 500 for search and Ask, where today they return keyword results.

- In both places, catch `EmbeddingError`, log `"Semantic search unavailable (%s); using keyword results only"` with the exception class name, and skip the vector step. Hybrid search and DocBot then use their keyword candidates; an explicit `mode=semantic` search returns an empty result list with HTTP 200.
- Check that the relevance floor in `retrieval.py` does not drop keyword-only candidates. If it does, stop and report instead of changing the floor.
- Tests: `test_search_falls_back_to_keywords_when_embeddings_fail` in the search tests (hybrid gives 200 with the keyword match; semantic gives 200 and an empty list) and `test_retrieval_uses_keywords_when_embeddings_fail` in the retrieval tests (the keyword passage is returned).

### 3. Inline failures return the saved document

File: `backend/app/routers/documents.py`.

In both `upload_document` and `reprocess_document`, wrap the inline call:

```python
    if not enqueued:
        try:
            await document_processor.process_document(doc.id)
        except Exception:  # noqa: BLE001 - the document is already marked failed; return it instead of a 500
            logger.warning("Inline processing failed for document %s", doc.id)
        await db.refresh(doc)
```

Upload still returns 201 and "Try again" returns 200, both with `processing_status: "failed"`. Add a module logger if the router has none (`get_logger("documents")`).

### 4. "Try again" refuses a document that is already being read

In `reprocess_document`, before resetting the status:

```python
    if doc.processing_status in ("pending", "processing"):
        raise HTTPException(409, {"code": "already_processing", "message": "This document is already being read."})
```

The web app offers "Try again" only on failed documents, so no frontend change is needed. Stuck documents become retryable in PR 2, when the sweeper marks them failed.

### 5. A Redis drop doesn't fail a job

File: `backend/app/services/cache.py`.

Guard the Redis calls in `cache_get` and `cache_set`. On any exception, log `"Redis read failed (%s); using in-memory cache"` or `"Redis write failed (%s); using in-memory cache"` with the exception class name, and fall back to `_memory` for that call. Do not latch `_redis` to `False` on a single failed call.

### 6. Enqueue log names the document

File: `backend/app/services/task_queue.py`. The enqueue-failure warning becomes `"Enqueue failed for document %s (%s); processing inline"` with the id and exception class. No behaviour change.

## Tests (write first)

| File | Test | Proves |
| --- | --- | --- |
| `tests/test_document_processor.py` | `test_cancelled_processing_marks_the_document_failed` | A run cancelled by `asyncio.wait_for` with a slow stubbed OCR ends "failed", not "processing". Uses the real test database. |
| same | `test_a_failed_run_does_not_overwrite_a_completed_document` | `_mark_failed` leaves a "complete" document alone. |
| same | `test_process_document_marks_failure_in_fresh_transaction` | Updated for `_mark_failed`; still ends "failed". |
| `tests/test_embedding_service.py` | `test_ollama_error_response_raises_and_caches_nothing` | 404 and 500 raise `EmbeddingError`; nothing reaches `_cache` or `cache_set`. |
| same | `test_ollama_response_without_vector_raises` | Missing `embedding` raises. |
| `tests/test_cache.py` | `test_cache_falls_back_to_memory_when_redis_read_fails`, `test_cache_falls_back_to_memory_when_redis_write_fails` | A raising Redis client never reaches the caller. |
| `tests/test_document_processing_api.py` (new) | `test_upload_returns_the_failed_document_when_inline_processing_fails` | Enqueue returns False and processing raises: 201, status "failed", exactly one document row for the owner. |
| same | `test_reprocess_returns_the_failed_document_when_inline_processing_fails` | 200 and "failed". |
| same | `test_reprocess_refuses_a_document_that_is_being_read` | "pending" and "processing" both give 409 `already_processing`, and the status is unchanged. |
| same | `test_reprocess_is_owner_scoped` | Another account gets 404 and nothing changes. |

## Checks

- `backend/`: `python -m ruff check app/ tests/` and `python -m pytest tests/ --cov=app --cov-fail-under=65`.
- `verify-docvault`: run the upload journeys once (desktop and phone) to confirm normal uploads still complete. No UI change, so no visual proof or design review.

## Review

This touches data safety, so it gets `reviewer-deep`. If Opus Medium builds it as the fallback while Astra is out of quota, the code review goes to Neon in a fresh read-only thread instead, because the reviewer must not be the model that wrote the code.

## Owner decisions

None needed. Two judgement calls, for the record:
- A cancelled job is marked "failed" even though ARQ may run it again after a shutdown. The status is briefly wrong in that case and corrects itself, which is safer than a document left "processing" forever.
- No automatic retry is added for Ollama errors. The document fails and the owner uses "Try again". PR 2 revisits retries alongside the sweeper.

## Known gaps, for PR 2

- Two "Try again" requests at the same instant can both pass the 409 check, because the check does not lock the row. PR 2 locks the row (`with_for_update()`) in `reprocess_document`.
- A job cancelled during its first commit, before the `try` block, is not marked failed. The PR 2 sweeper covers it.

## Out of scope

The sweeper, the new column and migration, the worker heartbeat and `/health/ready` changes, the failure-injection run (PR 2), the document page's failed state (PR 3), and CI with a real worker.
