"""The CSV export opens as text in a spreadsheet; the JSON export keeps every value as it is."""
import csv
import io

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import update

from app.dependencies import async_session
from app.main import app
from app.models.base import Document
from app.services.auth_service import create_access_token
from tests.accounts import create_users_and_document, delete_users


async def _export(fmt: str, **values):
    owner_id, other_id, document_id = await create_users_and_document()
    try:
        async with async_session() as db:
            await db.execute(update(Document).where(Document.id == document_id).values(**values))
            await db.commit()
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.get(
                "/api/v1/documents/export", params={"format": fmt},
                headers={"Authorization": f"Bearer {create_access_token(owner_id)}"},
            )
        assert response.status_code == 200
        return response
    finally:
        await delete_users(owner_id, other_id)


async def _row(**values) -> dict:
    [row] = csv.DictReader(io.StringIO((await _export("csv", **values)).text, newline=""))
    return row


@pytest.mark.parametrize("start", [
    "=", "+", "-", "@", "\t", "\r", "\n", "\r\n",
    # Some spreadsheets drop spaces before they read a cell: plain, several, non-breaking and full-width.
    " =", "   +", " -", " @", " \t =", "\u00a0=", "\u3000=", " \u00a0\u3000@",
    # The full-width forms, which OWASP lists as risky in some language settings.
    "\uff1d", "\uff0b", "\uff0d", "\uff20", " \uff1d", "\u3000\uff0b",
])
async def test_text_that_a_spreadsheet_could_run_starts_with_an_apostrophe(start):
    text = f'{start}1+1,"x"'
    row = await _row(title=text, brand=text, model=text, document_type=text)
    assert [row[name] for name in ("title", "brand", "model", "document_type")] == [f"'{text}"] * 4


async def test_ordinary_text_and_numbers_are_unchanged():
    row = await _row(title="Gas = heat, 2-in-1", brand="O'Brien", model=None, document_type="Bill", file_size=1200)
    assert (row["title"], row["brand"], row["model"], row["document_type"], row["file_size"]) == (
        "Gas = heat, 2-in-1", "O'Brien", "", "Bill", "1200",
    )


@pytest.mark.parametrize("text", [" Gas bill", "\u00a0Gas bill", "\u3000Gas = heat", "  2-in-1", "   "])
async def test_ordinary_text_with_a_leading_space_is_unchanged(text):
    row = await _row(title=text, brand=text)
    assert (row["title"], row["brand"]) == (text, text)


async def test_the_json_export_keeps_the_text_as_it_is():
    [document] = (await _export("json", title="=1+1", brand="@x")).json()["documents"]
    assert (document["title"], document["brand"]) == ("=1+1", "@x")
