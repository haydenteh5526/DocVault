"""Whether a reminder request gives a time of its own, so the saved setting never replaces it.

Nothing here works out a date. A time that belongs to the bill ("the January bill", "the bill due on Friday") doesn't
count. A sentence that can be read either way does, because asking is safe and a wrong date is not.
"""
import re

from app.services.assistant.rules import _MONTHS, _NUMBER_WORDS, _ORDINALS, _fold, read_days, read_list_number

_MONTH = "(?:" + "|".join(_MONTHS) + ")"
_WEEKDAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)days?"
_SHORT_WEEKDAY = "(?:mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)"
_UNIT = "(?:hour|day|night|week|weekend|fortnight|month|year)s?"
_NUMBER = (
    rf"(?:\d+|{_NUMBER_WORDS}|(?:thir|four|fif|six|seven|eigh|nine)teen"
    r"|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|an?|couple of|few|several|some)"
)
_DATE = rf"(?:\d{{1,2}}(?:st|nd|rd|th)?(?: of)? {_MONTH}|{_MONTH} \d{{1,2}}(?:st|nd|rd|th)?)(?:,? 20\d\d)?"
_BILL = r"(?:bill|statement|invoice)s?\b"
_YEAR = re.compile(r"\b20\d\d\b")

# "due on Friday", "due at the end of next month", "due 3 January". Followed by "before", the time is the reminder's.
_DUE = re.compile(
    rf"(?:(?:(?:\b(?:that|which)(?: is|'s))|(?P<says>\bis|\bare|'s))\s+)?\bdue (?>(?:(?:on|by|at|in|for|the|this|next|end|start"
    rf"|beginning|middle|of) )*(?:{_DATE}|\d[\d/.-]*(?:st|nd|rd|th)?(?! \w*days?\b)|today|tonight|tomorrow|soon|{_WEEKDAY}"
    rf"|{_SHORT_WEEKDAY}\b|{_MONTH}|{_NUMBER} {_UNIT}|{_UNIT})(?: (?:morning|afternoon|evening|night)\b)?)"
    r"(?!\w| (?:before|ahead|early|earlier|prior|in advance)\b)"
)
# The month, week or day that says which bill it is.
_WHICH_BILL = re.compile(
    rf"\b(?:the|my|our) {_MONTH}(?:'s)?\b"
    rf"|(?<!\bin )(?<!\bby )(?<!\bon )(?<!\buntil )(?<!\bbefore )(?<!\bafter )(?<!\bof )(?<!\bearly )(?<!\blate )(?<!\bme )"
    rf"\b{_MONTH}(?:'s)? (?:(?!about\b|for\b|the\b|my\b|our\b)\w+ ){{0,2}}{_BILL}"
    rf"|\b(?:the|my|our) {_WEEKDAY} (?:\w+ )?{_BILL}"
    rf"|\b(?:{_WEEKDAY}|(?:this|last|next) (?:week|month|year))'s\b"
    rf"|\b{_BILL} (?:for|from|of) (?:the month of )?{_MONTH}\b"
    r"|\blast (?:week|month|year)\b(?! (?:before|of)\b)"
)
_GREETING = re.compile(r"\bgood (?:morning|afternoon|evening|day)\b")
_TIME = re.compile(
    rf"\d|\b{_NUMBER} (?:\w+ )?{_UNIT}\b"
    rf"|\b(?:day|night|week|weekend|month)s? (?:before|ahead|early|earlier|prior)\b"
    rf"|\b(?:just|right|shortly|soon|long|well) before\b|\b(?:after|when|once|eve|asap|nearer|closer|as late as)\b"
    rf"|\bprevious {_UNIT}\b|\bthe {_UNIT} (?:it's|it is|of)\b"
    rf"|\b(?:hourly|daily|weekly|fortnightly|monthly)\b(?! (?:\w+ )?{_BILL})"
    r"|\b(?:today|tonight|tomorrow|later|soon|midday|noon|lunchtime|midnight|mornings?|afternoons?|evenings?|weekends?)\b"
    rf"|\b{_WEEKDAY}\b|\b(?:on|by|next|this|until|every) {_SHORT_WEEKDAY}\b"
    rf"|\b(?:next|this|following|coming|every|each) {_UNIT}\b"
    rf"|\b(?:in|by|on|before|until|till|from|during|early|late|mid|around|of|for|next|this|every|remind me) {_MONTH}\b"
    rf"|\bon the (?:{'|'.join(_ORDINALS)}|last)\b|\bon (?:its|the|that) (?:due )?(?:date|day|deadline)\b"
    r"|\b(?:end|start|beginning|middle|first|last day) of\b|\b(?:week|month|year)[ -]end\b|\bmid[ -]?(?:week|month)\b"
    r"|\b(?:christmas|easter|new year|payday)\b|\bhours?\b|\bminutes?\b|\bright now\b|\bremind me now\b"
)
_STARTS_WITH_TIME = re.compile(rf"(?:{_WEEKDAY}|{_MONTH}|today|tomorrow)\b")
_AFTER_NO_PREPOSITION = r"(?<!\bon )(?<!\bby )(?<!\bin )(?<!\buntil )(?<!\bnext )(?<!\bthis )"


def _without_titles(text: str, titles: list[str]) -> str:
    for title in sorted((" ".join(_fold(title).split()) for title in titles), key=len, reverse=True):
        # A title such as "90" can't be told apart from a number.
        if sum(ch.isalnum() for ch in title) < 2 or not any(ch.isalpha() for ch in title):
            continue
        # "on Monday Gas" may be a day and a bill, so a title that starts with a time stays after such a word.
        before = _AFTER_NO_PREPOSITION if _STARTS_WITH_TIME.match(title) else ""
        text = re.sub(rf"{before}(?<!\w){re.escape(title)}(?!\w)", "the bill", text)
    return text


def _without_due_dates(text: str) -> str:
    asks = re.search(r"\b(?:remind|reminder|nudge|alert|notify)\b", text)

    def drop(match: re.Match) -> str:
        # "Remind me the bill is due tomorrow" can mean either day. "The bill is due tomorrow, remind me" can't.
        said_after_asking = match["says"] and asks and match.start() > asks.start()
        return match[0] if said_after_asking else " "

    return _DUE.sub(drop, text)


def mentions_time(text: str, titles: list[str]) -> bool:
    """Whether the owner gave a time for the reminder, even one that `read_days` can't turn into days."""
    if read_list_number(text) is not None:
        return False
    text = _without_titles(" ".join(_fold(text).split()), titles)
    text = _without_due_dates(_GREETING.sub(" ", text))
    text = _YEAR.sub(" ", _WHICH_BILL.sub(" ", text))
    return _TIME.search(" ".join(text.split())) is not None or read_days(text) is not None
