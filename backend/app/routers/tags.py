import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.dependencies import get_current_user_id, get_db
from app.models.base import Document, Tag, document_tags
from app.schemas.names import TagName

router = APIRouter()


class TagCreate(BaseModel):
    name: TagName
    color: str | None = None


def _serialize(tag: Tag) -> dict:
    return {"id": str(tag.id), "name": tag.name, "color": tag.color}


@router.get("")
async def list_tags(db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    result = await db.execute(select(Tag).where(Tag.user_id == user_id).order_by(Tag.name))
    return [_serialize(t) for t in result.scalars().all()]


@router.post("", status_code=201)
async def create_tag(req: TagCreate, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    name = req.name.strip()
    if not name:
        raise HTTPException(422, {"code": "INVALID_TAG", "message": "Tag name cannot be empty."})
    # One statement, so a tag that another request adds at the same moment is returned rather than refused. The update
    # changes nothing; it is what makes PostgreSQL return the row that was already there.
    added = insert(Tag).values(id=uuid.uuid4(), user_id=user_id, name=name, color=req.color)
    tag = (await db.execute(
        added.on_conflict_do_update(index_elements=[Tag.user_id, Tag.name], set_={"name": added.excluded.name})
        .returning(Tag)
    )).scalar_one()
    await db.commit()
    return _serialize(tag)


@router.delete("/{tag_id}", status_code=204)
async def delete_tag(tag_id: uuid.UUID, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    result = await db.execute(select(Tag).where(Tag.id == tag_id, Tag.user_id == user_id))
    tag = result.scalar_one_or_none()
    if tag:
        await db.delete(tag)
        await db.commit()


async def _get_document(document_id: uuid.UUID, user_id: uuid.UUID, db: AsyncSession) -> Document:
    result = await db.execute(
        select(Document)
        .where(Document.id == document_id, Document.user_id == user_id)
        .options(selectinload(Document.tags))
    )
    doc = result.scalar_one_or_none()
    if not doc:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Document not found."})
    return doc


@router.put("/documents/{document_id}/tags/{tag_id}", status_code=204)
async def add_tag_to_document(document_id: uuid.UUID, tag_id: uuid.UUID, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    await _get_document(document_id, user_id, db)
    tag_result = await db.execute(select(Tag).where(Tag.id == tag_id, Tag.user_id == user_id))
    tag = tag_result.scalar_one_or_none()
    if not tag:
        raise HTTPException(404, {"code": "NOT_FOUND", "message": "Tag not found."})
    # Another request may be attaching it too.
    await db.execute(insert(document_tags).values(document_id=document_id, tag_id=tag_id).on_conflict_do_nothing())
    await db.commit()


@router.delete("/documents/{document_id}/tags/{tag_id}", status_code=204)
async def remove_tag_from_document(document_id: uuid.UUID, tag_id: uuid.UUID, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    doc = await _get_document(document_id, user_id, db)
    doc.tags = [t for t in doc.tags if t.id != tag_id]
    await db.commit()
