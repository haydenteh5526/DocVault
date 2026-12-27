"""Which bill a reminder is for: generated conversations against one rule, and the rule's own cases (issue #35)."""
import itertools
import random
import re
import uuid
from collections import Counter
from datetime import date, datetime
from types import SimpleNamespace

import pytest

from app.schemas.reminder import ReminderDetails, ReminderProposalOut
from app.services.assistant import tools, turn
from app.services.assistant.bills import BillRef
from app.services.assistant.which_bill import bill_for_reminder
from app.services.rag_service import RAGResult
from tests.test_assistant_saved_days import UNDERSTOOD

SEED, CONVERSATIONS = 20261228, 40_000
TODAY = date(2026, 12, 28)
DECEMBER = (date(2027, 1, 6), date(2026, 12, 1), date(2026, 12, 31))  # due, then the billing period
JANUARY = (date(2027, 2, 6), date(2027, 1, 1), date(2027, 1, 31))
MAY = (date(2027, 6, 6), date(2027, 5, 1), date(2027, 5, 31))
# Each title with the kinds and months in it, written by hand so the check doesn't use the code it checks.
TITLES = {
    "Electricity bill": ({"electric"}, set()),
    "City electricity bill": ({"electric"}, set()),
    "City electric bill": ({"electric"}, set()),
    "Gas bill": ({"gas"}, set()),
    "River gas bill": ({"gas"}, set()),
    "Vodafone": (set(), set()),
    "Vodafone mobile": ({"mobile"}, set()),
    "Eir phone": ({"phone"}, set()),
    "January Vodafone": (set(), {"january"}),
    "December electricity bill": ({"electric"}, {"december"}),
    "January electricity bill": ({"electric"}, {"january"}),
    "January electric bill": ({"electric"}, {"january"}),
    "January gas bill": ({"gas"}, {"january"}),
    "December water": ({"water"}, {"december"}),
    "ESB": (set(), set()),
    "Eir broadband": ({"broadband"}, set()),
    "Internet at home": ({"internet"}, set()),
    "May rent": ({"rent"}, {"may"}),
    # Titles with everyday words in them.
    "Good Energy": (set(), set()),
    "First Utility gas bill": ({"gas"}, set()),
    "Rent a week before": ({"rent"}, set()),
}
# Two words for one kind. The owner's own word comes first, if a title has it.
TWINS = {"phone": "mobile", "mobile": "phone", "internet": "broadband", "broadband": "internet"}
NOTHING = (set(), set(), None)


def _names(account):
    """The usual ways to name a bill in this account: (words, kinds, months, title written out)."""
    kinds = sorted({kind for title in account for kind in TITLES[title][0]})
    months = sorted({month for title in account for month in TITLES[title][1]})
    names = [("this bill", *NOTHING), ("it", *NOTHING)]
    names += [(words, *TITLES[title], title) for title in account for words in (title, f"the {title}")]
    for kind in kinds:
        said = [(kind, kind), ("electricity", kind)] if kind == "electric" else [(kind, kind)]
        said += [(TWINS[kind], TWINS[kind])] if kind in TWINS else []
        names += [(f"the {word} {noun}", {means}, set(), None) for word, means in said for noun in ("bill", "one")]
        names += [(f"the {month.title()} {word} bill", {means}, {month}, None) for word, means in said for month in months]
    names += [(f"the {month.title()} {noun}", set(), {month}, None) for month in months for noun in ("bill", "one")]
    return names


# Each with the number of days it gives, None for no time, or UNUSABLE for a time DocBot has to ask about.
UNUSABLE = "unusable"
REQUESTS = (
    ("Remind me about {}", None), ("Remind me about {} 2 days before", 2), ("Remind me 2 days before {} is due", 2),
    ("Set a reminder for {}", None), ("Nudge me about {}, 3 days before", 3), ("Remind me about {} tomorrow", UNUSABLE),
    ("Remind me to pay {} a week before", 7), ("Remind me about {} on the due date", 0),
    ("Good morning, remind me about {}", None), ("Remind me 2 days before", 2),
    # A calendar date or "May I" is not a month that names a bill.
    ("Remind me on 3 January", UNUSABLE), ("Remind me January 3rd", UNUSABLE), ("Remind me in January", UNUSABLE),
    ("Remind me about {} on 3 January", UNUSABLE), ("May I have a reminder about {}?", UNUSABLE),
)
CHOICES = (
    ("{}", None), ("{} 5 days before", 5), ("Remind me about {} 5 days before", 5), ("on 3 January", UNUSABLE),
    ("number", None), ("number", None),
)
ANSWERS = (
    ("2", 2), ("2 days before {} is due", 2), ("Remind me about {} 2 days before", 2), ("{}", None),
    ("Remind me about {}", None),
)
ORDINALS = ("the first one", "the second one", "the third one")


