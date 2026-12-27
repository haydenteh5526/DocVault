"""Search: the relevance floor for matches by meaning, and an embedding provider that answers with an error."""
import math

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.dependencies import async_session
from app.main import app
from app.models.base import DocChunk
from app.services import cache, embedding_service
from app.services.auth_service import create_access_token
from app.services.retrieval import SIMILARITY_FLOOR
from tests.accounts import create_users_and_document, delete_users

_TEXT = "Fernhill kettle warranty lasts two years."


def _model_missing(*args, **kwargs):
    return httpx.Response(404, json={"error": "model not found"})


def _unreachable(*args, **kwargs):
    raise httpx.ConnectError("connection refused")


@pytest.mark.parametrize("ollama", [_model_missing, _unreachable])
async def test_search_falls_back_to_keywords_when_embeddings_fail(monkeypatch, ollama):
    monkeypatch.setattr(settings, "EMBEDDING_PROVIDER", "ollama")
    monkeypatch.setattr(settings, "OLLAMA_URL", "http://ollama.test:11434")
    monkeypatch.setattr(embedding_service, "_cache", {})
    monkeypatch.setattr(cache, "cache_get", lambda key: None)
    monkeypatch.setattr(httpx, "post", ollama)

    owner_id, other_id, document_id = await create_users_and_document(raw_text=_TEXT)
    headers = {"Authorization": f"Bearer {create_access_token(owner_id)}"}
    try:
        async with async_session() as db:
            db.add(DocChunk(document_id=document_id, chunk_index=0, chunk_text=_TEXT, embedding=[0.1] * 1536))
            await db.commit()
        transport = ASGITransport(app=app, raise_app_exceptions=False)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            hybrid = await client.get("/api/v1/search", params={"q": "Fernhill kettle"}, headers=headers)
            semantic = await client.get(
                "/api/v1/search", params={"q": "Fernhill kettle", "mode": "semantic"}, headers=headers,
            )
        assert hybrid.status_code == 200
        assert [(r["document_id"], r["match_type"]) for r in hybrid.json()["results"]] == [(str(document_id), "keyword")]
        assert semantic.status_code == 200
        assert semantic.json()["results"] == []
    finally:
        await delete_users(owner_id, other_id)


def _at(similarity: float) -> list[float]:
    """A stored vector with this cosine similarity to the query vector used below."""
    return [similarity, math.sqrt(1 - similarity**2)] + [0.0] * 1534


async def _search(monkeypatch, embedding, q="nonsense words", query=None, mode="hybrid", as_other=False):
    """Results for one stored passage with this embedding, as the owner or as another account."""
    monkeypatch.setattr(embedding_service, "get_embedding", lambda _: query or [1.0] + [0.0] * 1535)
    owner_id, other_id, document_id = await create_users_and_document(raw_text=_TEXT)
    try:
        async with async_session() as db:
            db.add(DocChunk(document_id=document_id, chunk_index=0, chunk_text=_TEXT, embedding=embedding))
            await db.commit()
        headers = {"Authorization": f"Bearer {create_access_token(other_id if as_other else owner_id)}"}
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            response = await client.get("/api/v1/search", params={"q": q, "mode": mode}, headers=headers)
        assert response.status_code == 200
        return [(r["match_type"], r["similarity"]) for r in response.json()["results"]]
    finally:
        await delete_users(owner_id, other_id)


async def test_a_match_by_meaning_below_the_floor_is_left_out(monkeypatch):
    # Close enough that rounding it for the response would give 0.55.
    assert await _search(monkeypatch, _at(SIMILARITY_FLOOR - 0.00001)) == []


async def test_a_match_by_meaning_at_the_floor_is_kept(monkeypatch):
    # The database's arithmetic can land a hair to either side of 0.55 but gives exactly 1 for equal vectors.
    monkeypatch.setattr("app.routers.search.SIMILARITY_FLOOR", 1.0)
    assert await _search(monkeypatch, [1.0] + [0.0] * 1535) == [("semantic", 1.0)]


async def test_a_match_by_meaning_above_the_floor_is_kept(monkeypatch):
    assert await _search(monkeypatch, _at(SIMILARITY_FLOOR + 0.0001)) == [("semantic", 0.5501)]


async def test_a_match_by_words_is_kept_however_low_its_similarity(monkeypatch):
    assert await _search(monkeypatch, _at(0.1), q="kettle warranty") == [("keyword", 1.0)]


@pytest.mark.parametrize(("embedding", "query"), [
    ([0.0] * 1536, None),  # a zero vector: the similarity is not a number
    (None, None),  # a passage with no vector: the similarity is null
    (_at(0.9), [0.0] * 1536),  # no embedding service configured: the query is a zero vector
])
@pytest.mark.parametrize("mode", ["hybrid", "semantic"])
async def test_an_unusable_similarity_is_no_match(monkeypatch, embedding, query, mode):
    assert await _search(monkeypatch, embedding, query=query, mode=mode) == []


async def test_a_match_by_words_survives_without_an_embedding_service(monkeypatch):
    assert await _search(monkeypatch, _at(0.9), q="kettle", query=[0.0] * 1536) == [("keyword", 1.0)]


@pytest.mark.parametrize("q", ["nonsense words", "kettle warranty"])
async def test_another_account_finds_nothing(monkeypatch, q):
    assert await _search(monkeypatch, _at(0.99), q=q, as_other=True) == []
