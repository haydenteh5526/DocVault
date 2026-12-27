"""Questions DocBot can answer from what the owner has now, for the Overview and the empty DocBot page."""
from dataclasses import dataclass
from datetime import date, timedelta

from app.schemas.overview import Suggestion
from app.services.assistant.bills import BillRef
from app.services.assistant.rules import select_by_rules

TITLE_LIMIT = 40
REMIND_DAYS = 3
INSURANCE = "What does my insurance cover?"


@dataclass
class ConfirmedBill:
    ref: str
    due: date
    has_reminder: bool  # one is waiting for a decision or already saved


def _short(title: str) -> str:
    return title if len(title) <= TITLE_LIMIT else title[: TITLE_LIMIT - 1].rstrip() + "…"


def suggest(bills: list[BillRef], confirmed: list[ConfirmedBill], has_insurance: bool, today: date) -> list[Suggestion]:
    """Two about the next confirmed bill DocBot can tell apart by its title, then one about insurance.

    Every bill question goes through the keyword router first, against the same numbered bills a chat uses, so a
    title it would misread ("Split system bill"), or one that two bills share, is never offered.
    """
    titles = {bill.ref: bill.title for bill in bills}

    def reaches(question: str, ref: str, tool: str, days: int | None = None) -> bool:
        chosen = select_by_rules(question, bills, [])
        return (chosen.tool, chosen.document_ref, chosen.days_before_due) == (tool, ref, days)

    out: list[Suggestion] = []
    for bill in sorted((b for b in confirmed if b.due >= today and b.ref in titles), key=lambda b: b.due):
        title = titles[bill.ref]
        asks = "When is {} due?"
        if not reaches(asks.format(title), bill.ref, "get_bill_facts"):
            continue
        out.append(Suggestion(label=asks.format(_short(title)), question=asks.format(title)))
        reminds = f"Remind me {REMIND_DAYS} days before {{}} is due"
        if (
            not bill.has_reminder
            and bill.due - today >= timedelta(days=REMIND_DAYS)
            and reaches(reminds.format(title), bill.ref, "propose_reminder", REMIND_DAYS)
        ):
            out.append(Suggestion(label=reminds.format(_short(title)), question=reminds.format(title)))
        break
    if has_insurance:
        out.append(Suggestion(label=INSURANCE, question=INSURANCE))
    return out
