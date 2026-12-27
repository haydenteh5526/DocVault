"""Upload and "Try again" when processing runs inline, fails, or is already under way."""
import asyncio
from datetime import datetime

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.dependencies import async_session
from app.main import app
from app.models.base import Document
from app.services import document_processor, storage_service, task_queue
from app.services.auth_service import create_access_token
from tests.accounts import create_users_and_document, delete_users, wait_until_blocked


def _client() -> AsyncClient:
    # An unhandled error comes back as the 500 a browser would see, instead of being raised here.
    return AsyncClient(transport=ASGITransport(app=app, raise_app_exceptions=False), base_url="http://test")


def _auth(user_id) -> dict[str, str]:
    return {"Authorization": f"Bearer {create_access_token(user_id)}"}


async def _status(document_id) -> str:
    async with async_session() as db:
        return (await db.execute(select(Document.processing_status).where(Document.id == document_id))).scalar_one()


@pytest.fixture
def enqueued(monkeypatch) -> list[str]:
    """No queue is available, so the request processes inline. Records each attempt to enqueue."""
    calls: list[str] = []

    async def _no_queue(document_id: str) -> bool:
        calls.append(document_id)
        return False

    monkeypatch.setattr(task_queue, "enqueue_document_processing", _no_queue)
    return calls


@pytest.fixture
def broken_processing(monkeypatch) -> None:
    """Processing really runs, and fails at its first step."""
    def _unavailable(key):
        raise RuntimeError("storage unavailable")

    monkeypatch.setattr(storage_service, "download_file", _unavailable)


async def test_upload_returns_the_failed_document_when_inline_processing_fails(
    monkeypatch, enqueued, broken_processing,
):
    monkeypatch.setattr(storage_service, "upload_file", lambda *args: "users/test/receipt.pdf")
    owner_id, other_id, existing_id = await create_users_and_document()
    try:
        async with _client() as client:
            response = await client.post(
                "/api/v1/documents",
                headers=_auth(owner_id),
                files={"file": ("receipt.pdf", b"%PDF-1.4 synthetic", "application/pdf")},
            )
        assert response.status_code == 201
        assert response.json()["processing_status"] == "failed"
        async with async_session() as db:
            uploaded = (await db.execute(
                select(Document).where(Document.user_id == owner_id, Document.id != existing_id)
            )).scalars().all()
        assert [(str(d.id), d.processing_status) for d in uploaded] == [(response.json()["id"], "failed")]
        assert enqueued == [response.json()["id"]]
    finally:
        await delete_users(owner_id, other_id)


async def test_reprocess_returns_the_failed_document_when_inline_processing_fails(enqueued, broken_processing):
    owner_id, other_id, document_id = await create_users_and_document(processing_status="failed")
    try:
        async with _client() as client:
            response = await client.post(f"/api/v1/documents/{document_id}/reprocess", headers=_auth(owner_id))
        assert response.status_code == 200
        assert response.json()["processing_status"] == "failed"
        assert await _status(document_id) == "failed"
        assert enqueued == [str(document_id)]
    finally:
        await delete_users(owner_id, other_id)


@pytest.fixture(params=["pending", "processing"])
def unmarked_failure(monkeypatch, request) -> None:
    """Processing fails without marking the document: before it starts, or because the marking failed too."""
    async def _fail(document_id):
        async with async_session() as db:
            (await db.get(Document, document_id)).processing_status = request.param
            await db.commit()
        raise RuntimeError("database unavailable")

    monkeypatch.setattr(document_processor, "process_document", _fail)


async def test_upload_marks_the_document_failed_when_processing_could_not(monkeypatch, enqueued, unmarked_failure):
    monkeypatch.setattr(storage_service, "upload_file", lambda *args: "users/test/receipt.pdf")
    owner_id, other_id, _ = await create_users_and_document()
    try:
        async with _client() as client:
            response = await client.post(
                "/api/v1/documents",
                headers=_auth(owner_id),
                files={"file": ("receipt.pdf", b"%PDF-1.4 synthetic", "application/pdf")},
            )
        assert response.status_code == 201
        assert response.json()["processing_status"] == "failed"
        assert await _status(response.json()["id"]) == "failed"
    finally:
        await delete_users(owner_id, other_id)


async def test_reprocess_stays_retryable_when_processing_could_not_mark_the_failure(enqueued, unmarked_failure):
    owner_id, other_id, document_id = await create_users_and_document(processing_status="failed")
    try:
        async with _client() as client:
            url = f"/api/v1/documents/{document_id}/reprocess"
            responses = [await client.post(url, headers=_auth(owner_id)) for _ in range(2)]
        assert [(r.status_code, r.json().get("processing_status")) for r in responses] == [(200, "failed")] * 2
        assert await _status(document_id) == "failed"
    finally:
        await delete_users(owner_id, other_id)


@pytest.mark.parametrize("status", ["pending", "processing"])
async def test_reprocess_refuses_a_document_that_is_being_read(monkeypatch, enqueued, status):
    processed = []

    async def _record(document_id):
        processed.append(document_id)

    monkeypatch.setattr(document_processor, "process_document", _record)
    owner_id, other_id, document_id = await create_users_and_document(processing_status=status)
    try:
        async with _client() as client:
            response = await client.post(f"/api/v1/documents/{document_id}/reprocess", headers=_auth(owner_id))
        assert response.status_code == 409
        assert response.json()["detail"] == {
            "code": "already_processing", "message": "This document is already being read.",
        }
        assert await _status(document_id) == status
        assert enqueued == processed == []
    finally:
        await delete_users(owner_id, other_id)