class Chat:
    """`run_turn` over bills in memory. `account` holds titles, newest first.

    `panel` is the title of the document whose own Ask AI chat this is. Such a chat never moves to another bill.
    """

    def __init__(self, monkeypatch, account, setting=None, panel=None):
        self.bills = [
            BillRef(f"bill-{n}", SimpleNamespace(id=uuid.UUID(int=n), raw_text=""), title)
            for n, title in enumerate(account, start=1)
        ]
        self.titles = {bill.document.id: bill.title for bill in self.bills}
        self.earlier, self.panel = [], panel and next(b.document.id for b in self.bills if b.title == panel)

        async def owner_bills(db, user_id):
            return self.bills

        async def nobody(db, user_id):
            return []

        async def latest_revision(db, document_id):
            title = self.titles[document_id]
            due, start, end = JANUARY if "January" in title else MAY if "May" in title else DECEMBER
            return SimpleNamespace(
                revision_number=1, due_date=due, billing_period_start=start, billing_period_end=end,
                amount_due="10.00", evidence=None,
            )

        async def preferences(db, user_id):
            return SimpleNamespace(reminder_days_before_due=setting) if setting is not None else None

        async def numbers(db, document_id):
            return 1, 0, 0

        async def propose(db, document, user_id, request, source):
            revision = await latest_revision(db, document.id)
            details = ReminderDetails(
                bill_revision=1, amount_due="10.00", due_date=revision.due_date, split=None, remind_on=revision.due_date,
                billing_period_start=revision.billing_period_start, billing_period_end=revision.billing_period_end,
                days_before_due=request.days_before_due,
            )
            return ReminderProposalOut(
                id=uuid.uuid4(), document_id=document.id, proposal_number=1, action="bill_reminder", source="assistant",
                status="pending", inputs_changed=None, details=details, reminder=None, history=[],
                created_at=datetime(2026, 12, 28), decided_at=None,
            )

        async def search(**kwargs):
            return RAGResult("Nothing found.", [])

        monkeypatch.setattr(turn, "owner_bills", owner_bills)
        monkeypatch.setattr(turn, "list_housemates", nobody)
        monkeypatch.setattr(turn, "latest_revision", latest_revision)
        monkeypatch.setattr(tools, "latest_revision", latest_revision)
        monkeypatch.setattr(tools, "get_preferences_row", preferences)
        monkeypatch.setattr(tools, "current_request_numbers", numbers)
        monkeypatch.setattr(tools, "propose_reminder", propose)
        monkeypatch.setattr(tools, "generate_rag_answer", search)
        monkeypatch.setattr(tools, "irish_today", lambda: TODAY)

    async def say(self, text):
        result = await turn.run_turn(None, uuid.UUID(int=0), text, self.panel, self.earlier, "A bill", only_scope=self.panel is not None)
        self.earlier += [
            SimpleNamespace(role="user", content=text, action=None),
            SimpleNamespace(role="assistant", content=result.content, action=result.action.model_dump(mode="json")),
        ]
        return result.action

    def about(self, action):
        return self.titles.get(action.document_id)


def _broken(card, account, kinds, months, written):
    """The one rule, without the code under test: why this card is for the wrong bill, or None."""
    if written and card != written:
        return "another title was written out"
    in_titles = set().union(*(TITLES[title][0] for title in account))
    kinds = {kind if kind in in_titles else TWINS.get(kind, kind) for kind in kinds}
    lacks = kinds - TITLES[card][0], months - TITLES[card][1]
    for other in account:
        if lacks[1] & TITLES[other][1]:
            return "another bill has the month"
        if lacks[0] & TITLES[other][0]:
            return "another bill has the kind"
    return None


