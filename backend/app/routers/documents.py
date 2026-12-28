import asyncio
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, Form, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel
from sqlalchemy import delete as sa_delete
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.dependencies import get_current_user_id, get_db
from app.logging_config import get_logger
from app.models.base import Document, DocumentVersion
from app.rate_limit import limiter
from app.schemas.bill_split import BillSplitOut, BillSplitPreview, BillSplitRequest, BillSplitSave
from app.schemas.document import (
    BillConfirmation,
    BillRevisionOut,
    DocumentDetailOut,
    DocumentList,
    DocumentOut,
    DocumentUpdate,
    FavouriteIn,
)
from app.schemas.names import DocumentTitle, title_from_file_name
from app.schemas.reminder import ReminderApproval, ReminderProposalOut, ReminderProposalRequest
from app.services import (
    document_processor,
    storage_service,
    task_queue,
)
from app.services.bill_review import extract_bill_review
from app.services.bill_revisions import BillReviewConflict, latest_revision, save_revision
from app.services.bill_split import BillSplitConflict, BillSplitInputError, latest_split, preview_split, save_split
from app.services.key_dates import reviews_bills
from app.services.readable_text import has_text
from app.services.reminders import (
    ReminderConflict,
    ReminderNotFound,
    approve_proposal,
    cancel_proposal,
    list_proposals,
    propose_reminder,
)

logger = get_logger("documents")

router = APIRouter()


class BulkDeleteRequest(BaseModel):
    document_ids: list[uuid.UUID]


class BulkCategoriseRequest(BaseModel):
    document_ids: list[uuid.UUID]
    category_id: uuid.UUID | None = None


