"""The library's own rules: stars, folder names and how long a name can be."""

import asyncio

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.dependencies import async_session
from app.main import app
from app.models.base import Category, Document
from app.services.auth_service import create_access_token
from tests.accounts import create_users_and_document, delete_users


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
