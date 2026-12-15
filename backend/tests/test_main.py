"""The API's background sweep for stuck documents."""
import asyncio
import logging

from app import main
from app.config import settings
from app.services import storage_service


def _sweep_tasks() -> list[asyncio.Task]:
    return [task for task in asyncio.all_tasks() if task.get_name() == "stuck-document-sweep"]


async def test_sweep_loop_survives_an_error_and_stops_on_shutdown(monkeypatch, caplog):
    sweeps = 0
    swept_again = asyncio.Event()

    async def _sweep(db):
        nonlocal sweeps
        sweeps += 1
        if sweeps == 1:
            raise RuntimeError("database unavailable")
        swept_again.set()
        return []

    monkeypatch.setattr(storage_service, "ensure_bucket_exists", lambda: None)
    monkeypatch.setattr(main, "mark_stuck_documents_failed", _sweep)
    monkeypatch.setattr(settings, "STUCK_SWEEP_INTERVAL_S", 0.01)

    with caplog.at_level(logging.ERROR, logger="app"):
        async with main.lifespan(main.app):
            (task,) = _sweep_tasks()
            await asyncio.wait_for(swept_again.wait(), timeout=5)
    assert "Stuck-document sweep failed" in caplog.text
    assert task.cancelled()

    monkeypatch.setattr(settings, "STUCK_SWEEP_INTERVAL_S", 0)
    async with main.lifespan(main.app):
        assert _sweep_tasks() == []