# The page keeps the same types, limit and words in frontend/src/lib/uploadRules.ts. Its test compares them.
UPLOAD_EXTENSIONS = {"application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
MAX_FILE_SIZE_MB = 20
MAX_FILE_SIZE = MAX_FILE_SIZE_MB * 1024 * 1024
TOO_LARGE = f"Too large. The limit is {MAX_FILE_SIZE_MB} MB."
NOT_SUPPORTED = "Not supported. Use PDF, JPEG, PNG or WebP."
EMPTY = "This file is empty."


def _validate_file_content(file_bytes: bytes, content_type: str) -> str:
    """Check the real content and return the type it is, which can differ from the declared one for an image.

    The client-supplied `content_type` is trivially spoofable, so we inspect the
    real content: PDFs must start with the %PDF magic number, and images must be
    one of the accepted types and decodable by Pillow. Rejects mismatched or
    corrupt uploads with 400.
    """
    if not file_bytes:
        raise HTTPException(400, EMPTY)

    if content_type == "application/pdf":
        if not file_bytes.startswith(b"%PDF"):
            raise HTTPException(400, NOT_SUPPORTED)
        return content_type

    # Remaining allowed types are images — confirm Pillow can decode them.
    import io as _io

    from PIL import Image

    try:
        with Image.open(_io.BytesIO(file_bytes), formats=("JPEG", "PNG", "WEBP")) as img:
            img.verify()
            # Pillow calls a camera JPEG that holds a second picture "MPO".
            return "image/jpeg" if img.format == "MPO" else f"image/{img.format.lower()}"
    except Exception:  # noqa: BLE001
        raise HTTPException(400, NOT_SUPPORTED) from None


async def _process_inline(doc: Document, db: AsyncSession) -> None:
    """Process in the request. A failure leaves the document marked failed, so the caller returns it, not a 500."""
    try:
        await document_processor.process_document(doc.id)
    except Exception:  # noqa: BLE001
        logger.warning("Inline processing failed for document %s", doc.id)
        # Processing normally marks the failure itself. If it could not, no worker will pick the document up
        # and "Try again" would be refused, so mark it here.
        await db.execute(
            update(Document)
            .where(Document.id == doc.id, Document.processing_status.in_(("pending", "processing")))
            .values(processing_status="failed")
        )
        await db.commit()
    await db.refresh(doc)


@router.post("", response_model=DocumentOut, status_code=201)
async def upload_document(
    file: UploadFile,
    response: Response,
    title: DocumentTitle | None = Form(None),
    upload_id: uuid.UUID | None = Form(None),
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """Store a file. Sent again with the same `upload_id`, it returns the document stored the first time."""
    if file.content_type not in UPLOAD_EXTENSIONS:
        raise HTTPException(400, NOT_SUPPORTED)

    # The answer to an earlier try can be lost after the file was stored. The owner is part of the id, so no two
    # accounts can meet on one, whatever they send.
    document_id = uuid.uuid5(user_id, str(upload_id)) if upload_id else uuid.uuid4()
    if upload_id and (stored := await _find_doc(document_id, user_id, db)):
        response.status_code = 200
        return _to_response(stored)

    file_bytes = await file.read()
    if len(file_bytes) > MAX_FILE_SIZE:
        raise HTTPException(413, TOO_LARGE)

    # Defence in depth: validate the actual bytes, not just the declared type.
    content_type = _validate_file_content(file_bytes, file.content_type)

    # Stored as what the file is, whatever its name or the browser says: the page tells a PDF by it.
    s3_key = await asyncio.to_thread(
        storage_service.upload_file, file_bytes, str(user_id), f"upload.{UPLOAD_EXTENSIONS[content_type]}", content_type
    )

    # Create the document immediately in a pending state; heavy work (OCR, AI,
    # embeddings) runs in the background worker — or inline if no queue is available.
    doc = Document(
        id=document_id,
        user_id=user_id,
        title=title or title_from_file_name(file.filename or "Untitled"),
        s3_key_original=s3_key,
        file_size=len(file_bytes),
        processing_status="pending",
        processing_started_at=datetime.utcnow(),
    )
    db.add(doc)
    try:
        await db.commit()
    except IntegrityError:
        # Another try of this file was saved first. Only the copy stored here goes.
        await db.rollback()
        try:
            await asyncio.to_thread(storage_service.delete_file, s3_key)
        except Exception as exc:  # noqa: BLE001
            logger.warning("Could not remove a second copy of document %s (%s)", document_id, type(exc).__name__)
        stored = await _find_doc(document_id, user_id, db)
        if stored is None:
            raise
        response.status_code = 200
        return _to_response(stored)
    await db.refresh(doc)

    enqueued = await task_queue.enqueue_document_processing(str(doc.id))
    if not enqueued:
        # No worker/Redis — process inline so behaviour matches the original flow
        await _process_inline(doc, db)

    return _to_response(doc)


@router.get("", response_model=DocumentList)
async def list_documents(
    skip: int = 0,
    limit: int = 20,
    brand: str | None = None,
    document_type: str | None = None,
    q: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    query = select(Document).where(Document.user_id == user_id).options(selectinload(Document.tags))
    if brand:
        query = query.where(Document.brand == brand)
    if document_type:
        query = query.where(Document.document_type == document_type)
    if q:
        query = query.where(Document.title.ilike(f"%{q}%"))
    if date_from:
        query = query.where(Document.created_at >= date_from)
    if date_to:
        query = query.where(Document.created_at <= date_to)
    query = query.order_by(Document.created_at.desc()).offset(skip).limit(limit)
    result = await db.execute(query)
    docs = result.scalars().all()

    count_query = select(func.count()).select_from(Document).where(Document.user_id == user_id)
    if brand:
        count_query = count_query.where(Document.brand == brand)
    if document_type:
        count_query = count_query.where(Document.document_type == document_type)
    if q:
        count_query = count_query.where(Document.title.ilike(f"%{q}%"))
    total = (await db.execute(count_query)).scalar() or 0

    return DocumentList(
        documents=[_to_response(d) for d in docs],
        total=total,
    )


# The signs that start a formula, and their full-width forms, which OWASP lists too.
_FORMULA_SIGNS = tuple("=+-@\uff1d\uff0b\uff0d\uff20")


def _spreadsheet_text(value: str | None) -> str:
    """Text that a spreadsheet shows as text: a leading apostrophe stops it from being read as a formula."""
    if not value:
        return ""
    # Some spreadsheets drop spaces before they read a cell. lstrip also removes non-breaking and full-width ones.
    risky = value[0] in "\t\r\n" or value.lstrip().startswith(_FORMULA_SIGNS)
    return f"'{value}" if risky else value


@router.get("/export")
async def export_documents(
    fmt: str = Query("json", alias="format", pattern="^(json|csv)$"),
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """Export all of the user's documents so their data isn't locked in.

    - ``format=json`` (default): full export including metadata + extracted text.
    - ``format=csv``: spreadsheet-friendly list of metadata (no extracted text).

    Both download as a file attachment.
    """
    import csv
    import io
    import json
    from datetime import timezone

    result = await db.execute(
        select(Document).where(Document.user_id == user_id).order_by(Document.created_at.desc())
    )
    docs = result.scalars().all()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")

    if fmt == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([
            "title", "brand", "model", "document_type", "file_size",
            "page_count", "processing_status", "is_favourite", "created_at",
        ])
        for d in docs:
            writer.writerow([
                _spreadsheet_text(d.title), _spreadsheet_text(d.brand),
                _spreadsheet_text(d.model), _spreadsheet_text(d.document_type),
                d.file_size or "", d.page_count or "", d.processing_status or "",
                d.is_favourite, d.created_at.isoformat() if d.created_at else "",
            ])
        return Response(
            content=buf.getvalue(),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="docvault-export-{stamp}.csv"'},
        )

    payload = {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "count": len(docs),
        "documents": [
            {
                "id": str(d.id),
                "title": d.title,
                "brand": d.brand,
                "model": d.model,
                "document_type": d.document_type,
                "summary": d.summary,
                "raw_text": d.raw_text,
                "file_size": d.file_size,
                "page_count": d.page_count,
                "processing_status": d.processing_status,
                "is_favourite": d.is_favourite,
                "created_at": d.created_at.isoformat() if d.created_at else None,
            }
            for d in docs
        ],
    }
    return Response(
        content=json.dumps(payload, indent=2),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="docvault-export-{stamp}.json"'},
    )


@router.get("/{document_id}", response_model=DocumentDetailOut)
async def get_document(document_id: uuid.UUID, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    doc = await _get_doc_or_404(document_id, user_id, db)
    # Track last accessed
    doc.updated_at = datetime.utcnow()
    await db.commit()
    # The same rule as the overview and DocBot, so all three agree on which documents are bills to confirm.
    # A confirmed bill keeps its review whatever its kind became, so it stays editable.
    confirmed = await latest_revision(db, doc.id)
    reviewed = doc.processing_status == "complete" and (reviews_bills(doc.document_type) or confirmed is not None)
    review = extract_bill_review(doc.raw_text, confirmed=confirmed is not None) if reviewed else None
    split = await latest_split(db, doc.id)
    proposals = await list_proposals(db, doc.id)
    return DocumentDetailOut(
        **_to_response(doc).model_dump(),
        download_url=storage_service.get_presigned_url(
            doc.s3_key_original, download_as=storage_service.download_name(doc.title, doc.s3_key_original)
        ),
        bill_review=review,
        confirmed_bill=confirmed,
        bill_split=split,
        reminder_proposals=proposals,
    )


@router.post("/{document_id}/bill-revisions", response_model=BillRevisionOut, status_code=201)
async def confirm_bill_revision(
    document_id: uuid.UUID,
    confirmation: BillConfirmation,
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """Save the owner's explicitly confirmed bill values as a new revision."""
    doc = await _get_doc_or_404(document_id, user_id, db)
    try:
        return await save_revision(db, doc, confirmation)
    except BillReviewConflict as exc:
        raise HTTPException(409, {"code": exc.code, "message": exc.message})


@router.post("/{document_id}/bill-splits/preview", response_model=BillSplitPreview)
async def preview_bill_split(
    document_id: uuid.UUID,
    request: BillSplitRequest,
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """Calculate the requested split of the confirmed amount without saving anything."""
    doc = await _get_doc_or_404(document_id, user_id, db)
    try:
        return await preview_split(db, doc, user_id, request)
    except BillSplitInputError as exc:
        raise HTTPException(422, {"code": exc.code, "message": str(exc)})
    except BillSplitConflict as exc:
        raise HTTPException(409, {"code": exc.code, "message": exc.message})


@router.post("/{document_id}/bill-splits", response_model=BillSplitOut, status_code=201)
async def save_bill_split(
    document_id: uuid.UUID,
    request: BillSplitSave,
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """Save the split the owner reviewed, bound to the confirmed revision it used."""
    doc = await _get_doc_or_404(document_id, user_id, db)
    try:
        return await save_split(db, doc, user_id, request)
    except BillSplitInputError as exc:
        raise HTTPException(422, {"code": exc.code, "message": str(exc)})
    except BillSplitConflict as exc:
        raise HTTPException(409, {"code": exc.code, "message": exc.message})


@router.post("/{document_id}/reminder-proposals", response_model=ReminderProposalOut, status_code=201)
async def create_reminder_proposal(
    document_id: uuid.UUID,
    request: ReminderProposalRequest,
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """Store a pending reminder built from the confirmed bill; nothing is saved until the owner approves."""
    doc = await _get_doc_or_404(document_id, user_id, db)
    try:
        return await propose_reminder(db, doc, user_id, request, source="owner")
    except ReminderConflict as exc:
        raise HTTPException(409, {"code": exc.code, "message": exc.message})


@router.post("/{document_id}/reminder-proposals/{proposal_id}/approve", response_model=ReminderProposalOut)
async def approve_reminder_proposal(
    document_id: uuid.UUID,
    proposal_id: uuid.UUID,
    approval: ReminderApproval,
    response: Response,
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """Save the reminder the owner reviewed, once. A repeat returns the recorded outcome with 200."""
    doc = await _get_doc_or_404(document_id, user_id, db)
    try:
        out, saved_now = await approve_proposal(db, doc, user_id, proposal_id, approval)
    except ReminderNotFound:
        raise HTTPException(404, "Reminder proposal not found")
    except ReminderConflict as exc:
        raise HTTPException(409, {"code": exc.code, "message": exc.message})
    response.status_code = 201 if saved_now else 200
    return out


@router.post("/{document_id}/reminder-proposals/{proposal_id}/cancel", response_model=ReminderProposalOut)
async def cancel_reminder_proposal(
    document_id: uuid.UUID,
    proposal_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """Cancel a pending proposal. Cancelling twice returns the same outcome."""
    doc = await _get_doc_or_404(document_id, user_id, db)
    try:
        return await cancel_proposal(db, doc, user_id, proposal_id)
    except ReminderNotFound:
        raise HTTPException(404, "Reminder proposal not found")
    except ReminderConflict as exc:
        raise HTTPException(409, {"code": exc.code, "message": exc.message})


@router.patch("/{document_id}", response_model=DocumentOut)
async def update_document(
    document_id: uuid.UUID,
    update: DocumentUpdate,
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    doc = await _get_doc_or_404(document_id, user_id, db)
    changes = update.model_dump(exclude_unset=True)
    if changes.get("title") is None:
        changes.pop("title", None)  # a null title means "not changing"; the column is NOT NULL

    # Snapshot the previous text as a version whenever raw_text is changed
    if "raw_text" in changes and changes["raw_text"] != doc.raw_text and doc.raw_text is not None:
        await _snapshot_version(doc.id, doc.raw_text, db)

    for field, value in changes.items():
        setattr(doc, field, value)
    await db.commit()
    await db.refresh(doc)
    return _to_response(doc)


async def _snapshot_version(document_id: uuid.UUID, raw_text: str, db: AsyncSession) -> None:
    """Persist the given text as the next version number for a document."""
    last = await db.execute(
        select(func.max(DocumentVersion.version_number)).where(DocumentVersion.document_id == document_id)
    )
    next_num = (last.scalar() or 0) + 1
    db.add(DocumentVersion(document_id=document_id, raw_text=raw_text, version_number=next_num))


@router.get("/{document_id}/versions")
async def list_versions(document_id: uuid.UUID, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    await _get_doc_or_404(document_id, user_id, db)
    result = await db.execute(
        select(DocumentVersion)
        .where(DocumentVersion.document_id == document_id)
        .order_by(DocumentVersion.version_number.desc())
    )
    versions = result.scalars().all()
    return [
        {
            "id": str(v.id),
            "version_number": v.version_number,
            "created_at": v.created_at.isoformat() if v.created_at else None,
            "preview": (v.raw_text or "")[:200],
            "char_count": len(v.raw_text or ""),
        }
        for v in versions
    ]


@router.post("/{document_id}/versions/{version_id}/restore", response_model=DocumentOut)
async def restore_version(document_id: uuid.UUID, version_id: uuid.UUID, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    doc = await _get_doc_or_404(document_id, user_id, db)
    result = await db.execute(
        select(DocumentVersion).where(DocumentVersion.id == version_id, DocumentVersion.document_id == document_id)
    )
    version = result.scalar_one_or_none()
    if not version:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Version not found."})
    # Snapshot current text before restoring, so the restore is itself reversible
    if doc.raw_text is not None:
        await _snapshot_version(doc.id, doc.raw_text, db)
    doc.raw_text = version.raw_text
    await db.commit()
    await db.refresh(doc)
    return _to_response(doc)


@router.post("/{document_id}/reprocess", response_model=DocumentOut)
async def reprocess_document(document_id: uuid.UUID, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    # Lock the row: of two requests at once, the second waits, then sees "pending" and is refused.
    doc = (await db.execute(
        select(Document)
        .where(Document.id == document_id, Document.user_id == user_id)
        .options(selectinload(Document.tags))
        .with_for_update()
    )).scalar_one_or_none()
    if not doc:
        raise HTTPException(404, "Document not found")
    if doc.processing_status in ("pending", "processing"):
        raise HTTPException(409, {"code": "already_processing", "message": "This document is already being read."})
    doc.processing_status = "pending"
    doc.processing_started_at = datetime.utcnow()
    await db.commit()
    # The database sets updated_at on an update, so load it before the response reads it.
    await db.refresh(doc, ["updated_at"])

    enqueued = await task_queue.enqueue_document_processing(str(doc.id))
    if not enqueued:
        await _process_inline(doc, db)

    return _to_response(doc)


@router.post("/{document_id}/refresh-details", response_model=DocumentOut)
@limiter.limit("30/hour")
async def refresh_document_details(
    request: Request,
    document_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """Read the title, kind, summary and warranty again from the stored text, keeping what the owner set."""
    doc = await _get_doc_or_404(document_id, user_id, db)
    if doc.processing_status != "complete":
        raise HTTPException(409, {"code": "not_ready", "message": "This document is still being read."})
    # End this session's read transaction so the refresh's row lock is not waiting on it.
    await db.commit()
    await document_processor.refresh_details(doc.id)
    # Reload through the owner-scoped query so the response carries fresh fields and tags.
    db.expire_all()
    doc = await _get_doc_or_404(document_id, user_id, db)
    return _to_response(doc)


async def _delete_with_files(document_id: uuid.UUID, keys: tuple[str | None, ...], db: AsyncSession) -> None:
    """Remove a document's files, then its row.

    Files go first on purpose. A row whose files are gone can be deleted again, but a file whose row is gone would be
    kept after the owner was told it was deleted.
    """
    for key in filter(None, keys):
        await asyncio.to_thread(storage_service.delete_file, key)
    await db.execute(sa_delete(Document).where(Document.id == document_id))
    await db.commit()


@router.delete("/{document_id}", status_code=204)
async def delete_document(document_id: uuid.UUID, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    doc = await _get_doc_or_404(document_id, user_id, db)
    await _delete_with_files(doc.id, (doc.s3_key_original, doc.s3_key_thumbnail), db)


@router.post("/bulk/delete", status_code=204)
async def bulk_delete(req: BulkDeleteRequest, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    result = await db.execute(
        select(Document.id, Document.s3_key_original, Document.s3_key_thumbnail)
        .where(Document.id.in_(req.document_ids), Document.user_id == user_id)
    )
    failed = False
    for document_id, *keys in result.all():
        try:
            await _delete_with_files(document_id, tuple(keys), db)
        except Exception as exc:  # noqa: BLE001 - one document that can't be deleted must not keep the others
            await db.rollback()
            logger.warning("Could not delete document %s (%s)", document_id, type(exc).__name__)
            failed = True
            # Every other file would wait just as long, so the rest stay listed for another try.
            if isinstance(exc, storage_service.UNREACHABLE):
                break
    if failed:
        raise HTTPException(503, {
            "code": "delete_incomplete", "message": "Some documents couldn't be deleted. Try again.",
        })


@router.post("/bulk/categorise")
async def bulk_categorise(req: BulkCategoriseRequest, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    result = await db.execute(select(Document).where(Document.id.in_(req.document_ids), Document.user_id == user_id))
    docs = result.scalars().all()
    for doc in docs:
        doc.category_id = req.category_id
    await db.commit()
    return {"updated": len(docs)}


@router.get("/{document_id}/share")
async def share_document(document_id: uuid.UUID, expires_hours: int = 24, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    """Generate a time-limited shareable link to view the document."""
    doc = await _get_doc_or_404(document_id, user_id, db)
    expires = min(max(expires_hours, 1), 168) * 3600  # 1h–7d
    url = storage_service.get_presigned_url(doc.s3_key_original, expires_in=expires)
    return {"share_url": url, "expires_in_hours": expires // 3600}


@router.post("/{document_id}/favourite")
async def set_favourite(document_id: uuid.UUID, wanted: FavouriteIn | None = None, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    """Set the star to the state sent. Without one it switches, for clients from before the state was sent."""
    doc = await _get_doc_or_404(document_id, user_id, db)
    doc.is_favourite = wanted.is_favourite if wanted else not doc.is_favourite
    await db.commit()
    return {"is_favourite": doc.is_favourite}


@router.get("/{document_id}/similar")
async def find_similar_documents(document_id: uuid.UUID, limit: int = 5, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    """Find documents semantically similar to the given document using embeddings."""
    from sqlalchemy import text

    from app.models.base import DocChunk

    await _get_doc_or_404(document_id, user_id, db)

    # Get the average embedding of this document's chunks
    chunks = (await db.execute(select(DocChunk).where(DocChunk.document_id == document_id))).scalars().all()
    if not chunks or not chunks[0].embedding:
        return {"similar": []}

    # Use the first chunk's embedding as the query vector (most representative)
    embedding = chunks[0].embedding
    embedding_str = "[" + ",".join(str(x) for x in embedding) + "]"

    result = await db.execute(
        text("""
            SELECT DISTINCT ON (d.id) d.id, d.title, d.brand, d.document_type,
                   1 - (dc.embedding <=> cast(:embedding as vector)) as similarity
            FROM doc_chunks dc
            JOIN documents d ON d.id = dc.document_id
            WHERE d.user_id = cast(:user_id as uuid)
              AND d.id != cast(:doc_id as uuid)
            ORDER BY d.id, dc.embedding <=> cast(:embedding as vector)
        """),
        {"embedding": embedding_str, "user_id": str(user_id), "doc_id": str(document_id)},
    )
    rows = result.fetchall()
    # Sort by similarity descending and take top N
    sorted_rows = sorted(rows, key=lambda r: r.similarity if r.similarity == r.similarity else 0, reverse=True)[:limit]

    return {
        "similar": [
            {
                "id": str(r.id),
                "title": r.title,
                "brand": r.brand,
                "document_type": r.document_type,
                "similarity": round(r.similarity, 4) if r.similarity == r.similarity else 0.0,
            }
            for r in sorted_rows
            if r.similarity and r.similarity > 0.3  # Only show reasonably similar docs
        ]
    }



async def _find_doc(document_id: uuid.UUID, user_id: uuid.UUID, db: AsyncSession) -> Document | None:
    query = select(Document).where(Document.id == document_id, Document.user_id == user_id).options(selectinload(Document.tags))
    return (await db.execute(query)).scalar_one_or_none()


async def _get_doc_or_404(document_id: uuid.UUID, user_id: uuid.UUID, db: AsyncSession) -> Document:
    doc = await _find_doc(document_id, user_id, db)
    if not doc:
        raise HTTPException(404, "Document not found")
    return doc


def _to_response(doc: Document) -> DocumentOut:
    image_url = storage_service.get_presigned_url(doc.s3_key_original)
    return DocumentOut(
        id=doc.id,
        title=doc.title,
        brand=doc.brand,
        model=doc.model,
        document_type=doc.document_type,
        category_id=doc.category_id,
        raw_text=doc.raw_text,
        has_text=has_text(doc.raw_text),
        summary=doc.summary,
        file_size=doc.file_size,
        page_count=doc.page_count,
        ocr_confidence=doc.ocr_confidence,
        image_url=image_url,
        processing_status=doc.processing_status,
        is_favourite=doc.is_favourite,
        tags=_safe_tags(doc),
        created_at=doc.created_at,
        updated_at=doc.updated_at,
    )


def _safe_tags(doc: Document) -> list[dict]:
    """Return serialised tags, tolerating an unloaded relationship (e.g. fresh upload)."""
    from sqlalchemy import inspect as sa_inspect
    if "tags" in sa_inspect(doc).unloaded:
        return []
    return [{"id": t.id, "name": t.name, "color": t.color} for t in doc.tags]
