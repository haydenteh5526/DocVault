"""Persistent document conversations with retrieval-augmented answers."""
import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.dependencies import get_current_user_id, get_db
from app.models.base import Conversation, ConversationMessage, Document
from app.schemas.names import ChatTitle
from app.services.assistant.turn import run_turn

router = APIRouter()


# ─── Schemas ───────────────────────────────────────────────────────────────────


class ConversationCreate(BaseModel):
    title: ChatTitle | None = None
    document_id: uuid.UUID | None = None


class ConversationUpdate(BaseModel):
    title: ChatTitle | None = None
    is_pinned: bool | None = None


class ConversationSummary(BaseModel):
    id: str
    title: str
    document_id: uuid.UUID | None
    is_pinned: bool
    created_at: datetime
    updated_at: datetime
    message_count: int


class MessageOut(BaseModel):
    id: str
    role: str
    content: str
    sources: list[dict] | None = None
    action: dict | None = None
    created_at: datetime


class ConversationDetail(BaseModel):
    id: str
    title: str
    document_id: uuid.UUID | None
    is_pinned: bool
    created_at: datetime
    updated_at: datetime
    messages: list[MessageOut]


class SendMessageRequest(BaseModel):
    question: str
    document_id: uuid.UUID | None = None


class SendMessageResponse(BaseModel):
    user_message: MessageOut
    assistant_message: MessageOut


def _detail(conversation: Conversation, messages: list[ConversationMessage]) -> ConversationDetail:
    return ConversationDetail(
        id=str(conversation.id),
        title=conversation.title,
        document_id=conversation.document_id,
        is_pinned=conversation.is_pinned,
        created_at=conversation.created_at,
        updated_at=conversation.updated_at,
        messages=[
            MessageOut(
                id=str(m.id),
                role=m.role,
                content=m.content,
                sources=m.sources,
                action=m.action,
                created_at=m.created_at,
            )
            for m in messages
        ],
    )


# ─── Endpoints ─────────────────────────────────────────────────────────────────


