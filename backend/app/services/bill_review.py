"""Derive read-only utility bill candidates from labelled OCR lines."""
import re
from collections.abc import Callable
from datetime import datetime
from decimal import Decimal

from app.schemas.document import FIRST_BILL_DATE, LAST_BILL_DATE, BillField, BillReview, BillSourceLine

_AMOUNT_LABEL = re.compile(r"^\s*(?:(?:total\s+)?amount\s+(?:due|payable)|(?:total|balance)\s+due)\b", re.I)
_PERIOD_LABEL = re.compile(r"^\s*(?:billing|statement|supply)\s+period\b", re.I)
_DATE_LABEL = re.compile(
    r"^\s*(?:(?:payment\s+)?due\s+date|payment\s+due\s+by|pay(?:ment)?\s+by)\b", re.I,
)
_NUMBER = r"(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?"
_METHOD = (
    r"(?:direct debit|standing order|(?:debit or credit |debit |credit )?card|visa|mastercard|phone|post|"
    r"bank transfer|cheque|cash|online|app|at any post office|24[ -]hour phone line)"
)
_PHONE = (
    r"(?:(?<=phone )|(?:please )?call |on |at )"
    r"(?:(?:1800|1850|1890|0818|0800) \d{3} \d{3}|(?:01|\(01\)|08\d|0800|0345|01(?:1\d|\d1)) \d{3} \d{4}|"
    r"02\d \d{4} \d{4}|0[17]\d{3} \d{6})"
)
# A line ending in "on the" may have a date on the next line.
_PHRASE = (
    rf"(?:{_PHONE}|(?:please )?call us|(?:please )?quote (?:your )?(?:account number|reference)|"
    r"(?:at|on|in|using|with|over) (?:(?:the|a|any|your|our) )?"
    r"(?:post office|bank(?: branch)?|branch|shop|person|website|account|app|phone)|"
    r"online|securely|easily|i accept|and we will take your details)"
)
# Only a complete explanation can be ignored. A spare word, number or colon keeps the source.
_EXPLANATION = re.compile(
    rf"(?:(?:by )?{_METHOD}(?:(?:, ?(?:or |and )?| or | and | ?/ ?){_METHOD})*+"
    r"|on your next bill|(?P<changes>changes(?: will appear on your next bill)?))"
    rf"(?:[.,]? (?:{_PHRASE}|\({_PHRASE}\)))*\.?", re.ASCII,
)


def _label_value(line: str, label: re.Pattern) -> str | None:
    """None means no source. Even an empty string is evidence after a real label."""
    match = label.match(line)
    if not match:
        return None
    value = line[match.end():].strip().removeprefix(":").strip()
    words = " ".join(value.lower().split())
    if match[0].lower().endswith("by") and words.startswith("by "):
        return value
    explanation = _EXPLANATION.fullmatch(words)
    if explanation and (not explanation["changes"] or label is _PERIOD_LABEL):
        return None
    if label is _DATE_LABEL:
        if dated := re.fullmatch(rf"(?:by )?{_METHOD} on (?:the )?(.+)", words):
            value = dated[1]
        return value.removesuffix(".")
    return value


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
        value = _label_value(line, label)
        if value is not None:
            sources.append(BillSourceLine(line=number, text=line))
            values.add(parse(value))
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


def extract_bill_review(text: str | None, *, confirmed: bool = False) -> BillReview | None:
    if not text or not re.search(r"\b(?:bill|invoice|statement)\b", text, re.I):
        return None
    lines = text.splitlines()
    review = BillReview(
        amount_due=_field(lines, _AMOUNT_LABEL, _euros),
        due_date=_field(lines, _DATE_LABEL, _date),
        billing_period=_field(lines, _PERIOD_LABEL, _period),
    )
    # A previously confirmed bill stays editable if its only source was a payment instruction.
    if confirmed or review.amount_due.sources or review.due_date.sources or review.billing_period.sources:
        return review
    return None
