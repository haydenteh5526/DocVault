"""The library's own rules: stars, folder names and how long a name can be."""

import asyncio
import uuid

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.dependencies import async_session
from app.main import app
from app.models.base import Category, Document, Tag, User, document_tags
from app.services import storage_service, task_queue
from app.services.auth_service import create_access_token
from tests.accounts import create_users_and_document, delete_users, wait_until_blocked


def _client(user_id) -> AsyncClient:
    # An unhandled error comes back as the 500 a browser would see, instead of being raised here.
    return AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=False), base_url="http://test/api/v1",
        headers={"Authorization": f"Bearer {create_access_token(user_id)}"},
    )


@pytest.fixture
async def accounts():
    """An owner with one document, and another account."""
    owner_id, other_id, document_id = await create_users_and_document()
    yield owner_id, other_id, document_id
    await delete_users(owner_id, other_id)


async def _document(document_id) -> Document:
    async with async_session() as db:
        return (await db.execute(select(Document).where(Document.id == document_id))).scalar_one()


async def test_a_star_is_set_to_the_state_sent_however_often(accounts):
    owner_id, other_id, document_id = accounts
    url = f"/documents/{document_id}/favourite"
    async with _client(owner_id) as owner, _client(other_id) as other:
        for state in (True, True, False, False, True):
            response = await owner.post(url, json={"is_favourite": state})
            assert (response.status_code, response.json()) == (200, {"is_favourite": state})
            assert (await _document(document_id)).is_favourite is state
        assert (await other.post(url, json={"is_favourite": False})).status_code == 404
        assert (await owner.post(url, json={})).status_code == 422
        assert (await owner.post(url, json={"is_favourite": None})).status_code == 422
    assert (await _document(document_id)).is_favourite is True


async def test_a_star_without_a_state_still_switches(accounts):
    owner_id, _, document_id = accounts
    async with _client(owner_id) as owner:
        states = [(await owner.post(f"/documents/{document_id}/favourite")).json()["is_favourite"] for _ in range(3)]
    assert states == [True, False, True]


TAKEN = {"code": "folder_exists", "message": "You already have a folder with that name."}


async def _folders(client) -> list[str]:
    return sorted(folder["name"] for folder in (await client.get("/categories")).json())


async def test_two_folders_cannot_share_a_name(accounts):
    owner_id, other_id, _ = accounts
    async with _client(owner_id) as owner, _client(other_id) as other:
        bills = (await owner.post("/categories", json={"name": "  Bills "})).json()
        assert bills["name"] == "Bills"
        gas = (await owner.post("/categories", json={"name": "Gas"})).json()
        for name in ("Bills", "bills", " BILLS  "):
            for response in (
                await owner.post("/categories", json={"name": name}),
                await owner.patch(f"/categories/{gas['id']}", json={"name": name}),
            ):
                assert (response.status_code, response.json()["detail"]) == (409, TAKEN)
        # A folder can change the case of its own name.
        renamed = await owner.patch(f"/categories/{bills['id']}", json={"name": "BILLS"})
        assert (renamed.status_code, renamed.json()["name"]) == (200, "BILLS")
        assert await _folders(owner) == ["BILLS", "Gas"]
        # Another account's folders do not count, and cannot be renamed.
        assert (await other.post("/categories", json={"name": "Bills"})).status_code == 201
        assert (await other.patch(f"/categories/{gas['id']}", json={"name": "Mine"})).status_code == 404


async def test_a_folder_needs_a_name(accounts):
    async with _client(accounts[0]) as owner:
        assert (await owner.post("/categories", json={"name": "   "})).status_code == 422
        assert await _folders(owner) == []


async def test_folders_that_already_share_a_name_stay(accounts):
    owner_id, _, _ = accounts
    async with async_session() as db:
        db.add_all([Category(user_id=owner_id, name="Bills"), Category(user_id=owner_id, name="bills ")])
        await db.commit()
    async with _client(owner_id) as owner:
        first, second = sorted((await owner.get("/categories")).json(), key=lambda folder: folder["name"])
        # Saving one without a change is not a new clash. A new folder with the name is.
        assert (await owner.patch(f"/categories/{first['id']}", json={"name": first["name"]})).status_code == 200
        assert (await owner.post("/categories", json={"name": "Bills"})).status_code == 409
        assert (await owner.patch(f"/categories/{second['id']}", json={"name": "Old bills"})).status_code == 200
        assert await _folders(owner) == ["Bills", "Old bills"]


async def test_the_same_folder_made_twice_at_once_is_made_once(accounts):
    async with _client(accounts[0]) as owner:
        responses = await asyncio.gather(*(owner.post("/categories", json={"name": "Bills"}) for _ in range(4)))
        assert sorted(response.status_code for response in responses) == [201, 409, 409, 409]
        assert await _folders(owner) == ["Bills"]


async def test_deleting_a_folder_keeps_its_documents(accounts):
    owner_id, other_id, document_id = accounts
    async with _client(owner_id) as owner, _client(other_id) as other:
        folder = (await owner.post("/categories", json={"name": "Bills"})).json()
        await owner.patch(f"/documents/{document_id}", json={"category_id": folder["id"]})
        await other.delete(f"/categories/{folder['id']}")
        assert await _folders(owner) == ["Bills"]
        assert (await owner.delete(f"/categories/{folder['id']}")).status_code == 204
        assert await _folders(owner) == []
    assert (await _document(document_id)).category_id is None


