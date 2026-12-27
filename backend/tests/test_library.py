"""The library's own rules: stars, folder names and how long a name can be."""

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.dependencies import async_session
from app.main import app
from app.models.base import Document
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