async def _converse(rng, monkeypatch, account, way_in):
    """One conversation. Returns the messages, the card's title or None, and what went wrong, if anything."""
    names, first, setting = _names(account), rng.choice(account), rng.choice([None, 5])
    chat = Chat(monkeypatch, account, setting, first if way_in == "panel" else None)
    said, chose = [], (*TITLES[first], first) if way_in == "panel" else NOTHING
    if way_in in ("facts", "question", "facts_which"):
        opening = {"facts": f"How much is {first}?", "question": f"Remind me about {first} tomorrow"}
        said.append(opening.get(way_in, "How much is it?"))
        action = await chat.say(said[-1])
        if way_in == "facts_which":
            assert action.missing == "which_bill"
        elif chat.about(action) != first:
            return said, None, None  # the way in failed, so there's no earlier bill to test against
        else:
            chose = (*TITLES[first], first)
    shapes = REQUESTS if way_in != "question" else (*REQUESTS, *ANSWERS)
    given, plain = None, way_in != "question"  # the number for this request, and whether all of it is simple to read
    for _ in range(6):
        words, *named = rng.choice(names)
        shape, days = rng.choice(shapes)
        picked = None
        if shapes is not REQUESTS and rng.random() < 0.08:
            # Another tool in between ends the request, with its number.
            other = first if way_in == "panel" else rng.choice(account)
            said.append(f"How much is {other}?")
            if chat.about(await chat.say(said[-1])) != other:
                return said, None, None
            chose, shapes, given, plain = (*TITLES[other], other), REQUESTS, None, True
            continue
        if shape == "number":
            n = rng.randrange(len(account))
            text, picked = rng.choice([str(n + 1), ORDINALS[n]]), account[n]
            plain = plain and chose[2] in (None, picked)  # another title was written out before this choice
            chose = (*TITLES[picked], picked)
        else:
            text = shape.format(words)
            if "{}" in shape and tuple(named) != NOTHING:
                chose = tuple(named)
                plain = plain and named[2] is not None
        if days == UNUSABLE:
            plain = False
        elif days is not None:
            given = days
        said.append(text)
        action = await chat.say(text)
        if way_in == "panel" and chat.about(action) not in (None, first):
            return said, chat.about(action), "a document's own chat moved to another bill"
        if action.reason == "other_bill":
            # "The electricity bill" also writes out the title "Electricity bill".
            written_out = any(title != first and title.lower() in text.lower() for title in account)
            if way_in != "panel" or not written_out and _broken(first, account, *chose) is None:
                return said, None, "said another bill was meant when it wasn't"
            chose, shapes, given, plain = (*TITLES[first], first), REQUESTS, None, True
            continue
        if action.kind == "reminder_proposal":
            card, expected = chat.about(action), setting if given is None else given
            if chose == NOTHING:
                return said, card, "nobody chose a bill"
            if action.proposal.details.days_before_due != expected:
                return said, card, f"the days are {action.proposal.details.days_before_due}, not {expected}"
            return said, card, _broken(card, account, *chose)
        if action.kind != "question":
            return said, None, None
        if action.missing == "which_bill" and (picked or "{}" in shape and named[2]):
            # "Pay May rent a week before" also writes out the title "Rent a week before", so asking is right.
            if picked or not any(title.lower() in text.lower() and title.lower() not in words.lower() for title in account):
                return said, None, "asked which bill after a choice or a full title"
        if action.missing == "how_many_days":
            if plain and (given is not None or setting is not None):
                return said, None, "asked for days it had"
            given, plain = None, False  # DocBot asks afresh, so an earlier number is forgotten
        # The last answer to "how many days?" is often just "2".
        shapes = CHOICES if action.missing == "which_bill" else (*ANSWERS, *[("2", 2)] * 3)
    return said, None, None


async def test_a_card_is_never_for_another_bill_than_the_one_named(monkeypatch):
    rng = random.Random(SEED)
    accounts = list(itertools.permutations(TITLES, 2)) + rng.sample(list(itertools.permutations(TITLES, 3)), 200)
    ways = ("new", "facts", "question", "panel", "facts_which")
    cards, broken = Counter(), {}
    for n in range(CONVERSATIONS):
        account, way_in = accounts[n % len(accounts)], rng.choice(ways)
        with monkeypatch.context() as patch:
            said, card, why = await _converse(rng, patch, account, way_in)
        cards[way_in, card is not None] += 1
        if why:
            broken.setdefault(why, []).append((way_in, account, said, card))
    shares = {way: round(cards[way, True] / (cards[way, True] + cards[way, False]), 2) for way in ways}
    print(f"seed {SEED}, {CONVERSATIONS} conversations over {len(accounts)} accounts, share ending in a card {shares}")
    print({why: len(found) for why, found in broken.items()})
    assert not broken, {why: min(found, key=lambda item: len(item[2])) for why, found in broken.items()}
    assert min(shares.values()) > 0.5  # it can't pass by always asking


