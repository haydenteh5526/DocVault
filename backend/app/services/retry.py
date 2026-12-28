import time
from collections.abc import Callable
from typing import TypeVar

from app.logging_config import get_logger

logger = get_logger("retry")
T = TypeVar("T")


def with_retry(fn: Callable[[], T], *, attempts: int = 3, base_delay: float = 0.5, label: str = "operation",
               private: bool = False, retry_on: tuple[type[Exception], ...] = (Exception,)) -> T:
    """Run fn with exponential backoff. Raises the last exception if all attempts fail.

    `private` logs only the kind of error, for calls whose errors can quote what was sent.
    """
    last_exc: Exception | None = None
    for attempt in range(1, attempts + 1):
        try:
            return fn()
        except retry_on as e:
            last_exc = e
            if attempt == attempts:
                break
            delay = base_delay * (2 ** (attempt - 1))
            logger.warning("%s failed (attempt %d/%d): %s. Retrying in %.1fs", label, attempt, attempts,
                           type(e).__name__ if private else e, delay)
            time.sleep(delay)
    assert last_exc is not None
    raise last_exc
