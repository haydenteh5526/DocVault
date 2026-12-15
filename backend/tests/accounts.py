"""Two-account helpers shared by tests that check ownership boundaries."""

import uuid

from sqlalchemy import select

from app.dependencies import async_session
from app.models.base import Document, User
from app.services.auth_service import hash_password


async def create_users_and_document(
    raw_text: str | None = None, processing_status: str = "complete"
) -> tuple[uuid.UUID, uuid.UUID, uuid.UUID]:
    """Create an owner, another account and one document owned by the owner."""
    owner = User(
        email=f"owner-{uuid.uuid4()}@example.com",
        hashed_password=hash_password("testing123"),
        is_verified=True,
    )
    other = User(
        email=f"other-{uuid.uuid4()}@example.com",
        hashed_password=hash_password("testing123"),
        is_verified=True,
    )
    async with async_session() as db:
        db.add_all([owner, other])
        await db.flush()
        document = Document(
            user_id=owner.id,
            title="Owner only",
            s3_key_original=f"users/{owner.id}/private.pdf",
            raw_text=raw_text,
            processing_status=processing_status,
        )
        db.add(document)
        await db.commit()
        return owner.id, other.id, document.id


async def delete_users(*user_ids) -> None:
    async with async_session() as db:
        for user_id in user_ids:
            user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
            if user:
                await db.delete(user)
        await db.commit()


async def wait_until_blocked(task, locker, timeout: float = 5.0, sessions: int = 1) -> bool:
    """True once `sessions` database sessions are waiting on a lock held by `locker` while `task` is unfinished.

    A second session that wants the same row queues behind the first, so sessions waiting behind a waiter count too.

    A fixed pause is not enough: a request that never takes the lock can still be slower than the pause.
    """
    import asyncio

    from sqlalchemy import text

    locker_pid = (await locker.execute(text("select pg_backend_pid()"))).scalar_one()
    deadline = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < deadline and not task.done():
        async with async_session() as db:
            waiting = (
                await db.execute(
                    text("""
                        with recursive waiting(pid) as (
                            select pid from pg_stat_activity where :locker = any(pg_blocking_pids(pid))
                            union
                            select a.pid from pg_stat_activity a join waiting w on w.pid = any(pg_blocking_pids(a.pid))
                        )
                        select count(*) from waiting
                    """),
                    {"locker": locker_pid},
                )
            ).scalar_one()
        if waiting >= sessions:
            return True
        await asyncio.sleep(0.05)
    return False
