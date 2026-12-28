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

# Each word for a kind of bill, with the word it counts as. `which_bill.py` uses the same table.
KINDS = {
    "electricity": "electric", "electric": "electric", "gas": "gas", "water": "water", "broadband": "broadband",
    "internet": "broadband", "phone": "phone", "mobile": "phone", "rent": "rent", "insurance": "insurance",
}  # fmt: skip
_KIND = re.compile(rf"\b(?:{'|'.join(KINDS)})\b")
_HELLO = r"(?:(?:(?:hi|hello|hey)(?: docbot)?|good (?:morning|afternoon|evening)),? )?(?:please,? )?"
_BYE = r"(?:,? (?:please|thanks|thank you))?[.!?]?"
_OPENING = (
    r"(?:(?:(?:can|could|will|would) you (?:please )?)?(?:(?:remind|nudge|alert|notify) me"
    r"|(?:set|set up|set me|make|create|give me|add) a reminder)"
    r"|(?:i want|i need|i'd like|i would like) (?:a reminder|to be reminded)|i need you to remind me|reminder)"
)
_START = rf"(?:(?:and|also) )?{_HELLO}"
_ABOUT = "(?:about|for|of|to pay)"
_DUE_DATE = "(?:the )?(?:due date|deadline)"
# With the words the router knows, enough to see that a title is only a time. Such a title needs "bill" after it.
_TIMES = _BILL_WORDS.union("asap early later soon morning evening mon tue wed thu fri sat sun jan feb mar apr jun jul "
                           "aug sep oct nov dec".split())


def only_a_time(title: str) -> bool:
    """Whether a title, in lower case, is made only of times or numbers and doesn't end in "bill"."""
    words = title.split()
    return words[-1:] != ["bill"] and all(word in _TIMES or re.search(r"\d", word) for word in words)


def _kinds(text: str) -> set[str]:
    """The kinds of bill in a text or a title. "Internet" and "broadband" are one kind."""
    return {KINDS[word] for word in _KIND.findall(_fold(text))}


def _bill(text: str, title: str, dates: Dates | None) -> tuple[str, str]:
    """This bill, and no other: its title, "it", or "the October electric bill" with its own month and kind.

    Then the short form of a reply that chooses a bill, such as "October" or "electricity bill".
    """
    name = " ".join(_fold(title).split())
    words = name.split()
    # A title that names no kind goes with one kind, so take it from the message. Two kinds there are two bills.
    said = _kinds(text)
    own = _kinds(name) or (said if len(said) == 1 else set())
    kinds = [word for word, kind in KINDS.items() if kind in own]
    months = [month for month in _MONTHS if month in words]
    months += [f"{_MONTHS[day.month - 1]}(?: {day.year})?" for day in dates or ()]
    month, kind = ("|".join(names) or "(?!)" for names in (months, kinds))
    title = rf"(?:(?:the|my|our) )?{re.escape(name)}{' bill' if only_a_time(name) else '(?: bill)?'}" if name else "(?!)"
    slot = rf"(?:{title}|(?:the|my|our|this|that) (?:(?:{month}) )?(?:(?:{kind}) )?(?:bill|one)|it|this|that)"
    return slot, rf"(?:(?:the|my|our) )?(?:(?:{month})(?: (?:{kind}))?|(?:{kind}))(?: (?:bill|one))?"


def _time(bill: str) -> str:
    """"2 days before", "a week early", "on the due date", or "before it's due", which gives no time of its own."""
    before = rf"(?:before|ahead of) (?:{_DUE_DATE}|it's due|{bill} is due)"
    count = rf"(?P<count>a|[0-9]{{1,2}}|{_NUMBER_WORDS}) (?P<unit>day|week)s?"
    return rf"(?P<time>{count} (?:{before}|before|early|ahead|in advance)|on {_DUE_DATE}|on the day(?: it's due)?|{before})"


def fixed_words() -> set[str]:
    """Every fixed word of the shapes, read from the shapes themselves. None of them says which bill it is."""
    shapes = " ".join([_START, _OPENING, _BYE, _ABOUT, *_bill("", "", None), _time("")])
    return set(re.findall(r"[a-z']+", re.sub(r"\?P<\w+>|\\\w", " ", shapes))).difference(KINDS)


def _read(shape: str, text: str) -> Reading:
    found = re.fullmatch(shape + _BYE, " ".join(_fold(text).split()))
    if not found:
        return ASK
    if not found["count"]:
        return 0 if (found["time"] or "").startswith("on") else SETTING
    count = 1 if found["count"] == "a" else _NUMBERS.get(found["count"]) or int(found["count"])
    days = count * (7 if found["unit"] == "week" else 1)
    return days if days <= 60 else ASK


def read_reminder(text: str, title: str, dates: Dates | None = None) -> Reading:
    """Read a request: an opening, then this bill, with at most one time before or after it, or before the opening."""
    bill, _ = _bill(text, title, dates)
    about = rf" {_ABOUT} {bill}"
    time = rf"(?:(?:(?<=reminder) for|(?(bill),))? {_time(bill)})?"
    reading = _read(rf"{_START}{_OPENING}(?P<bill>{about})?{time}(?(bill)|(?(time)(?:{about})?|(?!)))", text)
    return _read(rf"{_START}{_time(bill)},? {_OPENING}(?:{about})?", text) if reading == ASK else reading


def read_choice(text: str, title: str, dates: Dates | None = None) -> Reading:
    """Read a reply to "Which bill do you mean?": a list number, this bill with at most one time, or a full request."""
    if read_list_number(text) is not None or _fold(text).split() == _fold(title).split():
        return SETTING
    bill, short = _bill(text, title, dates)
    reading = _read(rf"{_HELLO}{bill}(?:,? {_time(bill)})?", text)
    # "October 5 days before" can start with a date, so a time after the short form needs its comma.
    reading = _read(rf"{_HELLO}{short}(?:, {_time(bill)})?", text) if reading == ASK else reading
    return read_reminder(text, title, dates) if reading == ASK else reading


def read_answer(text: str, title: str, dates: Dates | None = None) -> Reading:
    """Read a reply to "How many days before the due date?": a number, "3 days", a time, or a request with a time."""
    count = rf"(?:[0-9]{{1,2}}|{_NUMBER_WORDS})(?: (?:day|week)s?)?|a (?:day|week)"
    if bare := re.fullmatch(rf"({count}){_BYE}", " ".join(_fold(text).split())):
        text = f"{bare[1]} before" if " " in bare[1] else f"{bare[1]} days before"
    readings = _read(_HELLO + _time(_bill(text, title, dates)[0]), text), read_reminder(text, title, dates)
    return next((days for days in readings if isinstance(days, int)), ASK)
