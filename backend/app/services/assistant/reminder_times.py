"""Read the reminder days from a request, only when every word of it is understood. Anything else makes DocBot ask."""
import re
from datetime import date
from typing import Literal

from app.services.assistant.rules import _BILL_WORDS, _MONTHS, _NUMBER_WORDS, _NUMBERS, _fold, read_list_number

SETTING, ASK = "setting", "ask"
Reading = int | Literal["setting", "ask"]  # days before the due date, or no time was given, or not understood
Dates = tuple[date, date, date]  # the confirmed due date, then the first and last day of the billing period

_KINDS = frozenset("electric gas water broadband internet phone rent insurance".split())
_BILL = "(?:bill|" + "|".join(sorted(_KINDS)) + ")"
# The only words that may be left once the bill and one exact phrase are taken out. None of them carries a time.
WORDS = _KINDS.union("""
    electricity remind reminded reminder nudge alert notify me please can could will would you i i'd like want need be
    have set make create give get add a an the my our this that that's it it's is for about to pay bill payment due
    hi hello hey thanks thank docbot
""".split())
_BEFORE_DUE = re.compile(rf"(?<= )before (?:the due date|(?:(?:the|my|our|this|that|it|it's|is|{_BILL}) )*due)(?= )")
# "2 days before", "a week early", "on the due date". After "about", "for a" and the like it can mean something else.
_DAYS = re.compile(
    r"(?<= )(?<! about )(?<! due )(?<! a )(?<! an )(?<! the )(?:(?<! for )|(?<= reminder for ))"
    rf"(?:(a|[0-9]{{1,2}}|{_NUMBER_WORDS}) (day|week)s? (?:<due>|before(?= , | $)|early|ahead)|on the due date)(?= )"
)


def _words(text: str) -> str:
    """The text in lower case with one space round each word, and " , " for the punctuation after one."""
    text = re.sub(r"(?<![.,?!])[.,?!]+(?= )", " ,", f" {' '.join(_fold(text).split())} ")
    return text.replace(" electricity ", " electric ")


def _name_the_bill(text: str, title: str, dates: Dates | None, start: str) -> str:
    """Put "bill" for the title, and take out a month that says which bill it is. `start` is "^" in a reply."""
    name = _words(title).strip()
    if name:
        # "On Monday Gas" and a bill called "Tomorrow" can be a time, so the words round such a title must rule that out.
        timed = any(word not in WORDS and (word in _BILL_WORDS or re.search(r"\d", word)) for word in name.split())
        plain = re.search(rf"\b{_BILL}$", name)
        about = rf"(?= {_BILL} | is due )" if timed and not plain else ""
        other = "(?!)" if timed and plain else "(?= is due )" if timed else "" if plain else rf"(?= {_BILL} | is due )"
        quoted = re.escape(name)
        pattern = rf"( the| my| our| about{start}) {quoted}{about}(?= )|( for| pay| before|^) {quoted}{other}(?= )"
        text, found = re.subn(pattern, lambda match: f"{match[1] or match[2] or ''} bill", text, count=1)
        if not found and f" {name} " in text and not WORDS.issuperset(name.split()):
            return " unclear "
    known = {word for word in name.split() if word in _MONTHS}
    for day in dates or ():
        known |= {_MONTHS[day.month - 1], f"{_MONTHS[day.month - 1]} {day.year}"}
    months = "|".join(sorted(known, key=len, reverse=True)) or "(?!)"
    text = re.sub(rf"( the| my| our| about{start}) (?:{months})(?= (?:{_BILL}|one) {start and '|(?: ,)* $'})", r"\1", text)
    return re.sub(rf"(?<= )(?:this|that|the|{_BILL}) one(?= )", "bill", text)


def read_reminder(text: str, title: str, dates: Dates | None = None, *, chooses_bill: bool = False) -> Reading:
    """Read a request. `chooses_bill` is for a reply to "Which bill do you mean?"."""
    if chooses_bill and (read_list_number(text) is not None or _words(text) == _words(title)):
        return SETTING
    text = _name_the_bill(_words(text), title, dates, "|^" if chooses_bill else "")
    kinds, own = _KINDS.intersection(text.split()), _KINDS.intersection(_words(title).split())
    if kinds - own if own else len(kinds) > 1:
        return ASK  # another bill
    text = _BEFORE_DUE.sub("<due>", text)
    found = list(_DAYS.finditer(text))
    # With a number, a second "before it's due" is left in the text, and so isn't understood.
    text = _DAYS.sub(",", text) if found else text.replace("<due>", ",")
    if len(found) > 1 or not WORDS.union(",").issuperset(text.split()):
        return ASK
    if not found:
        return SETTING
    count, unit = found[0].groups()
    days = _count(count) * (7 if unit == "week" else 1) if count else 0
    return days if days <= 60 else ASK


def _count(word: str) -> int:
    return 1 if word == "a" else _NUMBERS.get(word) or int(word)


def read_answer(text: str, title: str, dates: Dates | None = None) -> Reading:
    """Read a reply to "How many days before the due date?": a bare number or an exact phrase."""
    if bare := re.fullmatch(rf" ([0-9]{{1,2}}|{_NUMBER_WORDS})(?: ,)? ", _words(text)):
        return _count(bare[1]) if _count(bare[1]) <= 60 else ASK
    reading = read_reminder(text, title, dates)
    return ASK if reading == SETTING else reading
