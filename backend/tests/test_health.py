"""The readiness probe's worker check."""
import pytest
import redis
from arq.constants import default_queue_name, health_check_key_suffix
from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.main import app
from app.services import storage_service


class _Storage:
    def head_bucket(self, **kwargs):
        return {}


class _Redis:
    def __init__(self, keys=(), error=None):
        self.keys = keys
        self.error = error

    def ping(self):
        if self.error:
            raise self.error
        return True

    def exists(self, key):
        if self.error:
            raise self.error
        return int(key in self.keys)

    def close(self):
        pass


async def _ready():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        return await client.get("/health/ready")


@pytest.mark.parametrize(
    ("client", "expected"),
    [
        (_Redis(keys={default_queue_name + health_check_key_suffix}), "ok"),
        (_Redis(), "no heartbeat"),
        (_Redis(error=redis.ConnectionError("down")), "unavailable: ConnectionError"),
    ],
    ids=["heartbeat", "no-heartbeat", "redis-down"],
)
async def test_ready_reports_the_worker_heartbeat(monkeypatch, client, expected):
    monkeypatch.setattr(storage_service, "get_s3_client", _Storage)
    monkeypatch.setattr(settings, "REDIS_URL", "redis://redis:6379/0")
    monkeypatch.setattr(redis, "from_url", lambda *args, **kwargs: client)
    response = await _ready()
    assert response.status_code == 200
    assert response.json()["status"] == "ready"
    assert response.json()["checks"]["worker"] == expected


async def test_ready_reports_inline_processing_without_redis(monkeypatch):
    monkeypatch.setattr(storage_service, "get_s3_client", _Storage)
    monkeypatch.setattr(settings, "REDIS_URL", "")
    response = await _ready()
    assert response.status_code == 200
    assert response.json()["checks"]["worker"] == "inline"
