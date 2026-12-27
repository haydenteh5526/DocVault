"""Read the reminder days from a message that matches one complete shape. Anything else makes DocBot ask.

The whole message is matched as it is written and nothing is taken out of it first, so no word can be missed.
"""
import re
from datetime import date
from typing import Literal

from app.services.assistant.rules import _BILL_WORDS, _MONTHS, _NUMBER_WORDS, _NUMBERS, _fold, read_list_number

SETTING, ASK = "setting", "ask"
Reading = int | Literal["setting", "ask"]  # days before the due date, or no time was given, or not understood
Dates = tuple[date, date, date]  # the confirmed due date, then the first and last day of the billing period

_KINDS = ("electricity", "electric", "gas", "water", "broadband", "internet", "phone", "rent", "insurance")
_HELLO = r"(?:(?:(?:hi|hello|hey)(?: docbot)?|good (?:morning|afternoon|evening)),? )?(?:please,? )?"
_BYE = r"(?:,? (?:please|thanks|thank you))?[.!?]?"
_OPENING = (
    r"(?:(?:(?:can|could|will|would) you (?:please )?)?(?:remind me|(?:set|make|create|give me|add) a reminder)"
    r"|(?:i want|i need|i'd like) (?:a reminder|to be reminded))"
)
# With the words the router knows, enough to see that a title is only a time. Such a title needs "bill" after it.
_TIMES = _BILL_WORDS.union("asap early later soon morning evening mon tue wed thu fri sat sun jan feb mar apr jun jul "
                           "aug sep oct nov dec".split())


def _bill(title: str, dates: Dates | None) -> str:
    """This bill, and no other: its title, "it", or "the October electric bill" with its own month and kind."""
    name = " ".join(_fold(title).split())
    words = name.split()
    electric = {"electric", "electricity"}
    kinds = [kind for kind in _KINDS if kind in words or kind in electric and electric.intersection(words)]
    months = [month for month in _MONTHS if month in words]
    months += [f"{_MONTHS[day.month - 1]}(?: {day.year})?" for day in dates or ()]
    month, kind = ("|".join(names) or "(?!)" for names in (months, kinds))
    only_a_time = all(word in _TIMES or re.search(r"\d", word) for word in words)
    named = rf"(?:(?:the|my|our) )?{re.escape(name)}{' bill' if only_a_time else '(?: bill)?'}" if name else "(?!)"
    return rf"(?:{named}|(?:the|my|our|this|that) (?:(?:{month}) )?(?:(?:{kind}) )?(?:bill|one)|it|this|that)"


def _time(bill: str) -> str:
    """"2 days before", "a week early", "on the due date", or "before it's due", which gives no time of its own."""
    before = rf"before (?:the due date|it's due|{bill} is due)"
    count = rf"(?P<count>a|[0-9]{{1,2}}|{_NUMBER_WORDS}) (?P<unit>day|week)s?"
    return rf"(?P<time>{count} (?:{before}|before|early|ahead)|on the due date|{before})"


def _read(shape: str, text: str) -> Reading:
    found = re.fullmatch(_HELLO + shape + _BYE, " ".join(_fold(text).split()))
    if not found:
        return ASK
    if not found["count"]:
        return 0 if (found["time"] or "").startswith("on") else SETTING
    count = 1 if found["count"] == "a" else _NUMBERS.get(found["count"]) or int(found["count"])
    days = count * (7 if found["unit"] == "week" else 1)
    return days if days <= 60 else ASK


def read_reminder(text: str, title: str, dates: Dates | None = None) -> Reading:
    """Read a request: an opening, then this bill, with at most one time before or after it."""
    bill = _bill(title, dates)
    about = rf" (?:about|for|to pay) {bill}"
    time = rf"(?:(?:(?<=reminder) for)? {_time(bill)})?"
    return _read(rf"{_OPENING}(?P<bill>{about})?{time}(?(bill)|(?(time)(?:{about})?|(?!)))", text)


def read_choice(text: str, title: str, dates: Dates | None = None) -> Reading:
    """Read a reply to "Which bill do you mean?": a list number or this bill, then at most one time."""
    if read_list_number(text) is not None or _fold(text).split() == _fold(title).split():
        return SETTING
    bill = _bill(title, dates)
    return _read(rf"{bill}(?: {_time(bill)})?", text)


def read_answer(text: str, title: str, dates: Dates | None = None) -> Reading:
    """Read a reply to "How many days before the due date?": a bare number, a time, or a request with a time."""
    bare = re.fullmatch(rf"([0-9]{{1,2}}|{_NUMBER_WORDS})[.!]?", _fold(text).strip())
    if bare:
        text = f"{bare[1]} days before"
    readings = _read(_time(_bill(title, dates)), text), read_reminder(text, title, dates)
    return next((days for days in readings if isinstance(days, int)), ASK)
