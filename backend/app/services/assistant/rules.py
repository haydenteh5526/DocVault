"""A deterministic keyword router, and readers for the answers to the assistant's questions.

The router never sees document text. It reads only the owner's message, bill titles and housemate names.
"""
import re

from app.schemas.assistant import Selection
from app.services.assistant.bills import BillRef

_MONTHS = (
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
)  # fmt: skip
_NUMBERS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
    "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
}  # fmt: skip
_BILL_WORDS = frozenset("""
    a an the this that these those it its is are was were be been do does did have has had i i'm we we're us you my our
    me to of on in for by at from with and or so but ok okay actually please now still yet just then about if without
    being what when whats which how much can could will would should must need want tell know show get see bill bills
    amount due owe owed owing pay paid paying payable payment cost costs total deadline date day days period cover covers
    billing billed late balance statement say says said latest newest current last next month months year week weeks left
    outstanding again there any anything exactly roughly altogether soon money hi hello hey thanks thank
    today most many until right tomorrow got overdue full weekend tonight going
    monday tuesday wednesday thursday friday saturday sunday
""".split()).union(_MONTHS, _NUMBERS)
_ORDINAL_DATE = re.compile(r"(?:1|21|31)st|(?:2|22)nd|(?:3|23)rd|(?:[4-9]|1[0-9]|20|2[4-9]|30)th")
_ORDINALS = {
    "first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5,
    "sixth": 6, "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10,
}  # fmt: skip
_NUMBER_WORDS = "|".join(_NUMBERS)
# An amount of time, whether or not `read_days` can turn it into days: "90 days", "three weeks", "the day before".
_AMOUNT_OF_TIME = re.compile(
    rf"\b(?:{_NUMBER_WORDS}|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred"
    r"|an?|couple of|few|several)(?:\s+\w+)?\s+(?:day|week|month)s?\b|\bthe (?:day|week|month) before\b"
)
_YEAR = re.compile(r"\b20\d\d\b")
_ASKS = re.compile(r"\b(how|what|when)\b|\?\s*$")
_OPENS_QUESTION = re.compile(
    r"^(?:(?:actually|and|so|ok|okay|but|then|wait)\W+)*(?:how|what|when|which|who|is|are|will|does|do|did|can|could)\b"
)

# Questions that only mention sending. A match for the sending rule goes past the refusal when "email address"
# was the only match, or when one sentence asks for a fact, no sending word follows a joining word or symbol,
# and nothing says "send it to" someone. Messages have no length limit, so these patterns must not rescan a
# repeated run from every position.
_SENDING = re.compile(r"\b(e-?mail|send|forward|whatsapp)\b|\btext (it|this|that)\b")
_EMAIL_ADDRESS = re.compile(r"\be-?mail address(?:es)?\b")
_ASKS_A_FACT = re.compile(
    r"^(?:(?:hi|hello|hey|please|actually|and|so|ok|okay|but|then|wait)\W+)*"
    r"(?:(?:what|where|when|how|who|which|why)(?:'s)?|did|does|was|were|is there|are there)\b"
)
_ALSO_SEND = re.compile(
    r"(?:[^\w\s']\s*|\b(?:and|then|please|just|to you|you|docbot)\s+)"
    r"(?:(?:and|then|please|just|also|now)\s+){0,5}(?:e-?mail|send|forward|whatsapp|text)\b"
)
_SEND_THIS_TO = re.compile(
    r"\b(?:e-?mail|send|forward|whatsapp|text)\s+(?:it|this|that|these|those|them)(?:\s+(?!back\b)\w+){0,3}?\s+to\s+\w"
)
_MORE_THAN_ONE_SENTENCE = re.compile(r"(?:[?!;\n]|\.(?!\w))[^\w.?!;\n]*\w")

_RULES = (
    (re.compile(r"\b(remind|reminder|nudge|alert me|notify me)\b"), "propose_reminder", None),
    (
        re.compile(
            r"\b(split|divide)\b|\beach of us\b|\beach (pay|pays|owe|owes)\b|\bper person\b"
            r"|\b(between|among) (us|the \w+ of us)\b"
        ),
        "split_bill",
        None,
    ),
    (
        re.compile(
            r"\b(draft|write|compose)\b|\bquestion for\b|\b(ask|query) (the|my) (supplier|provider|company)\b"
        ),
        "draft_enquiry",
        None,
    ),
    (_SENDING, "decline", "external_sending"),
    (
        re.compile(
            r"^(?:(?:and|so|ok|okay|but)\W+)*(?:when|by when|what date)\s+"
            r"(?:do|does|should|must|have|need|can)\s+(?:i|we)\b[^.?!]*\bpay\b"
        ),
        "get_bill_facts",
        None,
    ),
    (
        re.compile(
            r"^(please )?((can|could|will|would) you )?(please )?(pay|settle|transfer)\b"
            r"|\b(pay|settle) (it|this bill|that bill|the bill)( for me)?\b"
        ),
        "decline",
        "payment",
    ),
    (
        re.compile(
            r"\bhow much\b|\bamount\b|\bowe\b|\bdue\b|\bdeadline\b|\blast day\b|\bpay by\b|\bperiod\b|\btotal\b|\bcost\b"
        ),
        "get_bill_facts",
        None,
    ),
)


