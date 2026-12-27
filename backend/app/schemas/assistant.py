"""Typed selections and results for the chat assistant (issue #5)."""
import uuid
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StringConstraints, field_validator

from app.schemas.bill_split import BillSplitPreview
from app.schemas.document import BillReview, BillSourceLine
from app.schemas.reminder import ReminderProposalOut

TOOLS = ("get_bill_facts", "split_bill", "propose_reminder", "draft_enquiry", "answer_from_documents", "decline")

Name = Annotated[str, StringConstraints(min_length=1, max_length=40)]


class Selection(BaseModel):
    """One tool chosen for a message. The server resolves and checks every field before using it."""

    model_config = ConfigDict(extra="forbid")

    tool: Literal["get_bill_facts", "split_bill", "propose_reminder", "draft_enquiry", "answer_from_documents", "decline"]
    document_ref: str | None = None
    people: list[Name] = Field(default_factory=list, max_length=12)
    count: int | None = Field(default=None, ge=2, le=12)
    days_before_due: int | None = Field(default=None, strict=True, ge=0, le=60)
    topic: str | None = None
    decline_reason: Literal["payment", "external_sending", "other"] | None = None

    @field_validator("topic")
    @classmethod
    def _clean_topic(cls, value: str | None) -> str | None:
        if value is None:
            return None
        value = value.strip()
        if not 1 <= len(value) <= 80 or not value.isprintable():
            raise ValueError("The topic must be 1 to 80 printable characters.")
        return value


class SelectorMeta(BaseModel):
    selector: Literal["model", "rules", "pending"]
    model: str | None
    fallback_reason: str | None


class BillFacts(BaseModel):
    confirmed: bool
    revision: int | None
    amount_due: str | None
    due_date: date | None
    billing_period_start: date | None
    billing_period_end: date | None
    evidence: BillReview | None


TRACE_LABEL_LIMIT = 80
TRACE_TEXT_LIMIT = 200
TRACE_DOCUMENT_LIMIT = 5
TRACE_STEP_LIMIT = 8


def trace_label(value: str, *, limit: int = TRACE_LABEL_LIMIT) -> str:
    return value if len(value) <= limit else value[:limit - 1] + "…"


class TraceDocument(BaseModel):
    id: uuid.UUID
    title: Annotated[str, BeforeValidator(trace_label)] = Field(max_length=TRACE_LABEL_LIMIT)


class TraceStep(BaseModel):
    kind: Literal[
        "understood", "read_bill", "used_setting", "calculated", "proposed", "drafted", "searched",
        "wrote", "checked", "asked", "refused", "stopped",
    ]
    text: str = Field(max_length=TRACE_TEXT_LIMIT)
    documents: list[TraceDocument] = Field(default_factory=list, max_length=TRACE_DOCUMENT_LIMIT)
    # How a `checked` step ended, so the page can show a withheld answer differently without reading the text.
    check: Literal["passed", "rejected", "failed"] | None = None

    @field_validator("text", mode="before")
    @classmethod
    def _shorten_text(cls, text: str) -> str:
        return trace_label(text, limit=TRACE_TEXT_LIMIT)

    @field_validator("documents", mode="before")
    @classmethod
    def _limit_links(cls, documents: list) -> list:
        return documents[:TRACE_DOCUMENT_LIMIT]


class AssistantAction(BaseModel):
    kind: Literal[
        "answer", "bill_facts", "split_preview", "reminder_proposal", "enquiry_draft", "question", "notice", "declined"
    ]
    meta: SelectorMeta
    trace: list[TraceStep] = Field(default_factory=list, max_length=TRACE_STEP_LIMIT)
    document_id: uuid.UUID | None = None
    document_title: str | None = None
    facts: BillFacts | None = None
    preview: BillSplitPreview | None = None
    proposal: ReminderProposalOut | None = None
    draft: str | None = None
    topic: str | None = None
    evidence: list[BillSourceLine] | None = None
    missing: Literal["which_bill", "which_people", "how_many_days", "what_topic"] | None = None
    options: list[str] | None = None
    option_ids: list[uuid.UUID] | None = None
    pending: Selection | None = None
    reason: str | None = None

    @field_validator("trace", mode="before")
    @classmethod
    def _limit_steps(cls, steps: list) -> list:
        # Keep the final outcome, including a rejection or a reason the tool stopped.
        if len(steps) > TRACE_STEP_LIMIT:
            return [*steps[:TRACE_STEP_LIMIT - 1], steps[-1]]
        return steps


class TurnResult(BaseModel):
    content: str
    action: AssistantAction
    sources: list[dict] = Field(default_factory=list)
