"""give each document chat the id of its document

Revision ID: 022
Revises: 021
Create Date: 2026-12-27
"""
import json
import uuid
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "022"
down_revision: Union[str, None] = "021"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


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


def _document_for(chat, replies, documents) -> uuid.UUID | None:
    """The chat's document, or None when there is any doubt: an unassigned chat is listed in Recent chats."""
    try:
        named = set().union(*(_named(reply.action, reply.sources) for reply in replies))
    except (ValueError, TypeError, KeyError, RecursionError):
        return None
    # A document newer than the chat cannot be the one it was opened from, and without both dates nobody can tell.
    older = {
        document.id
        for document in documents
        if document.created_at and chat.created_at and document.created_at <= chat.created_at
    }
    titled = [document for document in documents if chat.title == f"[{document.title}] Chat"]
    if named:
        [first, *others] = named
        # Another of the owner's documents has the title: the replies may have named a bill from its page.
        elsewhere = titled and first not in {document.id for document in titled}
        return first if first in older and not others and not elsewhere else None
    if len(titled) == 1 and titled[0].id in older:
        return titled[0].id
    return None


def _fill(db: sa.Connection) -> None:
    # The document page has always titled its chats "[<document title>] Chat". Any other title is a normal chat.
    chats = db.execute(
        sa.text(
            "SELECT id, user_id, title, created_at FROM conversations "
            "WHERE left(title, 1) = '[' AND right(title, 6) = '] Chat'"
        )
    ).all()
    for chat in chats:
        # Read as text, so a value the database driver cannot decode does not stop the migration.
        replies = db.execute(
            sa.text(
                "SELECT CAST(action AS text) AS action, CAST(sources AS text) AS sources "
                "FROM conversation_messages WHERE conversation_id = :chat"
            ),
            {"chat": chat.id},
        ).all()
        documents = db.execute(
            sa.text("SELECT id, title, created_at FROM documents WHERE user_id = :owner"), {"owner": chat.user_id}
        ).all()
        document_id = _document_for(chat, replies, documents)
        if document_id is not None:
            db.execute(
                sa.text("UPDATE conversations SET document_id = :document WHERE id = :chat"),
                {"document": document_id, "chat": chat.id},
            )


def upgrade() -> None:
    op.add_column("conversations", sa.Column("document_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_conversations_document", "conversations", "documents", ["document_id"], ["id"], ondelete="CASCADE"
    )
    op.create_index("idx_conversations_user_document", "conversations", ["user_id", "document_id"])
    _fill(op.get_bind())


def downgrade() -> None:
    op.drop_index("idx_conversations_user_document", table_name="conversations")
    op.drop_constraint("fk_conversations_document", "conversations", type_="foreignkey")
    op.drop_column("conversations", "document_id")