async def test_reprocess_is_owner_scoped(enqueued):
    owner_id, other_id, document_id = await create_users_and_document(processing_status="failed")
    try:
        async with _client() as client:
            response = await client.post(f"/api/v1/documents/{document_id}/reprocess", headers=_auth(other_id))
        assert response.status_code == 404
        assert await _status(document_id) == "failed"
        assert enqueued == []
    finally:
        await delete_users(owner_id, other_id)


async def _started_at(document_id) -> datetime | None:
    async with async_session() as db:
        return (await db.execute(
            select(Document.processing_started_at).where(Document.id == document_id)
        )).scalar_one()


async def test_upload_and_retry_record_when_the_read_began(monkeypatch):
    async def _queued(document_id):
        return True

    monkeypatch.setattr(task_queue, "enqueue_document_processing", _queued)
    monkeypatch.setattr(storage_service, "upload_file", lambda *args: "users/test/receipt.pdf")
    owner_id, other_id, failed_id = await create_users_and_document(processing_status="failed")
    try:
        before = datetime.utcnow()
        async with _client() as client:
            upload = await client.post(
                "/api/v1/documents",
                headers=_auth(owner_id),
                files={"file": ("receipt.pdf", b"%PDF-1.4 synthetic", "application/pdf")},
            )
            retry = await client.post(f"/api/v1/documents/{failed_id}/reprocess", headers=_auth(owner_id))
        after = datetime.utcnow()
        assert (upload.status_code, retry.status_code) == (201, 200)
        for response in (upload, retry):
            assert response.json()["processing_status"] == "pending"
            assert "processing_started_at" not in response.json()
            assert before <= await _started_at(response.json()["id"]) <= after
    finally:
        await delete_users(owner_id, other_id)


async def test_two_retries_at_once_start_one_read(monkeypatch):
    queued = []

    async def _queued(document_id):
        queued.append(document_id)
        return True

    monkeypatch.setattr(task_queue, "enqueue_document_processing", _queued)
    owner_id, other_id, document_id = await create_users_and_document(processing_status="failed")
    try:
        async with _client() as client, async_session() as locker:
            # Hold the row so both requests are under way before either can decide.
            await locker.execute(select(Document).where(Document.id == document_id).with_for_update())
            url = f"/api/v1/documents/{document_id}/reprocess"
            retries = [asyncio.create_task(client.post(url, headers=_auth(owner_id))) for _ in range(2)]
            assert await wait_until_blocked(asyncio.gather(*retries), locker, sessions=2)
            await locker.rollback()
            responses = await asyncio.gather(*retries)
        assert sorted(r.status_code for r in responses) == [200, 409]
        assert queued == [str(document_id)]
    finally:
        await delete_users(owner_id, other_id)


PDF = b"%PDF-1.4 synthetic"


@pytest.mark.parametrize(
    ("name", "content", "content_type", "status", "detail"),
    [
        ("bill.pdf", PDF.ljust(20 * 1024 * 1024 + 1), "application/pdf", 413, "Too large. The limit is 20 MB."),
        ("moving.gif", b"GIF89a", "image/gif", 400, "Not supported. Use PDF, JPEG, PNG or WebP."),
        ("fake.png", b"plain text", "image/png", 400, "Not supported. Use PDF, JPEG, PNG or WebP."),
        ("bill.pdf", PDF, "text/plain", 400, "Not supported. Use PDF, JPEG, PNG or WebP."),
        ("empty.pdf", b"", "application/pdf", 400, "This file is empty."),
    ],
)
async def test_a_refused_file_says_why_and_is_not_stored(monkeypatch, name, content, content_type, status, detail):
    def _never(*args):
        raise AssertionError("a refused file must not be stored")

    monkeypatch.setattr(storage_service, "upload_file", _never)
    owner_id, other_id, existing_id = await create_users_and_document()
    try:
        async with _client() as client:
            response = await client.post(
                "/api/v1/documents", headers=_auth(owner_id), files={"file": (name, content, content_type)},
            )
        assert (response.status_code, response.json()["detail"]) == (status, detail)
        async with async_session() as db:
            assert (await db.execute(select(Document.id).where(Document.user_id == owner_id))).scalars().all() == [existing_id]
    finally:
        await delete_users(owner_id, other_id)


async def test_a_file_of_exactly_20_mb_with_the_wrong_extension_is_accepted(monkeypatch, enqueued, broken_processing):
    stored = []
    monkeypatch.setattr(storage_service, "upload_file", lambda *args: stored.append(args) or "users/test/scan.pdf")
    owner_id, other_id, _ = await create_users_and_document()
    try:
        async with _client() as client:
            response = await client.post(
                "/api/v1/documents", headers=_auth(owner_id),
                files={"file": ("scan.dat", PDF.ljust(20 * 1024 * 1024), "application/pdf")},
            )
        assert response.status_code == 201
        # The file is stored under the extension of what it is, so the page can tell a PDF from an image.
        assert [args[2:] for args in stored] == [("upload.pdf", "application/pdf")]
    finally:
        await delete_users(owner_id, other_id)


async def test_the_document_page_gets_a_link_that_downloads_under_the_title():
    owner_id, other_id, document_id = await create_users_and_document(raw_text="Some text")
    try:
        async with _client() as client:
            detail = (await client.get(f"/api/v1/documents/{document_id}", headers=_auth(owner_id))).json()
            other = await client.get(f"/api/v1/documents/{document_id}", headers=_auth(other_id))
        assert "filename%3D%22Owner%20only.pdf%22" in detail["download_url"]
        assert "content-disposition" not in detail["image_url"]
        assert other.status_code == 404
    finally:
        await delete_users(owner_id, other_id)
