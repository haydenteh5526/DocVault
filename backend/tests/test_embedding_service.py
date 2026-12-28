"""Unit tests for embedding provider selection (pure, no network)."""
import httpx
import pytest

from app.config import settings
from app.services import cache, embedding_service


def _reset(monkeypatch, provider="auto", ollama="", gemini=""):
    monkeypatch.setattr(settings, "EMBEDDING_PROVIDER", provider)
    monkeypatch.setattr(settings, "OLLAMA_URL", ollama)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", gemini)


def test_pin_ollama(monkeypatch):
    _reset(monkeypatch, provider="ollama")
    assert embedding_service._select_provider() == "ollama"


def test_pin_gemini(monkeypatch):
    _reset(monkeypatch, provider="gemini")
    assert embedding_service._select_provider() == "gemini"


def test_auto_prefers_ollama(monkeypatch):
    _reset(monkeypatch, provider="auto", ollama="http://ollama:11434", gemini="key")
    assert embedding_service._select_provider() == "ollama"


def test_auto_falls_back_to_gemini(monkeypatch):
    _reset(monkeypatch, provider="auto", ollama="", gemini="key")
    assert embedding_service._select_provider() == "gemini"


def test_auto_none_when_nothing_configured(monkeypatch):
    _reset(monkeypatch, provider="auto", ollama="", gemini="")
    assert embedding_service._select_provider() == "none"


def test_empty_texts_returns_empty():
    assert embedding_service.get_embeddings([]) == []


def _ollama_answers(monkeypatch, response: httpx.Response) -> list[str]:
    """Pin Ollama, make it answer with `response`, and return the list of keys written to the shared cache."""
    _reset(monkeypatch, provider="ollama", ollama="http://ollama.test:11434")
    written: list[str] = []
    monkeypatch.setattr(embedding_service, "_cache", {})
    monkeypatch.setattr(cache, "cache_get", lambda key: None)
    monkeypatch.setattr(cache, "cache_set", lambda key, value, ttl=3600: written.append(key))
    monkeypatch.setattr(httpx, "post", lambda *args, **kwargs: response)
    return written


@pytest.mark.parametrize("status", [404, 500])
def test_ollama_error_response_raises_and_caches_nothing(monkeypatch, status):
    written = _ollama_answers(monkeypatch, httpx.Response(status, json={"error": "model not found"}))
    with pytest.raises(embedding_service.EmbeddingError, match=f"HTTP {status}"):
        embedding_service.get_embeddings(["some text"])
    assert embedding_service._cache == {}
    assert written == []


@pytest.mark.parametrize("body", [{}, {"embedding": None}, {"embedding": []}, {"embedding": "text"}, []])
def test_ollama_response_without_vector_raises(monkeypatch, body):
    written = _ollama_answers(monkeypatch, httpx.Response(200, json=body))
    with pytest.raises(embedding_service.EmbeddingError, match="returned no vector"):
        embedding_service.get_embeddings(["some text"])
    assert embedding_service._cache == {}
    assert written == []


@pytest.mark.parametrize("error", [httpx.ConnectError("refused"), httpx.ReadTimeout("timed out")])
def test_unreachable_ollama_raises_an_embedding_error(monkeypatch, error):
    written = _ollama_answers(monkeypatch, httpx.Response(200))
    calls = []

    def _fail(*args, **kwargs):
        calls.append(kwargs["timeout"])
        raise error

    monkeypatch.setattr(httpx, "post", _fail)
    with pytest.raises(embedding_service.EmbeddingError, match=type(error).__name__):
        embedding_service.get_embedding("some text")
    assert calls == [30]
    assert embedding_service._cache == {}
    assert written == []


def test_ollama_response_that_is_not_json_raises_an_embedding_error(monkeypatch):
    written = _ollama_answers(monkeypatch, httpx.Response(200, text="<html>proxy error</html>"))
    with pytest.raises(embedding_service.EmbeddingError, match="not valid JSON"):
        embedding_service.get_embeddings(["some text"])
    assert embedding_service._cache == {}
    assert written == []


def test_one_retry_for_the_whole_document(monkeypatch):
    written = _ollama_answers(monkeypatch, httpx.Response(200))
    calls = []

    def post(url, *, json, timeout):
        calls.append(json["prompt"])
        if len(calls) != 2:
            raise httpx.ReadTimeout("unavailable")
        return httpx.Response(200, json={"embedding": [0.5]})

    monkeypatch.setattr(httpx, "post", post)
    monkeypatch.setattr("time.sleep", lambda _: None)
    with pytest.raises(embedding_service.EmbeddingError, match="ReadTimeout"):
        embedding_service.get_embeddings(["first", "second"], retry_ollama=True)
    assert calls == ["first", "first", "second"]
    assert not written and not embedding_service._cache
