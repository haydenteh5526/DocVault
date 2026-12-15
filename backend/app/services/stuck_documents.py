"""Mark documents whose read never finished as failed, so the owner can try again.

A worker that is down, killed or restarted can leave a document "pending" or "processing" for good.
"""
import uuid
from datetime import datetime, timedelta

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.logging_config import get_logger
from app.models.base import Document

logger = get_logger("stuck_documents")


async def mark_stuck_documents_failed(db: AsyncSession, now: datetime | None = None) -> list[uuid.UUID]:
    """Mark documents pending or processing for longer than the job timeout plus grace as failed. Returns their ids.

    One conditional statement, so several API processes can run it at once. A document whose job is still
    queued corrects itself: the worker moves it back to "processing" when it picks the job up.
    """
    cutoff = (now or datetime.utcnow()) - timedelta(seconds=settings.DOCUMENT_JOB_TIMEOUT_S + settings.STUCK_GRACE_S)
    result = await db.execute(
        update(Document)
        .where(Document.processing_status.in_(("pending", "processing")), Document.processing_started_at < cutoff)
        .values(processing_status="failed")
        .returning(Document.id)
        .execution_options(synchronize_session=False)
    )
    ids = list(result.scalars().all())
    await db.commit()
    if ids:
        logger.warning("Marked %d stuck document(s) failed: %s", len(ids), ", ".join(str(i) for i in ids))
    return ids
