"""Unit tests for the ARQ worker entry points and runtime settings."""

import os
import subprocess
import sys
from pathlib import Path

import pytest

from app import worker
from app.config import settings
from app.services.routines import RoutineReport


@pytest.mark.asyncio
async def test_process_document_task_delegates_document_id(monkeypatch):
    processed = []

    async def fake_process_document(document_id, *, retry_ollama):
        processed.append((document_id, retry_ollama))

    monkeypatch.setattr(worker, "process_document", fake_process_document)

    await worker.process_document_task({}, "document-123")

    assert processed == [("document-123", True)]


@pytest.mark.asyncio
async def test_warranty_cron_checks_thirty_day_window(monkeypatch):
    windows = []

    async def fake_notify_expiring_warranties(*, days):
        windows.append(days)

    monkeypatch.setattr(worker, "notify_expiring_warranties", fake_notify_expiring_warranties)

    await worker.warranty_expiry_cron({})

    assert windows == [30]


@pytest.mark.asyncio
async def test_bill_check_cron_runs_the_check_for_every_account(monkeypatch):
    calls = []

    class FakeSession:
        async def __aenter__(self):
            return "session"

        async def __aexit__(self, *exc):
            return False

    async def fake_run_bill_check(db, **kwargs):
        calls.append((db, kwargs))
        return RoutineReport(items=[], warranties_ending=[])

    monkeypatch.setattr(worker, "async_session", FakeSession)
    monkeypatch.setattr(worker, "run_bill_check", fake_run_bill_check)

    # Nothing is returned: ARQ would keep a returned report, with bill titles, in Redis.
    assert await worker.bill_check_cron({}) is None

    assert calls == [("session", {})]


def test_worker_settings_register_expected_jobs_and_limits():
    assert worker.WorkerSettings.functions == [worker.process_document_task]
    assert worker.WorkerSettings.max_jobs == 5
    assert worker.WorkerSettings.job_timeout == settings.DOCUMENT_JOB_TIMEOUT_S == 900
    assert worker.WorkerSettings.health_check_interval == 60

    bill_job, warranty_job = worker.WorkerSettings.cron_jobs
    assert bill_job.coroutine is worker.bill_check_cron
    assert (bill_job.hour, bill_job.minute) == (7, 30)
    assert warranty_job.coroutine is worker.warranty_expiry_cron
    assert warranty_job.hour == 8
    assert warranty_job.minute == 0

    redis = worker.WorkerSettings.redis_settings
    assert (redis.host, redis.port, redis.database) == ("redis", 6379, 0)


def test_worker_job_timeout_follows_the_setting():
    script = "from app.worker import WorkerSettings; print(WorkerSettings.job_timeout)"
    result = subprocess.run(
        [sys.executable, "-c", script], cwd=Path(__file__).parents[1], capture_output=True, text=True, timeout=120,
        env={**os.environ, "DOCUMENT_JOB_TIMEOUT_S": "60"},
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.split()[-1] == "60"


def test_worker_logs_each_line_once():
    """Start the way the arq command does: import the settings, then apply ARQ's own log config."""
    script = """
import logging.config
from arq.logs import default_log_config
from arq.utils import import_string
import_string("app.worker.WorkerSettings")
logging.config.dictConfig(default_log_config(verbose=False))
logging.getLogger("worker").info("app line")
logging.getLogger("processor").warning("processor line")
logging.getLogger("arq.worker").info("arq line")
"""
    result = subprocess.run(
        [sys.executable, "-c", script], cwd=Path(__file__).parents[1], capture_output=True, text=True, timeout=120,
    )
    assert result.returncode == 0, result.stderr
    lines = (result.stdout + result.stderr).splitlines()
    assert [line.split(" | ", 1)[1] for line in lines if "app line" in line] == ["INFO    | req=- | worker | app line"]
    assert [line.split(" | ", 1)[-1] for line in lines if "processor line" in line] == [
        "WARNING | req=- | processor | processor line",
    ]
    assert len([line for line in lines if "arq line" in line]) == 1
