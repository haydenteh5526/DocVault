import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, field_validator
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.dependencies import get_current_user_id, get_db
from app.models.base import Category, User
from app.schemas.names import FolderName

router = APIRouter()


class CategoryCreate(BaseModel):
    name: FolderName

    @field_validator("name")
    @classmethod
    def name_is_not_blank(cls, value: str) -> str:
        if not value:
            raise ValueError("Folder name cannot be blank.")
        return value


def _name_key(name: str) -> str:
    return name.strip().casefold()


async def _lock_folders(db: AsyncSession, user_id: uuid.UUID) -> None:
    """Hold the account row, so changes to an account's folder names happen one after the other."""
    await db.execute(select(User.id).where(User.id == user_id).with_for_update(key_share=True))


async def _refuse_taken_name(db: AsyncSession, user_id: uuid.UUID, name: str, own_id: uuid.UUID | None = None) -> None:
    """409 if another of the owner's folders has this name. Call it with the folders locked."""
    names = (await db.execute(select(Category.id, Category.name).where(Category.user_id == user_id))).all()
    if any(_name_key(taken) == _name_key(name) for folder_id, taken in names if folder_id != own_id):
        await db.rollback()
        raise HTTPException(409, {"code": "folder_exists", "message": "You already have a folder with that name."})


@router.get("")
async def list_categories(db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    result = await db.execute(select(Category).where(Category.user_id == user_id))
    cats = result.scalars().all()
    return [{"id": str(c.id), "name": c.name} for c in cats]


@router.post("", status_code=201)
async def create_category(req: CategoryCreate, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    await _lock_folders(db, user_id)
    await _refuse_taken_name(db, user_id, req.name)
    cat = Category(user_id=user_id, name=req.name)
    db.add(cat)
    await db.commit()
    await db.refresh(cat)
    return {"id": str(cat.id), "name": cat.name}


@router.patch("/{category_id}")
async def update_category(category_id: uuid.UUID, req: CategoryCreate, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    # Before the current name is read: another request may be changing it, or taking it.
    await _lock_folders(db, user_id)
    result = await db.execute(select(Category).where(Category.id == category_id, Category.user_id == user_id))
    cat = result.scalar_one_or_none()
    if not cat:
        raise HTTPException(404, "Category not found")
    # Folders that already share a name can be saved as they are.
    if _name_key(req.name) != _name_key(cat.name):
        await _refuse_taken_name(db, user_id, req.name, own_id=cat.id)
    cat.name = req.name
    await db.commit()
    return {"id": str(cat.id), "name": cat.name}


@router.delete("/{category_id}", status_code=204)
async def delete_category(category_id: uuid.UUID, db: AsyncSession = Depends(get_db), user_id: uuid.UUID = Depends(get_current_user_id)):
    result = await db.execute(select(Category).where(Category.id == category_id, Category.user_id == user_id))
    cat = result.scalar_one_or_none()
    if cat:
        await db.delete(cat)
        await db.commit()