def _straight(text: str) -> str:
    return text.replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"')


def _fold(text: str) -> str:
    return _straight(text).casefold()


def _number(token: str) -> int | None:
    token = token.strip()
    if token.isascii() and token.isdigit():
        return int(token)
    return _NUMBERS.get(token)


def read_days(text: str) -> int | None:
    folded = _fold(text)
    days = None
    if re.search(r"\bon the (due )?date\b|\bon the day\b|\bthe day it'?s due\b", folded):
        days = 0
    elif re.search(r"\ba couple of days\b", folded):
        days = 2
    elif re.search(r"\btwo weeks\b|\ba fortnight\b", folded):
        days = 14
    elif match := re.search(rf"\b(\d{{1,6}}|{_NUMBER_WORDS})\s+days?\b", folded):
        days = _number(match[1])
    elif re.search(r"\b(a|one) day\b", folded):
        days = 1
    elif re.search(r"\ba week\b", folded):
        days = 7
    return days if days is not None and 0 <= days <= 60 else None


def mentions_days(text: str, titles: list[str]) -> bool:
    """Whether the owner gave a number of their own, even one `read_days` can't use. The saved setting must not
    replace it. Bill titles, years and a list number that chooses a bill don't count."""
    if read_list_number(text) is not None:
        return False
    folded = _fold(text)
    for title in sorted(titles, key=len, reverse=True):
        if any(ch.isalpha() for ch in title) and _title_in(folded, title):
            folded = folded.replace(_fold(title), " ")
    folded = _YEAR.sub(" ", folded)
    return bool(re.search(r"\d", folded) or _AMOUNT_OF_TIME.search(folded)) or read_days(folded) is not None


def read_count(text: str) -> int | None:
    match = re.search(rf"\b(\d{{1,6}}|{_NUMBER_WORDS})\s+(of us|people|ways|housemates|way)\b", _fold(text))
    count = _number(match[1]) if match else None
    return count if count is not None and 2 <= count <= 12 else None


def read_people(text: str, housemates: list[str]) -> list[str]:
    folded = _fold(text)
    if re.search(r"\b(everyone|all of us|everybody)\b", folded):
        return list(housemates)
    found = []
    for label in housemates:
        match = re.search(rf"(?<!\w){re.escape(label.casefold())}(?!\w)", folded)
        if match:
            found.append((match.start(), label))
    return [label for _, label in sorted(found)]


def _title_in(folded: str, title: str) -> bool:
    """Whether the title appears in the folded text as whole words. A title with fewer than two letters or
    digits is never matched by title: it would capture messages that do not name it."""
    if sum(ch.isalnum() for ch in _fold(title).strip()) < 2:
        return False
    return re.search(rf"(?<!\w){re.escape(_fold(title))}(?!\w)", folded) is not None


def read_bill(text: str, bills: list[BillRef]) -> str | None:
    folded = _fold(text)
    whole = [bill for bill in bills if _title_in(folded, bill.title)]
    if len(whole) == 1:
        return whole[0].ref
    months = [month for month in _MONTHS if re.search(rf"\b{month}\b", folded)]
    by_month = [bill for bill in bills if any(month in bill.title.casefold() for month in months)]
    if months and len(by_month) == 1:
        return by_month[0].ref
    index = read_list_number(text)
    if index is not None and 1 <= index <= len(bills):
        return bills[index - 1].ref
    return None


def named_bill(text: str, bills: list[BillRef]) -> str | None:
    """The ref of the bill whose whole title appears in the text as whole words; the longest wins, a tie is None."""
    folded = _fold(text)
    found = [bill for bill in bills if _title_in(folded, bill.title)]
    if not found:
        return None
    longest = max(len(bill.title) for bill in found)
    best = [bill for bill in found if len(bill.title) == longest]
    return best[0].ref if len(best) == 1 else None


def read_list_number(text: str) -> int | None:
    """A whole reply that is only a list number: `2`, `2.`, `the second`, `the first one`."""
    names = "|".join([*_NUMBERS, *_ORDINALS])
    match = re.fullmatch(rf"\s*(?:the )?(\d{{1,3}}|{names})(?: one)?\s*[.)]?\s*", _fold(text))
    if not match:
        return None
    token = match[1]
    return _ORDINALS.get(token) or _number(token)


