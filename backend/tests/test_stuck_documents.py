"""Documents left pending or processing by a dead worker are marked failed, so the owner can try again."""
import uuid
from datetime import datetime, timedelta

from sqlalchemy import select

from app.config import settings
from app.dependencies import async_session
from app.models.base import Document
from app.services import document_processor, storage_service
from app.services.stuck_documents import mark_stuck_documents_failed
from tests.accounts import create_users_and_document, delete_users

NOW = datetime(2026, 12, 15, 12, 0, 0)
CUTOFF = NOW - timedelta(seconds=settings.DOCUMENT_JOB_TIMEOUT_S + settings.STUCK_GRACE_S)
STALE = CUTOFF - timedelta(seconds=1)
RECENT = CUTOFF + timedelta(seconds=1)


async def _add(owner_id, *rows: tuple[str, datetime | None]) -> list[uuid.UUID]:
    async with async_session() as db:
        documents = [
            Document(
                user_id=owner_id, title=status, s3_key_original="users/test/bill.pdf",
                processing_status=status, processing_started_at=started_at,
            )
            for status, started_at in rows
        ]
        db.add_all(documents)
        await db.commit()
        return [document.id for document in documents]


async def _statuses(ids) -> list[str]:
    async with async_session() as db:
        rows = (await db.execute(select(Document.id, Document.processing_status).where(Document.id.in_(ids)))).all()
    found = dict(rows)
    return [found[document_id] for document_id in ids]


async def _sweep() -> list[uuid.UUID]:
    async with async_session() as db:
        return await mark_stuck_documents_failed(db, now=NOW)


async def test_stale_pending_and_processing_documents_are_marked_failed():
    owner_id, other_id, _ = await create_users_and_document()
    try:
        ids = await _add(owner_id, ("pending", STALE), ("processing", STALE))
        assert set(ids) <= set(await _sweep())
        assert await _statuses(ids) == ["failed", "failed"]
    finally:
        await delete_users(owner_id, other_id)


async def test_recent_finished_and_unstarted_documents_are_left_alone():
    owner_id, other_id, _ = await create_users_and_document()
    rows = [
        ("pending", RECENT), ("processing", RECENT), ("complete", STALE), ("failed", STALE),
        ("pending", None), ("processing", None),
    ]
    try:
        ids = await _add(owner_id, *rows)
        assert not set(ids) & set(await _sweep())
        assert await _statuses(ids) == [status for status, _ in rows]
    finally:
        await delete_users(owner_id, other_id)


async def test_a_job_that_runs_after_the_sweep_still_completes(monkeypatch):
    monkeypatch.setattr(storage_service, "download_file", lambda key: (b"%PDF-1.4 synthetic", "application/pdf"))
    monkeypatch.setattr(document_processor.ocr_service, "extract_text", lambda *args: "")
    owner_id, other_id, _ = await create_users_and_document()
    try:
        ids = await _add(owner_id, ("pending", STALE))
        await _sweep()
        assert await _statuses(ids) == ["failed"]
        await document_processor.process_document(ids[0])
        assert await _statuses(ids) == ["complete"]
    finally:
        await delete_users(owner_id, other_id)