@pytest.mark.parametrize("account, said, expected", [
    # The code re-check: a month two bills share, a choice with another bill's kind, and a title inside another.
    (("December electricity bill", "January electric bill", "January gas bill"),
     ["How much is the December electricity bill?", "Remind me about the January electricity bill 2 days before"], "which_bill"),
    (("December electricity bill", "January electricity bill", "January gas bill"),
     ["Remind me about the December electricity bill tomorrow", "Remind me about the January bill 2 days before"], "which_bill"),
    (("City electric bill", "January Vodafone"), ["Remind me 2 days before", "the January electric bill"], "which_bill"),
    (("Electricity bill", "City electricity bill"),
     ["How much is the Electricity bill?", "Remind me about the City electricity bill 2 days before"], "City electricity bill"),
    (("Electricity bill", "City electricity bill"),
     ["Remind me about the Electricity bill tomorrow", "Remind me about the City electricity bill 2 days before"],
     "City electricity bill"),
    (("Gas bill", "River gas bill"), ["Remind me 2 days before", "River gas bill"], "River gas bill"),
    (("Gas bill", "River gas bill"), ["Remind me 2 days before", "Remind me about the River gas bill 5 days before"],
     "River gas bill"),
    (("Vodafone", "Vodafone mobile"), ["How much is Vodafone?", "Remind me about Vodafone mobile 2 days before"],
     "Vodafone mobile"),
    # Part of a title that is neither a kind nor a month.
    (("City electric bill", "January Vodafone"),
     ["How much is City electric bill?", "Remind me about the Vodafone bill 2 days before"], "which_bill"),
    (("December electricity bill", "January gas bill"),
     ["How much is December electricity bill?", "Remind me about the Jan bill 2 days before"], "which_bill"),
])
@pytest.mark.parametrize("backwards", [False, True])
async def test_the_bill_that_was_named(monkeypatch, account, said, expected, backwards):
    chat = Chat(monkeypatch, account[::-1] if backwards else account)
    for text in said:
        action = await chat.say(text)
    if expected == "which_bill":
        assert (action.missing, action.proposal) == ("which_bill", None)
    else:
        assert (action.kind, chat.about(action)) == ("reminder_proposal", expected)


def _bills(*titles):
    return [BillRef(f"bill-{n}", SimpleNamespace(id=n), title) for n, title in enumerate(titles, start=1)]


