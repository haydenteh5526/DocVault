"""Which bill a reminder message means. Another bill is taken only when its title is written out in full."""
import re

from app.services.assistant.bills import BillRef
from app.services.assistant.reminder_times import only_a_time
from app.services.assistant.rules import _BILL_WORDS, _MONTHS, _fold, _without_modal_may

_SHORT_MONTHS = {month[:3]: month for month in _MONTHS} | {"sept": "september"}
_SAME = _SHORT_MONTHS | {"electricity": "electric"}
_MONTH = "(?:" + "|".join([*_MONTHS, "sept", *(month[:3] for month in _MONTHS)]) + ")"
# "3 January", "January 3rd", "by January": a time, unless a word for a bill follows. "January 2 days" is not a date.
_DATE = re.compile(
    rf"\b(?:\d{{1,2}}(?:st|nd|rd|th)?(?: of)? {_MONTH}|{_MONTH} \d{{1,2}}(?:st|nd|rd|th)?(?! (?:day|week))"
    rf"|(?:in|by|until|till|next|end of|start of|early|late) {_MONTH})\b"
    r"(?! (?:20\d\d )?(?:bill|one|electric|electricity|gas|water|broadband|internet|phone|rent|insurance)\b)"
)
# Words that say nothing about which bill it is, even when a title has one of them.
_EVERYDAY = _BILL_WORDS.difference(_MONTHS).union(
    "remind reminder nudge alert notify set up make create give add need like early ahead advance day date".split()
)


def _clean(text: str) -> str:
    return " ".join(_fold(text).split())


def _words(text: str) -> set[str]:
    """The words that can tell bills apart: not everyday words, and no numbers except a year."""
    words = (word.removesuffix("'s") for word in re.findall(r"[^\W_]+(?:'[^\W_]+)*", text))
    kept = {_SAME.get(word, word) for word in words if word not in _EVERYDAY}
    return {word for word in kept if not word.isdecimal() or re.fullmatch(r"20\d\d", word)}


def _written_out(message: str, bills: list[BillRef]) -> list[BillRef]:
    """The bills whose whole title is in the message, without a title that is only there as part of a longer one."""
    found = []
    for bill in sorted(bills, key=lambda bill: len(_clean(bill.title)), reverse=True):
        title = _clean(bill.title)
        if sum(ch.isalnum() for ch in title) < 2:
            continue
        # Bills with the same title are found together, before it is taken out for the shorter ones.
        if any(title == _clean(other.title) for other in found):
            found.append(bill)
            continue
        pattern = rf"(?<!\w){re.escape(title)}{' bill' if only_a_time(title) else ''}(?!\w)"
        message, count = re.subn(pattern, "|", message)
        if count:
            found.append(bill)
    return found


def bill_for_reminder(message: str, used: BillRef | None, bills: list[BillRef]) -> BillRef | None:
    """The bill the message means, or None to ask which one. `used` is the bill that would be used without it."""
    text = _clean(message)
    written = _written_out(text, bills)
    if len(written) > 1:
        return None
    chosen = written[0] if written else used
    if chosen is None:
        return None
    named = _words(_DATE.sub(" ", _clean(_without_modal_may(text))))
    missing = named - _words(_clean(chosen.title))
    better = any(missing & _words(_clean(bill.title)) for bill in bills if bill.ref != chosen.ref)
    return None if better else chosen
