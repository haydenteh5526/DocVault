"""One file is stored once however often it is sent, and a document leaves the library only when its files are gone."""
import asyncio
import logging
import uuid

import pytest
from botocore.exceptions import (
    ConnectionClosedError,
    ConnectTimeoutError,
    EndpointConnectionError,
    ReadTimeoutError,
)
from sqlalchemy import select

from app.dependencies import async_session
from app.models.base import Document
from app.services import storage_service, task_queue
from tests.accounts import create_users_and_document, delete_users
from tests.test_library import _client

PDF = b"%PDF-1.4 synthetic"


class Storage:
    """The object store: what is in it, and which removals fail."""

    def __init__(self):
        self.objects: list[str] = []
        self.removed: list[str] = []
        self.broken: set[str] = set()

    def upload_file(self, file_bytes, user_id, filename, content_type):
        key = f"users/{user_id}/{uuid.uuid4()}.pdf"
        self.objects.append(key)
        return key

    def delete_file(self, key):
        if key in self.broken:
            raise RuntimeError("storage unavailable")
        self.removed.append(key)
        if key in self.objects:
            self.objects.remove(key)


@pytest.fixture
def storage(monkeypatch) -> Storage:
    async def _queued(document_id: str) -> bool:
        return True

    store = Storage()
    monkeypatch.setattr(storage_service, "upload_file", store.upload_file)
    monkeypatch.setattr(storage_service, "delete_file", store.delete_file)
    monkeypatch.setattr(task_queue, "enqueue_document_processing", _queued)
    return store


@pytest.fixture
async def accounts():
    owner_id, other_id, document_id = await create_users_and_document()
    yield owner_id, other_id, document_id
    await delete_users(owner_id, other_id)


async def _send(client, upload_id=None):
    return await client.post(
        "/documents", files={"file": ("bill.pdf", PDF, "application/pdf")},
        data={} if upload_id is None else {"upload_id": str(upload_id)},
    )


async def _ids(user_id) -> set[str]:
    async with async_session() as db:
        return {str(i) for i in (await db.execute(select(Document.id).where(Document.user_id == user_id))).scalars()}


async def test_a_file_sent_again_after_a_lost_answer_is_stored_once(storage, accounts):
    owner_id, _, existing = accounts
    upload_id = uuid.uuid4()
    async with _client(owner_id) as owner:
        first, again = await _send(owner, upload_id), await _send(owner, upload_id)
        assert (first.status_code, again.status_code) == (201, 200)
        assert first.json()["id"] == again.json()["id"]
        assert len(storage.objects) == 1
        # Another file, and a client that sends no id, are each stored as their own document.
        others = [await _send(owner, uuid.uuid4()), await _send(owner), await _send(owner)]
    ids = {first.json()["id"], *(other.json()["id"] for other in others)}
    assert len(ids) == 4
    assert await _ids(owner_id) == ids | {str(existing)}


async def test_two_owners_never_share_an_upload(storage, accounts):
    owner_id, other_id, _ = accounts
    upload_id = uuid.uuid4()
    async with _client(owner_id) as owner, _client(other_id) as other:
        mine, theirs = await _send(owner, upload_id), await _send(other, upload_id)
        assert (mine.status_code, theirs.status_code) == (201, 201)
        assert mine.json()["id"] != theirs.json()["id"]
        assert (await other.get(f"/documents/{mine.json()['id']}")).status_code == 404


async def test_the_same_file_sent_twice_at_once_keeps_one_document_and_one_object(storage, accounts, monkeypatch):
    # Both requests get past the first look before either saves.
    both_storing = asyncio.Barrier(2)
    loop = asyncio.get_running_loop()
    upload = storage.upload_file

    def _together(*args):
        asyncio.run_coroutine_threadsafe(both_storing.wait(), loop).result(10)
        return upload(*args)

    monkeypatch.setattr(storage_service, "upload_file", _together)
    upload_id = uuid.uuid4()
    async with _client(accounts[0]) as owner:
        one, two = await asyncio.gather(_send(owner, upload_id), _send(owner, upload_id))
    assert sorted([one.status_code, two.status_code]) == [200, 201]
    assert one.json()["id"] == two.json()["id"]
    assert len(storage.objects) == 1 and len(storage.removed) == 1
    async with async_session() as db:
        kept = (await db.execute(select(Document.s3_key_original).where(Document.id == uuid.UUID(one.json()["id"])))).scalar_one()
    assert storage.objects == [kept]


async def test_a_deleted_upload_can_be_sent_again(storage, accounts):
    upload_id = uuid.uuid4()
    async with _client(accounts[0]) as owner:
        first = await _send(owner, upload_id)
        assert (await owner.delete(f"/documents/{first.json()['id']}")).status_code == 204
        assert (await _send(owner, upload_id)).status_code == 201


async def test_an_upload_id_must_be_an_id(storage, accounts):
    async with _client(accounts[0]) as owner:
        assert (await _send(owner, "mine")).status_code == 422
    assert storage.objects == []


async def test_a_jpeg_called_a_png_is_stored_and_downloaded_as_a_jpeg(storage, accounts, monkeypatch):
    import io

    from PIL import Image

    stored = []

    def _upload(file_bytes, user_id, filename, content_type):
        stored.append((filename, content_type))
        return f"users/{user_id}/{filename}"

    monkeypatch.setattr(storage_service, "upload_file", _upload)
    jpeg = io.BytesIO()
    Image.new("RGB", (8, 8), "white").save(jpeg, format="JPEG")
    async with _client(accounts[0]) as owner:
        sent = await owner.post("/documents", files={"file": ("photo.png", jpeg.getvalue(), "image/png")})
        assert sent.status_code == 201
        detail = (await owner.get(f"/documents/{sent.json()['id']}")).json()
    assert stored == [("upload.jpg", "image/jpeg")]
    assert "photo.jpg" in detail["download_url"]