@pytest.mark.parametrize("titles, otherwise, message, expected", [
    (("Vodafone", "River gas bill"), 0, "Remind me about this bill", 0),
    (("Vodafone", "City electric bill"), 0, "Remind me about the gas bill", 0),  # nobody has gas
    (("Vodafone", "River gas bill"), 0, "Remind me about the gas bill", None),
    (("Vodafone", "River gas bill"), None, "Remind me about River gas bill", 1),
    (("Vodafone", "River gas bill"), None, "Remind me about the gas bill", None),
    (("Gas bill", "Gas bill"), 0, "Remind me about the Gas bill", None),
    (("Gas bill", "Electricity bill"), 0, "Remind me about the Gas bill and the Electricity bill", None),
    (("Vodafone", "River gas bill"), 0, "Remind me about Vodafone and the gas bill", None),
    # A month that belongs to a time is not a bill, unless a bill word follows it.
    (("December electricity bill", "January gas bill"), 0, "Remind me on 3 January", 0),
    (("December electricity bill", "January gas bill"), 0, "Remind me January 3rd", 0),
    (("December electricity bill", "January gas bill"), 0, "Remind me in January", 0),
    (("December electricity bill", "January gas bill"), 0, "Remind me in the January bill", None),
    (("December electricity bill", "January gas bill"), 0, "5 January bill", None),
    (("December electricity bill", "January gas bill"), 0, "Remind me about January 2 days before", None),
    # Years, and a title that is only a time.
    (("October 2026 rent", "October 2027 rent"), 0, "Remind me about the October 2027 bill", None),
    (("Tomorrow", "River gas bill"), 1, "Remind me tomorrow about the gas bill", 1),
    (("Tomorrow", "River gas bill"), 1, "Remind me about the Tomorrow bill", 0),
    (("Monday bill", "River gas bill"), 1, "Remind me about the Monday bill", 0),
    # Everyday words in a title don't pull a request to it.
    (("Vodafone", "Set top box, two days"), 0, "Set a reminder 2 days before", 0),
    (("Vodafone", "May rent"), 0, "May I have a reminder", 0),
    (("Vodafone", "Eir"), 0, "Remind me two days before their due date", 0),
    (("Vodafone", "River gas bill"), 0, "", 0),
    (("ESB", "Eir broadband"), 0, "Remind me about the internet bill", None),
    (("Vodafone", "Vodafone mobile"), 0, "Remind me about the phone bill", None),
    (("Eir broadband", "ESB"), 0, "Remind me about the internet bill", 0),
    # The owner's own word comes before its twin.
    (("Eir phone", "Vodafone mobile"), 0, "Remind me about the mobile bill", None),
    (("Eir phone", "Vodafone mobile"), 1, "Remind me about the mobile bill", 1),
    (("Eir phone", "Vodafone mobile"), 1, "Remind me about the phone bill", None),
    (("Eir phone", "Vodafone mobile"), 0, "Remind me about the phone bill", 0),
    (("Eir broadband", "Internet at home"), 0, "Remind me about the internet bill", None),
    (("Eir broadband", "Internet at home"), 1, "Remind me about the broadband bill", None),
    (("Internet at home", "Eir broadband"), 0, "Remind me about the internet bill", 0),
    (("City electric bill", "Home electricity"), 0, "Remind me about the electricity bill", 0),
])
def test_the_rule_for_which_bill(titles, otherwise, message, expected):
    bills = _bills(*titles)
    chosen = bill_for_reminder(message, None, None if otherwise is None else bills[otherwise], bills)
    assert chosen == (None if expected is None else bills[expected])


@pytest.mark.parametrize("message, otherwise, expected", [
    ("Remind me about the January bill", 0, 1),
    ("Remind me on 3 January", 0, 0),
    ("Remind me about this bill on 3 January", 0, 0),
    ("Remind me in January", None, None),
    ("Remind me on 3 January about the January bill", 0, 1),
])
def test_the_routers_pick_counts_only_when_the_message_names_it(message, otherwise, expected):
    bills = _bills("December electricity bill", "January gas bill")
    chosen = bill_for_reminder(message, bills[1], None if otherwise is None else bills[otherwise], bills)
    assert chosen == (None if expected is None else bills[expected])


@pytest.mark.parametrize("text", [text for text, _ in UNDERSTOOD])
def test_no_fixed_word_of_a_request_points_to_another_title(text):
    """The rule's everyday words come from the reader's shapes. A new shape can't be forgotten here."""
    city = "City electric bill"
    for word in re.findall(r"[a-z']+", text.lower()):
        if word not in ("city", "electric", "electricity", "january", "october"):
            bills = _bills(city, f"{word} Energy")
            assert bill_for_reminder(text, None, bills[0], bills) == bills[0], word


@pytest.mark.parametrize("reply", [
    "Cancel the reminder", "cancel", "Never mind", "nevermind", "Forget it", "Stop", "No thanks", "No.",
    "Don't remind me", "Actually, cancel the reminder",
])
@pytest.mark.parametrize("asked", ["which_bill", "how_many_days"])
async def test_giving_up_closes_the_question(monkeypatch, reply, asked):
    chat = Chat(monkeypatch, ("City electric bill", "River gas bill"), setting=5)
    await chat.say("How much is City electric bill?")
    first = "Remind me about the gas bill" if asked == "which_bill" else "Remind me tomorrow"
    assert (await chat.say(first)).missing == asked
    action = await chat.say(reply)
    assert (action.kind, action.missing, action.pending, action.reason) == ("notice", None, None, "cancelled")
    assert chat.earlier[-1].content == "OK, I won't prepare a reminder."
    assert [step.text for step in action.trace] == [
        "Took your reply as the answer to the last question.", "Stopped: you cancelled this request.",
    ]


async def test_dont_forget_is_not_giving_up(monkeypatch):
    chat = Chat(monkeypatch, ("City electric bill", "River gas bill"), setting=5)
    await chat.say("Remind me 2 days before")
    action = await chat.say("Don't forget to remind me about River gas bill")
    assert action.reason != "cancelled"