def _clean(text: str) -> str:
    text = "".join(ch for ch in text if ch.isprintable())
    return text.strip().rstrip(".?!,;: ").strip()


def read_topic(text: str) -> str | None:
    match = re.search(r"\b(?:about|regarding|on the)\s+(.*)", _straight(text), re.I | re.S)
    if not match:
        return None
    return _clean(match[1])[:80].strip() or None


def _words(folded: str) -> list[str]:
    return [word.removesuffix("'s") for word in re.findall(r"[^\W_]+(?:'[^\W_]+)*", folded)]


def _without_modal_may(text: str) -> str:
    # "May I" and "may we" neither name a bill nor add a month to a comparison.
    return re.sub(r"\bmay(?=\s+(?:i|we)\b)", "", text, flags=re.I)


def is_bill_question(text: str, bills: list[BillRef], housemates: list[str]) -> bool:
    words = _words(_fold(_without_modal_may(text)))
    if len(set(words).intersection(_MONTHS)) > 1:
        return False
    labels = [bill.title for bill in bills] + housemates
    known = _BILL_WORDS.union(word for label in labels for word in _words(_fold(label)))
    return all(
        word in known
        or word.isdecimal()
        or _ORDINAL_DATE.fullmatch(word)
        or (i + 1 < len(words) and words[i + 1] == "bill")
        for i, word in enumerate(words)
    )


def _only_mentions_sending(folded: str) -> bool:
    text = _EMAIL_ADDRESS.sub("address", folded)
    if not _SENDING.search(text):
        return True
    return bool(_ASKS_A_FACT.search(text)) and not any(
        pattern.search(text) for pattern in (_MORE_THAN_ONE_SENTENCE, _ALSO_SEND, _SEND_THIS_TO)
    )


def _route(folded: str) -> tuple[str, str | None]:
    for pattern, tool, reason in _RULES:
        if pattern.search(folded):
            if pattern is _SENDING and _only_mentions_sending(folded):
                continue
            return tool, reason
    return "answer_from_documents", None


def select_by_rules(question: str, bills: list[BillRef], housemates: list[str]) -> Selection:
    try:
        tool, reason = _route(_fold(question).strip())
        if tool == "get_bill_facts":
            if is_bill_question(question, bills, housemates):
                question = _without_modal_may(question)
            else:
                tool = "answer_from_documents"
        arguments: dict = {"tool": tool, "document_ref": read_bill(question, bills)}
        if tool == "propose_reminder":
            arguments["days_before_due"] = read_days(question)
        elif tool == "split_bill":
            arguments["people"] = read_people(question, housemates)
            arguments["count"] = read_count(question)
        elif tool == "draft_enquiry":
            arguments["topic"] = read_topic(question)
        elif tool == "decline":
            arguments["decline_reason"] = reason
        return Selection(**arguments)
    except Exception:  # noqa: BLE001 - the router must always answer
        return Selection(tool="answer_from_documents")


def fill_pending(
    pending: Selection, missing: str, reply: str, bills: list[BillRef], housemates: list[str]
) -> Selection | None:
    if missing in ("which_bill", "which_people", "how_many_days"):
        # A reply that is itself a different request is a new request, not the answer. Bill facts count as a
        # different request after "which bill" when the reply is phrased as a question, and after "who" or
        # "how many days" when the reply opens with a question word.
        folded = _fold(reply).strip()
        other, _ = _route(folded)
        if other not in ("answer_from_documents", pending.tool) and (
            other != "get_bill_facts"
            or (missing == "which_bill" and _ASKS.search(folded))
            or (missing != "which_bill" and _OPENS_QUESTION.search(folded))
        ):
            return None
    if missing == "which_bill":
        ref = read_bill(reply, bills)
        return pending.model_copy(update={"document_ref": ref}) if ref else None
    if missing == "which_people":
        people = read_people(reply, housemates)
        return pending.model_copy(update={"people": people}) if people else None
    if missing == "how_many_days":
        days = read_days(reply)
        if days is None:
            bare = re.fullmatch(r"\s*(\d{1,3})\s*", reply)
            days = int(bare[1]) if bare and int(bare[1]) <= 60 else None
        return pending.model_copy(update={"days_before_due": days}) if days is not None else None
    if missing == "what_topic":
        topic = read_topic(reply) or _clean(_straight(reply))[:80].strip()
        if not topic:
            return None
        if select_by_rules(reply, bills, housemates).tool in (
            "propose_reminder",
            "split_bill",
            "draft_enquiry",
            "decline",
        ):
            return None
        return pending.model_copy(update={"topic": topic})
    return None