async def _documents(user_id, *names) -> dict[str, uuid.UUID]:
    async with async_session() as db:
        docs = {
            name: Document(user_id=user_id, title=name, processing_status="complete",
                           s3_key_original=f"{name}.pdf", s3_key_thumbnail=f"{name}.thumb")
            for name in names
        }
        db.add_all(docs.values())
        await db.commit()
        return {name: doc.id for name, doc in docs.items()}


@pytest.mark.parametrize("broken", ["Secret two.pdf", "Secret two.thumb"])
async def test_a_storage_failure_keeps_only_that_document(storage, accounts, caplog, broken):
    owner_id, other_id, theirs = accounts
    docs = await _documents(owner_id, "Secret one", "Secret two", "Secret three")
    storage.broken = {broken}
    body = {"document_ids": [str(i) for i in docs.values()]}
    async with _client(owner_id) as owner:
        with caplog.at_level(logging.WARNING):
            response = await owner.post("/documents/bulk/delete", json=body)
        assert response.status_code == 503
        assert response.json()["detail"] == {
            "code": "delete_incomplete", "message": "Some documents couldn't be deleted. Try again.",
        }
        assert await _ids(owner_id) == {str(docs["Secret two"]), str(theirs)}
        assert "Secret two.pdf" not in storage.removed or broken.endswith("thumb")
        assert str(docs["Secret two"]) in caplog.text
        assert "Secret" not in caplog.text and "@example.com" not in caplog.text

        # Trying again finishes it, though some of its files have already gone.
        storage.broken = set()
        assert (await owner.post("/documents/bulk/delete", json=body)).status_code == 204
        assert await _ids(owner_id) == {str(theirs)}


async def test_every_document_is_tried_when_all_fail(storage, accounts):
    owner_id, _, theirs = accounts
    docs = await _documents(owner_id, "one", "two", "three")
    storage.broken = {"one.pdf", "two.pdf", "three.pdf"}
    tried = []
    remove = storage.delete_file
    storage_service.delete_file = lambda key: tried.append(key) or remove(key)  # the fixture puts the real one back
    async with _client(owner_id) as owner:
        response = await owner.post("/documents/bulk/delete", json={"document_ids": [str(i) for i in docs.values()]})
    assert response.status_code == 503
    assert sorted(tried) == ["one.pdf", "three.pdf", "two.pdf"]
    assert await _ids(owner_id) == {str(theirs), *(str(i) for i in docs.values())}


@pytest.mark.parametrize("error", [
    EndpointConnectionError(endpoint_url="http://storage"),
    ConnectTimeoutError(endpoint_url="http://storage"),
    ReadTimeoutError(endpoint_url="http://storage"),
    ConnectionClosedError(endpoint_url="http://storage"),
], ids=lambda error: type(error).__name__)
async def test_an_unreachable_storage_is_tried_once_and_the_rest_stay(storage, accounts, monkeypatch, error):
    owner_id, _, theirs = accounts
    docs = await _documents(owner_id, "one", "two", "three")
    body = {"document_ids": [str(i) for i in docs.values()]}
    tried = []

    def _goes_down_after_the_first(key):
        tried.append(key)
        if len(tried) > 2:  # the first document's file and thumbnail
            raise error

    monkeypatch.setattr(storage_service, "delete_file", _goes_down_after_the_first)
    async with _client(owner_id) as owner:
        response = await owner.post("/documents/bulk/delete", json=body)
        assert response.status_code == 503
        assert response.json()["detail"]["code"] == "delete_incomplete"
        assert len(tried) == 3
        # The one already deleted is gone. The one that failed and the one never tried are still listed.
        left = await _ids(owner_id) - {str(theirs)}
        assert left == {str(i) for name, i in docs.items() if f"{name}.pdf" != tried[0]}
        monkeypatch.setattr(storage_service, "delete_file", storage.delete_file)
        assert (await owner.post("/documents/bulk/delete", json=body)).status_code == 204
        assert await _ids(owner_id) == {str(theirs)}


async def test_a_bulk_delete_never_touches_another_account(storage, accounts):
    owner_id, other_id, _ = accounts
    docs = await _documents(owner_id, "one")
    async with _client(other_id) as other:
        assert (await other.post("/documents/bulk/delete", json={"document_ids": [str(docs["one"])]})).status_code == 204
    assert str(docs["one"]) in await _ids(owner_id)
    assert storage.removed == []


async def test_one_document_stays_when_its_file_cannot_be_removed(storage, accounts):
    owner_id = accounts[0]
    docs = await _documents(owner_id, "one")
    storage.broken = {"one.pdf"}
    async with _client(owner_id) as owner:
        assert (await owner.delete(f"/documents/{docs['one']}")).status_code == 500
        assert str(docs["one"]) in await _ids(owner_id)
        storage.broken = set()
        assert (await owner.delete(f"/documents/{docs['one']}")).status_code == 204
    assert str(docs["one"]) not in await _ids(owner_id)


async def test_a_slow_storage_does_not_hold_up_other_requests(storage, accounts, monkeypatch):
    import threading

    release = threading.Event()
    monkeypatch.setattr(storage_service, "delete_file", lambda key: release.wait(10))
    owner_id = accounts[0]
    docs = await _documents(owner_id, "one")
    async with _client(owner_id) as owner:
        slow = asyncio.create_task(owner.post("/documents/bulk/delete", json={"document_ids": [str(docs["one"])]}))
        await asyncio.sleep(0.1)
        listed = await asyncio.wait_for(owner.get("/categories"), 5)
        assert listed.status_code == 200 and not slow.done()
        release.set()
        assert (await slow).status_code == 204
