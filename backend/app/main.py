import asyncio
from contextlib import asynccontextmanager

from arq.constants import default_queue_name, health_check_key_suffix
from fastapi import FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded
from sqlalchemy import text

from app.config import _INSECURE_JWT_SECRETS, settings
from app.dependencies import async_session
from app.logging_config import configure_logging, get_logger, new_request_id, request_id_var
from app.rate_limit import limiter
from app.routers import (
    ai,
    auth,
    categories,
    conversations,
    documents,
    household,
    housemates,
    notifications,
    overview,
    routines,
    search,
    tags,
    warranties,
)
from app.services.locking import DocumentGoneError
from app.services.stuck_documents import mark_stuck_documents_failed

configure_logging()
logger = get_logger("app")


async def _sweep_stuck_documents() -> None:
    """Look for stuck documents every STUCK_SWEEP_INTERVAL_S seconds.

    Runs in the API rather than the worker, so it still runs when the worker is down.
    """
    while True:
        await asyncio.sleep(settings.STUCK_SWEEP_INTERVAL_S)
        try:
            async with async_session() as db:
                await mark_stuck_documents_failed(db)
        except Exception:  # noqa: BLE001 - one failed sweep must not end the loop
            logger.exception("Stuck-document sweep failed")


@asynccontextmanager
async def lifespan(app: FastAPI):
    from app.services.storage_service import ensure_bucket_exists

    if settings.JWT_SECRET in _INSECURE_JWT_SECRETS:
        logger.warning(
            "JWT_SECRET is set to the insecure default. Set a strong random "
            "JWT_SECRET in the environment before deploying to production."
        )
    from app.services.embedding_service import _select_provider
    logger.info("Embedding provider: %s (EMBEDDING_PROVIDER=%s)", _select_provider(), settings.EMBEDDING_PROVIDER)
    try:
        ensure_bucket_exists()
        logger.info("Storage bucket ready")
    except Exception as e:  # noqa: BLE001
        logger.error("Failed to ensure bucket: %s", e)

    sweep = None
    if settings.STUCK_SWEEP_INTERVAL_S > 0:
        sweep = asyncio.create_task(_sweep_stuck_documents(), name="stuck-document-sweep")
    try:
        yield
    finally:
        if sweep:
            sweep.cancel()
            await asyncio.gather(sweep, return_exceptions=True)


app = FastAPI(
    title="DocVault API",
    version="0.1.0",
    lifespan=lifespan,
)

app.state.limiter = limiter


@app.middleware("http")
async def request_id_middleware(request: Request, call_next):
    import time

    from app.metrics import REQUEST_COUNT, REQUEST_LATENCY
    rid = request.headers.get("X-Request-ID") or new_request_id()
    request_id_var.set(rid)
    logger.info("%s %s", request.method, request.url.path)
    start = time.perf_counter()
    response = await call_next(request)
    elapsed = time.perf_counter() - start
    # Use route template where possible to avoid high-cardinality paths
    path = request.scope.get("route").path if request.scope.get("route") else request.url.path
    REQUEST_COUNT.labels(request.method, path, response.status_code).inc()
    REQUEST_LATENCY.labels(request.method, path).observe(elapsed)
    response.headers["X-Request-ID"] = rid
    return response


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    """Attach hardening headers to every response.

    CSP is intentionally omitted so the Swagger UI at /docs keeps working; the
    headers below are safe for a JSON API and a same-origin SPA. HSTS only takes
    effect over HTTPS (ignored on plain HTTP), so it's harmless locally.
    """
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "geolocation=(), microphone=(), camera=()")
    response.headers.setdefault(
        "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
    )
    return response


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
    if not request.url.path.startswith("/api/v1/auth/"):
        return await request_validation_exception_handler(request, exc)
    # FastAPI includes rejected input by default, sometimes the entire body.
    detail = [{key: error[key] for key in ("type", "loc", "msg")} for error in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": detail})


@app.exception_handler(DocumentGoneError)
async def document_gone_handler(request: Request, exc: DocumentGoneError):
    # A save found its document deleted while it waited for the lock.
    return JSONResponse(status_code=404, content={"detail": "Document not found"})


@app.exception_handler(RateLimitExceeded)
async def rate_limit_handler(request: Request, exc: RateLimitExceeded):
    return JSONResponse(status_code=429, content={"detail": {"code": "RATE_LIMITED", "message": "Too many requests."}})


app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, prefix="/api/v1/auth", tags=["auth"])
app.include_router(documents.router, prefix="/api/v1/documents", tags=["documents"])
app.include_router(categories.router, prefix="/api/v1/categories", tags=["categories"])
app.include_router(search.router, prefix="/api/v1/search", tags=["search"])
app.include_router(warranties.router, prefix="/api/v1/warranties", tags=["warranties"])
app.include_router(tags.router, prefix="/api/v1/tags", tags=["tags"])
app.include_router(notifications.router, prefix="/api/v1/notifications", tags=["notifications"])
app.include_router(ai.router, prefix="/api/v1/ai", tags=["ai"])
app.include_router(conversations.router, prefix="/api/v1/conversations", tags=["conversations"])
app.include_router(housemates.router, prefix="/api/v1/housemates", tags=["housemates"])
app.include_router(household.router, prefix="/api/v1/household", tags=["household"])
app.include_router(routines.router, prefix="/api/v1/routines", tags=["routines"])
app.include_router(overview.router, prefix="/api/v1/overview", tags=["overview"])


@app.get("/health")
async def health():
    """Liveness probe — fast, no dependencies."""
    return {"status": "ok"}


@app.get("/metrics")
async def metrics():
    """Prometheus metrics endpoint."""
    from fastapi.responses import Response
    from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
    return Response(content=generate_latest(), media_type=CONTENT_TYPE_LATEST)


@app.get("/health/ready")
async def health_ready():
    """Readiness probe — checks DB, S3 and Redis, and reports the AI provider and the worker's heartbeat."""
    from app.services.storage_service import get_s3_client

    checks: dict[str, str] = {}
    healthy = True

    # Database
    try:
        async with async_session() as session:
            await session.execute(text("SELECT 1"))
        checks["database"] = "ok"
    except Exception as e:  # noqa: BLE001
        checks["database"] = f"error: {type(e).__name__}"
        healthy = False

    # S3-compatible storage
    try:
        get_s3_client().head_bucket(Bucket=settings.S3_BUCKET)
        checks["storage"] = "ok"
    except Exception as e:  # noqa: BLE001
        checks["storage"] = f"error: {type(e).__name__}"
        healthy = False

    # AI provider (config presence only — no network call)
    from app.services.embedding_service import _select_provider
    checks["ai"] = f"embeddings:{_select_provider()}"

    # Redis cache and the worker's heartbeat (neither affects overall health)
    if settings.REDIS_URL:
        try:
            import redis as _redis_lib
            client = _redis_lib.from_url(settings.REDIS_URL, socket_connect_timeout=2)
            client.ping()
            checks["cache"] = "ok"
            # ARQ renews this key every health_check_interval and lets it expire when the worker stops.
            beating = client.exists(default_queue_name + health_check_key_suffix)
            checks["worker"] = "ok" if beating else "no heartbeat"
        except Exception as e:  # noqa: BLE001
            unavailable = f"unavailable: {type(e).__name__}"
            checks.setdefault("cache", unavailable)
            checks["worker"] = unavailable
    else:
        checks["cache"] = "in-memory"
        checks["worker"] = "inline"

    status_code = 200 if healthy else 503
    return JSONResponse(status_code=status_code, content={"status": "ready" if healthy else "degraded", "checks": checks})