@pytest.mark.parametrize("letter", ["a", "\U0001f525"])
@pytest.mark.parametrize(
    ("what", "limit"), [("title", 255), ("new folder", 100), ("folder", 100), ("tag", 50), ("new chat", 255), ("chat", 255)],
)
async def test_a_name_is_saved_at_its_limit_and_refused_one_over(accounts, what, limit, letter):
    owner_id, _, document_id = accounts
    async with _client(owner_id) as owner:
        folder = (await owner.post("/categories", json={"name": "Folder"})).json()
        chat = (await owner.post("/conversations", json={})).json()
        method, url, field = {
            "title": ("PATCH", f"/documents/{document_id}", "title"),
            "new folder": ("POST", "/categories", "name"),
            "folder": ("PATCH", f"/categories/{folder['id']}", "name"),
            "tag": ("POST", "/tags", "name"),
            "new chat": ("POST", "/conversations", "title"),
            "chat": ("PATCH", f"/conversations/{chat['id']}", "title"),
        }[what]
        over = await owner.request(method, url, json={field: letter * (limit + 1)})
        # Spaces around a name are not kept, so they do not count.
        fits = await owner.request(method, url, json={field: f" {letter * limit} "})
    assert over.status_code == 422
    assert over.json()["detail"][0]["msg"] == f"Value error, Use {limit} characters or fewer."
    assert (fits.status_code, fits.json()[field]) == (201 if method == "POST" else 200, letter * limit)


@pytest.mark.parametrize(
    ("filename", "title"),
    [
        ("a" * 251 + ".pdf", "a" * 251 + ".pdf"),
        ("a" * 252 + ".pdf", "a" * 251 + ".pdf"),
        ("a" * 400 + ".PDF", "a" * 251 + ".PDF"),
        # What follows the last dot is not always an extension.
        ("a. " + "b" * 400, "a. " + "b" * 252),
    ],
    ids=["fits", "one over", "far over", "no extension"],
)
async def test_a_long_file_name_is_shortened_and_keeps_its_extension(monkeypatch, accounts, filename, title):
    async def _queued(document_id: str) -> bool:
        return True

    monkeypatch.setattr(task_queue, "enqueue_document_processing", _queued)
    monkeypatch.setattr(storage_service, "upload_file", lambda *args: "users/test/upload.pdf")
    file = {"file": (filename, b"%PDF-1.4 synthetic", "application/pdf")}
    async with _client(accounts[0]) as owner:
        response = await owner.post("/documents", files=file)
        named = await owner.post("/documents", files=file, data={"title": "t" * 256})
    assert (response.status_code, response.json()["title"]) == (201, title)
    assert named.status_code == 422


async def test_a_rename_waits_for_the_one_before_it_and_sees_its_name(accounts):
    """Folder A becomes B, and a new folder takes the name A. Renaming the first to "a" must not then slip through."""
    owner_id = accounts[0]
    async with _client(owner_id) as owner:
        folder = (await owner.post("/categories", json={"name": "Bills"})).json()
        async with async_session() as first:
            await first.execute(select(User.id).where(User.id == owner_id).with_for_update(key_share=True))
            late = asyncio.create_task(owner.patch(f"/categories/{folder['id']}", json={"name": "BILLS"}))
            assert await wait_until_blocked(late, first), "a case-only rename must wait too"
            (await first.get(Category, uuid.UUID(folder["id"]))).name = "Energy"
            first.add(Category(user_id=owner_id, name="Bills"))
            await first.commit()
        response = await late
        assert (response.status_code, response.json()["detail"]) == (409, TAKEN)
        assert await _folders(owner) == ["Bills", "Energy"]


async def test_the_same_tag_made_at_once_is_one_tag(accounts, monkeypatch):
    async with _client(accounts[0]) as owner:
        responses = await asyncio.gather(*(owner.post("/tags", json={"name": "Rent"}) for _ in range(6)))
        assert {response.status_code for response in responses} == {201}
        assert len({response.json()["id"] for response in responses}) == 1
        assert [tag["name"] for tag in (await owner.get("/tags")).json()] == ["Rent"]


async def test_a_tag_added_by_another_request_first_is_returned(accounts):
    owner_id = accounts[0]
    async with _client(owner_id) as owner, async_session() as first:
        first.add(Tag(user_id=owner_id, name="Rent"))
        await first.flush()
        late = asyncio.create_task(owner.post("/tags", json={"name": "Rent"}))
        assert await wait_until_blocked(late, first)
        await first.commit()
        response = await late
        assert response.status_code == 201
        assert [tag["id"] for tag in (await owner.get("/tags")).json()] == [response.json()["id"]]


async def test_a_tag_attached_by_another_request_first_is_attached_once(accounts):
    owner_id, _, document_id = accounts
    async with _client(owner_id) as owner, async_session() as first:
        tag = (await owner.post("/tags", json={"name": "Rent"})).json()
        await first.execute(document_tags.insert().values(document_id=document_id, tag_id=uuid.UUID(tag["id"])))
        late = asyncio.create_task(owner.put(f"/tags/documents/{document_id}/tags/{tag['id']}"))
        assert await wait_until_blocked(late, first)
        await first.commit()
        assert (await late).status_code == 204
        assert (await owner.put(f"/tags/documents/{document_id}/tags/{tag['id']}")).status_code == 204
        assert [t["name"] for t in (await owner.get(f"/documents/{document_id}")).json()["tags"]] == ["Rent"]
