"""One file is stored once however often it is sent, and a document leaves the library only when its files are gone."""
import asyncio
import uuid

import pytest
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
