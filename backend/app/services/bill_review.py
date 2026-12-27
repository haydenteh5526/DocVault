"""Derive read-only utility bill candidates from labelled OCR lines."""
import re
from collections.abc import Callable
from datetime import datetime
from decimal import Decimal

from app.schemas.document import FIRST_BILL_DATE, LAST_BILL_DATE, BillField, BillReview, BillSourceLine

_AMOUNT_LABEL = re.compile(r"^\s*(?:(?:total\s+)?amount\s+(?:due|payable)|(?:total|balance)\s+due)\b", re.I)
_DATE_LABEL = re.compile(r"^\s*(?:(?:payment\s+)?due\s+date|pay(?:ment\s+due)?\s+by)\b", re.I)
_PERIOD_LABEL = re.compile(r"^\s*(?:billing|statement|supply)\s+period\b", re.I)
# The labelled lines that make a document with the word bill, invoice or statement a bill.
BILL_LABELS = (_AMOUNT_LABEL, _DATE_LABEL, _PERIOD_LABEL)
_NUMBER = r"(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?"


def _euros(text: str) -> str | None:
    match = re.fullmatch(rf"(?:EUR|€)\s*({_NUMBER})|({_NUMBER})\s*(?:EUR|€)", text, re.I)
    if not match:
        return None
    number = match[1] or match[2]
    return format(Decimal(number.replace(",", "")), ".2f")


def _date(text: str) -> str | None:
    formats = ["%d %B %Y", "%d %b %Y", "%Y-%m-%d"]
    # A numeric date like 04/05 can refer to two different days.
    numeric = re.fullmatch(r"(\d{1,2})/(\d{1,2})/\d{4}", text)
    if numeric and int(numeric[1]) > 12:
        formats.append("%d/%m/%Y")
    for fmt in formats:
        try:
            value = datetime.strptime(text, fmt).date()
        except ValueError:
            continue
        # A year outside the range is a misread or a short year.
        return value.isoformat() if FIRST_BILL_DATE <= value <= LAST_BILL_DATE else None
    return None


def _field(lines: list[str], label: re.Pattern, parse: Callable[[str], str | None]) -> BillField:
    sources = []
    values = set()
    for number, line in enumerate(lines, start=1):
        match = label.match(line)
        if match:
            sources.append(BillSourceLine(line=number, text=line))
            values.add(parse(line[match.end():].strip().removeprefix(":").strip()))
    # Conflicting or unreadable labelled lines require a person to resolve them.
    return BillField(value=values.pop() if len(values) == 1 else None, sources=sources)


def _period(text: str) -> str | None:
    # Use a complete date on both sides. A partial month/day needs owner review.
    parts = re.split(r"\s+to\s+|\s+-\s+|\s*[–—]\s*", text, flags=re.I)
    if len(parts) != 2:
        return None
    start, end = (_date(part.strip()) for part in parts)
    if start is None or end is None or end < start:
        return None
    return f"{start}/{end}"


def extract_bill_review(text: str | None) -> BillReview | None:
    # Any utility bill: the word bill, invoice or statement and at least one labelled bill line.
    if not text or not re.search(r"\b(?:bill|invoice|statement)\b", text, re.I):
        return None
    lines = text.splitlines()
    if not any(label.match(line) for line in lines for label in BILL_LABELS):
        return None
    return BillReview(
        amount_due=_field(lines, _AMOUNT_LABEL, _euros),
        due_date=_field(lines, _DATE_LABEL, _date),
        billing_period=_field(lines, _PERIOD_LABEL, _period),
    )
