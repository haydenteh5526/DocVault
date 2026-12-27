"""give each document chat the id of its document

Revision ID: 023
Revises: 022
Create Date: 2026-12-27
"""
import json
import time
import uuid
from collections import defaultdict
from datetime import datetime
from typing import Iterator, Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "023"
down_revision: Union[str, None] = "022"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

LOCK_NOT_AVAILABLE = "55P03"


def _named(action: str | None, sources: str | None) -> set[uuid.UUID]:
    """The documents one saved reply names. Raises ValueError, TypeError or RecursionError if it cannot be read."""
    action, sources = json.loads(action or "null"), json.loads(sources or "null")
    if not isinstance(action, dict | None) or not isinstance(sources, list | None):
        raise ValueError("Not a saved reply")
    found = [action.get("document_id")] if action else []
    found = [value for value in found if value is not None]
    for source in sources or []:
        found.append(source["document_id"] if isinstance(source, dict) else None)
    if not all(isinstance(value, str) for value in found):
        raise ValueError("Not a document id")
    return {uuid.UUID(value) for value in found}


class _Owned:
    """One owner's documents, by id and by title."""

    def __init__(self) -> None:
        self.created: dict[uuid.UUID, datetime | None] = {}
        self.titled: dict[str, set[uuid.UUID]] = {}


def _document_for(chat, replies, owned: _Owned) -> uuid.UUID | None:
    """The chat's document, or None when there is any doubt: an unassigned chat is listed in Recent chats."""

    def older(document: uuid.UUID) -> bool:
        # A document newer than the chat cannot be the one it was opened from, and without both dates nobody can tell.
        created = owned.created.get(document)
        return created is not None and chat.created_at is not None and created <= chat.created_at

    try:
        named = set().union(*(_named(reply.action, reply.sources) for reply in replies))
    except (ValueError, TypeError, KeyError, RecursionError):
        return None
    titled = owned.titled.get(chat.title.removeprefix("[").removesuffix("] Chat"), set())
    if named:
        [first, *others] = named
        # Another of the owner's documents has the title: the replies may have named a bill from its page.
        elsewhere = titled and first not in titled
        return first if not others and not elsewhere and older(first) else None
    if len(titled) == 1:
        [only] = titled
        return only if older(only) else None
    return None


def _batches(values: list) -> Iterator[list]:
    for start in range(0, len(values), 1000):
        yield values[start : start + 1000]


def _assignments(db: sa.Connection) -> dict[uuid.UUID, uuid.UUID]:
    """The document of each old chat that gets one. Reads only.

    A document has one chat. When several qualify, the one used last gets it, which is the one its page opened. The
    others stay unassigned, so Recent chats lists them.
    """
    # The document page has always titled its chats "[<document title>] Chat". Any other title is a normal chat.
    chats = db.execute(
        sa.text(
            "SELECT id, user_id, title, created_at, updated_at FROM conversations "
            "WHERE left(title, 1) = '[' AND right(title, 6) = '] Chat'"
        )
    ).all()
    owners: dict[uuid.UUID, _Owned] = {chat.user_id: _Owned() for chat in chats}
    for batch in _batches(list(owners)):
        for document in db.execute(
            sa.text(
                "SELECT id, user_id, title, created_at FROM documents WHERE user_id = ANY(CAST(:owners AS uuid[]))"
            ),
            {"owners": [str(owner) for owner in batch]},
        ):
            owned = owners[document.user_id]
            owned.created[document.id] = document.created_at
            owned.titled.setdefault(document.title, set()).add(document.id)
    newest: dict[uuid.UUID, tuple] = {}
    for batch in _batches(chats):
        replies = defaultdict(list)
        # Read as text, so a value the database driver cannot decode does not stop the migration.
        for reply in db.execute(
            sa.text(
                "SELECT conversation_id, CAST(action AS text) AS action, CAST(sources AS text) AS sources "
                "FROM conversation_messages WHERE conversation_id = ANY(CAST(:chats AS uuid[]))"
            ),
            {"chats": [str(chat.id) for chat in batch]},
        ):
            replies[reply.conversation_id].append(reply)
        for chat in batch:
            document_id = _document_for(chat, replies[chat.id], owners[chat.user_id])
            if document_id is None:
                continue
            candidate = (chat.updated_at or chat.created_at, chat.created_at, chat.id)
            newest[document_id] = max(newest.get(document_id, candidate), candidate)
    return {chat_id: document_id for document_id, (*_, chat_id) in newest.items()}


def _lock(db: sa.Connection) -> None:
    """Take every lock this migration needs before it reads, so that it cannot deadlock with the app.

    The chats get the strongest lock, which also stops new messages, because each checks its chat. The foreign key
    needs a lock on the documents. Some requests write documents first and chats second, and others the other way round,
    so this never waits for one table while it holds the other: it lets go of both and tries again. It also waits only
    a few seconds at a time for a slow request, such as a reply being written, because every other chat request has to
    queue behind it.
    """
    for _ in range(300):
        try:
            with db.begin_nested():
                db.execute(sa.text("SET LOCAL lock_timeout = '3s'"))
                db.execute(sa.text("LOCK TABLE conversations IN ACCESS EXCLUSIVE MODE"))
                db.execute(sa.text("LOCK TABLE documents IN SHARE ROW EXCLUSIVE MODE NOWAIT"))
                db.execute(sa.text("SET LOCAL lock_timeout TO DEFAULT"))
            return
        except sa.exc.OperationalError as error:
            if getattr(error.orig, "pgcode", None) != LOCK_NOT_AVAILABLE:
                raise
        time.sleep(0.2)
    raise RuntimeError("Could not lock the chats: requests are still using them. Nothing was changed. Try again later.")


def upgrade() -> None:
    db = op.get_bind()
    _lock(db)
    found = _assignments(db)
    op.add_column("conversations", sa.Column("document_id", sa.Uuid(), nullable=True))
    if found:
        db.execute(
            sa.text(
                "UPDATE conversations SET document_id = found.document_id "
                "FROM unnest(CAST(:chats AS uuid[]), CAST(:documents AS uuid[])) AS found (chat_id, document_id) "
                "WHERE conversations.id = found.chat_id"
            ),
            {"chats": [str(chat) for chat in found], "documents": [str(document) for document in found.values()]},
        )
    op.create_foreign_key(
        "fk_conversations_document", "conversations", "documents", ["document_id"], ["id"], ondelete="CASCADE"
    )
    # One chat for each document. It also serves the lookup when a document is deleted, by document_id alone.
    op.create_index(
        "uq_conversations_document",
        "conversations",
        ["document_id"],
        unique=True,
        postgresql_where=sa.text("document_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_conversations_document", table_name="conversations")
    op.drop_constraint("fk_conversations_document", "conversations", type_="foreignkey")
    op.drop_column("conversations", "document_id")
