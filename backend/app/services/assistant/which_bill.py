"""Which bill a reminder message means. Another bill is taken only when its title is written out in full."""
import re

from app.services.assistant.bills import BillRef
from app.services.assistant.reminder_times import KINDS, fixed_words, only_a_time
from app.services.assistant.rules import _BILL_WORDS, _MONTHS, _fold, _without_modal_may

_SHORT_MONTHS = {month[:3]: month for month in _MONTHS} | {"sept": "september"}
_SAME = _SHORT_MONTHS | {"electricity": "electric"}
_MONTH = "(?:" + "|".join([*_MONTHS, "sept", *(month[:3] for month in _MONTHS)]) + ")"
# "3 January", "January 3rd", "by January": a time, unless a word for a bill follows. "January 2 days" is not a date.
_DATE = re.compile(
    rf"\b(?:\d{{1,2}}(?:st|nd|rd|th)?(?: of)? {_MONTH}|{_MONTH} \d{{1,2}}(?:st|nd|rd|th)?(?! (?:day|week))"
    rf"|(?:in|by|until|till|next|end of|start of|early|late) {_MONTH})\b"
    rf"(?! (?:20\d\d )?(?:bill|one|{'|'.join(KINDS)})\b)"
)
# Words that say nothing about which bill it is, even when a title has one of them.
_EVERYDAY = _BILL_WORDS.difference(_MONTHS) | fixed_words()


def _clean(text: str) -> str:
    return " ".join(_fold(text).split())


def _words(text: str) -> set[str]:
    """The words that can tell bills apart: not everyday words, and no numbers except a year."""
    words = (word.removesuffix("'s") for word in re.findall(r"[^\W_]+(?:'[^\W_]+)*", text))
    kept = {_SAME.get(word, word) for word in words if word not in _EVERYDAY}
    return {word for word in kept if not word.isdecimal() or re.fullmatch(r"20\d\d", word)}


def _title_words(title: str) -> set[str]:
    """The words of a title, and its kind of bill apart from the word used for it."""
    words = _words(_clean(title))
    return words | {f"kind {KINDS[word]}" for word in words if word in KINDS}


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


def bill_for_reminder(
    message: str, picked: BillRef | None, otherwise: BillRef | None, bills: list[BillRef]
) -> BillRef | None:
    """The bill the message means, or None to ask which one.

    `picked` is the keyword router's choice. It reads the month in "on 3 January" as a bill, so it counts only when the
    message names that bill. `otherwise` is the bill to use without it: the open one, or the last one talked about.
    """
    text = _clean(message)
    written = _written_out(text, bills)
    if len(written) > 1:
        return None
    in_titles = set().union(*(_title_words(bill.title) for bill in bills))
    # "Mobile" means any phone bill, unless a title has the word "mobile" itself.
    named = {
        word if word in in_titles or word not in KINDS else f"kind {KINDS[word]}"
        for word in _words(_DATE.sub(" ", _clean(_without_modal_may(text))))
    }
    if written:
        chosen = written[0]
    elif picked and named & _title_words(picked.title):
        chosen = picked
    else:
        chosen = otherwise
    if chosen is None:
        return None
    missing = named - _title_words(chosen.title)
    better = any(missing & _title_words(bill.title) for bill in bills if bill.ref != chosen.ref)
    return None if better else chosen