async def test_the_question_names_the_bill_and_its_date(monkeypatch):
    chat = Chat(monkeypatch, ("City electric bill", "River gas bill"))
    await chat.say("Remind me about City electric bill tomorrow")
    assert chat.earlier[-1].content == (
        "How many days before City electric bill is due should I remind you? It's due on 6 January 2027."
    )


async def test_a_number_from_another_subject_is_not_kept(monkeypatch):
    """A local model can send a reply to another tool, which can ask which bill too."""
    chat = Chat(monkeypatch, ("City electric bill", "River gas bill"), setting=5)
    for text in ("How much is it?", "Remind me about this bill"):
        assert (await chat.say(text)).missing == "which_bill"
    card = await chat.say("1")
    assert (chat.about(card), card.proposal.details.days_before_due) == ("City electric bill", 5)

    chat = Chat(monkeypatch, ("City electric bill", "River gas bill"), setting=5)
    for text in ("Remind me 2 days before", "How much is it?", "Remind me about this bill"):
        assert (await chat.say(text)).missing == "which_bill"
    card = await chat.say("1")
    assert (chat.about(card), card.proposal.details.days_before_due) == ("City electric bill", 5)


async def test_which_bill_stays_open_until_a_bill_is_named_and_the_days_survive(monkeypatch):
    chat = Chat(monkeypatch, ("City electric bill", "River gas bill"), setting=5)
    await chat.say("How much is City electric bill?")
    for text in ("Remind me about the gas bill 2 days before", "Remind me about it", "Remind me about this bill"):
        action = await chat.say(text)
        assert (action.missing, action.proposal) == ("which_bill", None)
    card = await chat.say("River gas bill")
    assert (chat.about(card), card.proposal.details.days_before_due) == ("River gas bill", 2)


async def test_the_newest_number_wins_while_which_bill_is_open(monkeypatch):
    chat = Chat(monkeypatch, ("City electric bill", "River gas bill"), setting=5)
    for text in ("Remind me 2 days before", "Remind me 3 days before"):
        assert (await chat.say(text)).missing == "which_bill"
    card = await chat.say("1")
    assert (chat.about(card), card.proposal.details.days_before_due) == ("City electric bill", 3)


ONLY = "This chat is only about Vodafone. To set a reminder for another bill, open it first."


@pytest.mark.parametrize("asked_first", [False, True])
@pytest.mark.parametrize("text", [
    "Remind me about River gas bill 2 days before", "Remind me about the gas bill 2 days before",
    "Remind me about the January bill", "Remind me about Vodafone and the gas bill",
])
async def test_a_documents_own_chat_says_so_when_another_bill_is_named(monkeypatch, text, asked_first):
    chat = Chat(monkeypatch, ("Vodafone", "River gas bill", "January rent"), setting=5, panel="Vodafone")
    if asked_first:
        assert (await chat.say("Remind me tomorrow")).missing == "how_many_days"
    action = await chat.say(text)
    # No button either: it would open the document the owner is already on.
    assert (action.kind, action.reason, action.document_id, action.pending) == ("notice", "other_bill", None, None)
    assert chat.earlier[-1].content == ONLY
    assert action.trace[-1].text == "Stopped: you named another bill."
    card = await chat.say("Remind me about this bill 2 days before")
    assert (chat.about(card), card.proposal.details.days_before_due) == ("Vodafone", 2)


@pytest.mark.parametrize("text", [
    "Remind me 2 days before", "Remind me about Vodafone 2 days before", "Remind me about it 2 days before",
    "Remind me about the water bill 2 days before",  # none of the owner's bills is a water bill
])
async def test_a_documents_own_chat_still_prepares_its_own_reminder(monkeypatch, text):
    chat = Chat(monkeypatch, ("River gas bill", "Vodafone"), panel="Vodafone")
    card = await chat.say(text)
    assert (chat.about(card), card.proposal.details.days_before_due) == ("Vodafone", 2)


async def test_two_documents_with_one_title_keep_their_own_chats(monkeypatch):
    chat = Chat(monkeypatch, ("Gas bill", "Gas bill"), panel="Gas bill")
    chat.panel = chat.bills[1].document.id
    card = await chat.say("Remind me about the Gas bill 2 days before")
    assert card.document_id == chat.bills[1].document.id and card.kind == "reminder_proposal"
