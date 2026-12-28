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
_EXPLANATION = re.compile(
    r"(?:(?:by\s+)?(?P<method>direct\s+debit|standing\s+order|(?:debit\s+or\s+credit\s+|debit\s+|credit\s+)?card|"
    r"phone|post|bank\s+transfer|cheque|cash|online|app|at\s+any\s+post\s+office|24[ -]hour\s+phone\s+line)"
    r"|on\s+your\s+next\s+bill|(?P<changes>changes))\b", re.I,
)
# Recognise possible values even when OCR confused letters and digits. Never use these
# substitutions to fill in a field. A source we can't read must still block a confident answer.
_POSSIBLE_AMOUNT = re.compile(r"\d|[€£$]|(?i:EUR|GBP)|\b[OlIS]+(?:[.,][OlIS]+)?\b")
_DIGIT = r"[\dOlIS]"
_DATE_NUMBER = re.compile(
    rf"{_DIGIT}{{4}}|{_DIGIT}\s*[/.-]\s*{_DIGIT}|\b{_DIGIT}{{1,2}}(?i:st|nd|rd|th)\b",
)
_OCR_LETTERS = str.maketrans("015l", "oisi")
_CALENDAR_WORDS = {
    word[:length].translate(_OCR_LETTERS)
    for word in ("january february march april may june july august september october november december "
                 "monday tuesday wednesday thursday friday saturday sunday").split()
    for length in range(2, len(word) + 1)
} | {"today", "tomorrow", "weds"}


def _label_value(line: str, label: re.Pattern) -> str | None:
    """None means no source. Even an empty string is evidence after a real label."""
    match = label.match(line)
    if not match:
        return None
    value = line[match.end():].strip().removeprefix(":").strip()
    explanation = _EXPLANATION.match(value)
    if not explanation or (explanation["changes"] and label is not _PERIOD_LABEL):
        return value

    rest = value[explanation.end():].strip()
    if label is _AMOUNT_LABEL:
        return value if _POSSIBLE_AMOUNT.search(rest) else None

    # A contact number can be followed by a deadline on the same line.
    words = re.sub(r"\b1800\s+\d{3}\s+\d{3}\b", "", rest)
    calendar_text = words.lower().translate(_OCR_LETTERS)
    if not _DATE_NUMBER.search(words) and _CALENDAR_WORDS.isdisjoint(re.findall(r"[a-z]+", calendar_text)):
        return None
    # Only a complete date directly after "on" can agree with another deadline.
    if label is _DATE_LABEL and explanation["method"] and rest.lower().startswith("on "):
        return rest[3:].strip()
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
