"""ARQ worker — runs heavy document processing off the request path.

Start with:  arq app.worker.WorkerSettings
"""
import logging

from arq import cron
from arq.connections import RedisSettings

from app.config import settings
from app.dependencies import async_session
from app.logging_config import configure_logging, get_logger
from app.services.document_processor import process_document
from app.services.routines import run_bill_check
from app.services.warranty_notifications import notify_expiring_warranties

configure_logging()
# The arq command gives the "arq" logger its own handler; without this its lines would print twice.
logging.getLogger("arq").propagate = False

logger = get_logger("worker")


async def process_document_task(ctx: dict, document_id: str) -> None:
    logger.info("Worker picked up document %s", document_id)
    await process_document(document_id, retry_ollama=True)


async def warranty_expiry_cron(ctx: dict) -> None:
    logger.info("Running daily warranty-expiry check")
    await notify_expiring_warranties(days=30)


async def bill_check_cron(ctx: dict) -> None:
    logger.info("Running DocBot's daily bill check")
    async with async_session() as db:
        await run_bill_check(db)  # logs how many reminders it proposed and skipped


class WorkerSettings:
    functions = [process_document_task]
    cron_jobs = [
        cron(bill_check_cron, hour=7, minute=30),  # daily at 07:30
        cron(warranty_expiry_cron, hour=8, minute=0),  # daily at 08:00
    ]
    redis_settings = RedisSettings.from_dsn(settings.REDIS_URL or "redis://redis:6379/0")
    max_jobs = 5
    job_timeout = settings.DOCUMENT_JOB_TIMEOUT_S
    health_check_interval = 60  # seconds; /health/ready and the container healthcheck read this heartbeat
