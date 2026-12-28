import uuid
from datetime import date, datetime
from typing import Annotated

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.bill_split import BillSplitOut
from app.schemas.names import DocumentTitle
from app.schemas.reminder import ReminderProposalOut

# A bill's dates. "27" typed as a year is the year 27, which looks right on the page and hides the bill.
FIRST_BILL_DATE = date(2000, 1, 1)
LAST_BILL_DATE = date(2099, 12, 31)
BillDate = Annotated[date, Field(ge=FIRST_BILL_DATE, le=LAST_BILL_DATE)]


class TagOut(BaseModel):
    id: uuid.UUID
    name: str
    color: str | None = None

    model_config = {"from_attributes": True}


class DocumentOut(BaseModel):
    id: uuid.UUID
    title: str
    brand: str | None = None
    model: str | None = None
    document_type: str | None = None
    category_id: uuid.UUID | None = None
    raw_text: str | None = None
    # False when nothing in the text can be read. The page and the overview follow the same rule.
    has_text: bool = True
    summary: str | None = None
    file_size: int | None = None
    page_count: int = 1
    ocr_confidence: float | None = None
    image_url: str | None = None
    processing_status: str = "complete"
    is_favourite: bool = False
    tags: list[TagOut] = []
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class DocumentUpdate(BaseModel):
    title: DocumentTitle | None = None
    brand: str | None = None
    model: str | None = None
    document_type: str | None = None
    category_id: uuid.UUID | None = None
    raw_text: str | None = None

    @field_validator("title")
    @classmethod
    def title_is_not_blank(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if not value:
            raise ValueError("Title cannot be blank.")
        return value


class FavouriteIn(BaseModel):
    is_favourite: bool


class BillSourceLine(BaseModel):
    line: int
    text: str


class BillField(BaseModel):
    # EUR decimal string, ISO date, or ISO start/end interval. None requires review.
    value: str | None
    sources: list[BillSourceLine]


class BillReview(BaseModel):
    amount_due: BillField
    due_date: BillField
    billing_period: BillField


class BillConfirmation(BaseModel):
    # The bill the owner was looking at. Two bills with the same fields unread have identical reviews.
    document_id: uuid.UUID
    # EUR amount as a decimal string with exactly two decimals, stored as integer cents.
    amount_due: str = Field(pattern=r"^[0-9]{1,7}\.[0-9]{2}$")
    due_date: BillDate
    billing_period_start: BillDate
    billing_period_end: BillDate
    # The review the owner saw when editing started; the save is bound to it.
    reviewed: BillReview
    # 0 means no revision existed when editing started.
    base_revision: int = Field(ge=0)

    @model_validator(mode="after")
    def _period_in_order(self) -> "BillConfirmation":
        if self.billing_period_end < self.billing_period_start:
            raise ValueError("The billing period must end on or after it starts.")
        return self


class BillRevisionOut(BaseModel):
    id: uuid.UUID
    document_id: uuid.UUID
    revision_number: int
    amount_due: str
    due_date: date
    billing_period_start: date
    billing_period_end: date
    evidence: BillReview
    created_at: datetime


class DocumentDetailOut(DocumentOut):
    # Saves the original under the document's title. `image_url` shows it.
    download_url: str | None = None
    bill_review: BillReview | None = None
    confirmed_bill: BillRevisionOut | None = None
    bill_split: BillSplitOut | None = None
    reminder_proposals: list[ReminderProposalOut] = []


class DocumentList(BaseModel):
    documents: list[DocumentOut]
    total: int
