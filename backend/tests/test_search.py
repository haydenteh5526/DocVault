"""Search when the embedding provider answers with an error."""
import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.dependencies import async_session
from app.main import app
from app.models.base import DocChunk
from app.services import cache, embedding_service
from app.services.auth_service import create_access_token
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