@router.get("", response_model=list[ConversationSummary])
async def list_conversations(
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """List the user's conversations ordered by pinned first, then most recently updated."""
    # Subquery to count messages per conversation
    msg_count_subq = (
        select(
            ConversationMessage.conversation_id,
            func.count(ConversationMessage.id).label("message_count"),
        )
        .group_by(ConversationMessage.conversation_id)
        .subquery()
    )

    stmt = (
        select(
            Conversation.id,
            Conversation.title,
            Conversation.document_id,
            Conversation.is_pinned,
            Conversation.created_at,
            Conversation.updated_at,
            func.coalesce(msg_count_subq.c.message_count, 0).label("message_count"),
        )
        .outerjoin(msg_count_subq, Conversation.id == msg_count_subq.c.conversation_id)
        .where(Conversation.user_id == user_id)
        .order_by(Conversation.is_pinned.desc(), Conversation.updated_at.desc())
    )

    result = await db.execute(stmt)
    rows = result.fetchall()

    return [
        ConversationSummary(
            id=str(row.id),
            title=row.title,
            document_id=row.document_id,
            is_pinned=row.is_pinned,
            created_at=row.created_at,
            updated_at=row.updated_at,
            message_count=row.message_count,
        )
        for row in rows
    ]


@router.post("", response_model=ConversationDetail, status_code=status.HTTP_201_CREATED)
async def create_conversation(
    body: ConversationCreate,
    response: Response,
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """Create a new empty conversation, or open one of the caller's documents' own chat.

    A document has one chat. If it exists already, it is returned with its messages and 200.
    """
    title = body.title or "New conversation"
    if body.document_id is not None:
        # The lock keeps the document until the chat is saved, and makes a second request for its chat wait.
        document_title = (
            await db.execute(
                select(Document.title)
                .where(Document.id == body.document_id, Document.user_id == user_id)
                .with_for_update(key_share=True)
            )
        ).scalar_one_or_none()
        if document_title is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
        existing = (
            await db.execute(
                select(Conversation)
                .options(selectinload(Conversation.messages))
                .where(Conversation.document_id == body.document_id, Conversation.user_id == user_id)
            )
        ).scalar_one_or_none()
        if existing is not None:
            response.status_code = status.HTTP_200_OK
            return _detail(existing, existing.messages)
        # Migration 023 reads this title when the column has to be filled again. The column holds 255 characters.
        title = f"[{document_title[:240]}] Chat"
    conversation = Conversation(
        id=uuid.uuid4(),
        user_id=user_id,
        document_id=body.document_id,
        title=title,
    )
    db.add(conversation)
    await db.commit()
    await db.refresh(conversation)

    return _detail(conversation, [])


@router.get("/{conversation_id}", response_model=ConversationDetail)
async def get_conversation(
    conversation_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """Get a conversation with all its messages."""
    stmt = (
        select(Conversation)
        .options(selectinload(Conversation.messages))
        .where(Conversation.id == conversation_id, Conversation.user_id == user_id)
    )
    result = await db.execute(stmt)
    conversation = result.scalar_one_or_none()

    if not conversation:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")

    return _detail(conversation, conversation.messages)


@router.patch("/{conversation_id}", response_model=ConversationSummary)
async def update_conversation(
    conversation_id: uuid.UUID,
    body: ConversationUpdate,
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """Update a conversation's title or pin status."""
    stmt = select(Conversation).where(
        Conversation.id == conversation_id,
        Conversation.user_id == user_id,
    )
    result = await db.execute(stmt)
    conversation = result.scalar_one_or_none()

    if not conversation:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")

    if body.title is not None:
        conversation.title = body.title
    if body.is_pinned is not None:
        conversation.is_pinned = body.is_pinned

    await db.commit()
    await db.refresh(conversation)

    # Get message count
    msg_count_stmt = select(func.count(ConversationMessage.id)).where(
        ConversationMessage.conversation_id == conversation_id
    )
    msg_count = (await db.execute(msg_count_stmt)).scalar() or 0

    return ConversationSummary(
        id=str(conversation.id),
        title=conversation.title,
        document_id=conversation.document_id,
        is_pinned=conversation.is_pinned,
        created_at=conversation.created_at,
        updated_at=conversation.updated_at,
        message_count=msg_count,
    )


@router.delete("/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(
    conversation_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """Delete a conversation and all its messages."""
    stmt = delete(Conversation).where(
        Conversation.id == conversation_id,
        Conversation.user_id == user_id,
    )
    result = await db.execute(stmt)
    await db.commit()

    if result.rowcount == 0:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")


@router.post("/{conversation_id}/messages", response_model=SendMessageResponse)
async def send_message(
    conversation_id: uuid.UUID,
    body: SendMessageRequest,
    db: AsyncSession = Depends(get_db),
    user_id: uuid.UUID = Depends(get_current_user_id),
):
    """Send a message in a conversation and get an AI response via RAG."""
    # Verify conversation belongs to user
    stmt = select(Conversation).where(
        Conversation.id == conversation_id,
        Conversation.user_id == user_id,
    )
    result = await db.execute(stmt)
    conversation = result.scalar_one_or_none()

    if not conversation:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")

    # A document's chat is only ever about that document, whatever the request says.
    own_document_id = conversation.document_id
    if own_document_id is not None and body.document_id not in (None, own_document_id):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "document_mismatch", "message": "This chat belongs to another document."},
        )
    document_id = own_document_id or body.document_id

    # Load existing messages for history context
    msg_stmt = (
        select(ConversationMessage)
        .where(ConversationMessage.conversation_id == conversation_id)
        .order_by(ConversationMessage.created_at, ConversationMessage.role.desc())
    )
    msg_result = await db.execute(msg_stmt)
    existing_messages = msg_result.scalars().all()

    # The conversation can be scoped to one of the caller's documents; anyone else's is a 404.
    scope_id = None
    scope_title = None
    if document_id is not None:
        scope = (
            await db.execute(
                select(Document.id, Document.title).where(
                    Document.id == document_id, Document.user_id == user_id
                )
            )
        ).one_or_none()
        if scope is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found")
        scope_id, scope_title = scope.id, scope.title

    # Read what is needed after the turn now: the turn may commit or roll back this session.
    is_first_message = not existing_messages

    # Run the turn before adding either message: the reminder service commits or rolls back the session.
    result = await run_turn(
        db,
        user_id,
        body.question,
        scope_id,
        list(existing_messages),
        scope_title=scope_title,
        only_scope=own_document_id is not None,
    )

    # Deleting a document deletes its chat, which can happen while the reply is written.
    still_there = await db.execute(
        select(Conversation.id)
        .where(Conversation.id == conversation_id, Conversation.user_id == user_id)
        .with_for_update(read=True, key_share=True)
    )
    if still_there.scalar_one_or_none() is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")

    user_msg = ConversationMessage(
        id=uuid.uuid4(),
        conversation_id=conversation_id,
        role="user",
        content=body.question,
    )
    db.add(user_msg)

    assistant_msg = ConversationMessage(
        id=uuid.uuid4(),
        conversation_id=conversation_id,
        role="assistant",
        content=result.content,
        sources=result.sources or None,
        action=result.action.model_dump(mode="json"),
    )
    db.add(assistant_msg)

    # Update conversation title if it's the first message (auto-generate from question)
    if is_first_message and own_document_id is None:
        title = body.question[:100].strip()
        if len(body.question) > 100:
            title += "..."
        await db.execute(
            update(Conversation)
            .where(Conversation.id == conversation_id)
            .values(title=title, updated_at=func.now())
        )
    else:
        # Just update the timestamp
        await db.execute(
            update(Conversation)
            .where(Conversation.id == conversation_id)
            .values(updated_at=func.now())
        )

    await db.commit()
    await db.refresh(user_msg)
    await db.refresh(assistant_msg)

    return SendMessageResponse(
        user_message=MessageOut(
            id=str(user_msg.id),
            role=user_msg.role,
            content=user_msg.content,
            sources=None,
            created_at=user_msg.created_at,
        ),
        assistant_message=MessageOut(
            id=str(assistant_msg.id),
            role=assistant_msg.role,
            content=assistant_msg.content,
            sources=assistant_msg.sources,
            action=assistant_msg.action,
            created_at=assistant_msg.created_at,
        ),
    )
