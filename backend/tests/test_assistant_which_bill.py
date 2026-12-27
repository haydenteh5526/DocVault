"""Which bill a reminder is for: generated conversations against one rule, and the rule's own cases (issue #35)."""
import itertools
import random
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

SEED, CONVERSATIONS = 20261228, 40_000
TODAY = date(2026, 12, 28)
DECEMBER = (date(2027, 1, 6), date(2026, 12, 1), date(2026, 12, 31))  # due, then the billing period
JANUARY = (date(2027, 2, 6), date(2027, 1, 1), date(2027, 1, 31))
# Each title with the kinds and months in it, written by hand so the check doesn't use the code it checks.
TITLES = {
    "Electricity bill": ({"electric"}, set()),
    "City electricity bill": ({"electric"}, set()),
    "City electric bill": ({"electric"}, set()),
    "Gas bill": ({"gas"}, set()),
    "River gas bill": ({"gas"}, set()),
    "Vodafone": (set(), set()),
    "Vodafone mobile": (set(), set()),
    "January Vodafone": (set(), {"january"}),
    "December electricity bill": ({"electric"}, {"december"}),
    "January electricity bill": ({"electric"}, {"january"}),
    "January electric bill": ({"electric"}, {"january"}),
    "January gas bill": ({"gas"}, {"january"}),
    "December water": ({"water"}, {"december"}),
}
NOTHING = (set(), set(), None)


def _names(account):
    """The usual ways to name a bill in this account: (words, kinds, months, title written out)."""
    kinds = sorted({kind for title in account for kind in TITLES[title][0]})
    months = sorted({month for title in account for month in TITLES[title][1]})
    names = [("this bill", *NOTHING), ("it", *NOTHING)]
    names += [(words, *TITLES[title], title) for title in account for words in (title, f"the {title}")]
    for kind in kinds:
        said = ["electric", "electricity"] if kind == "electric" else [kind]
        names += [(f"the {word} {noun}", {kind}, set(), None) for word in said for noun in ("bill", "one")]
        names += [(f"the {month.title()} {word} bill", {kind}, {month}, None) for word in said for month in months]
    names += [(f"the {month.title()} {noun}", set(), {month}, None) for month in months for noun in ("bill", "one")]
    return names


REQUESTS = (
    "Remind me about {}", "Remind me about {} 2 days before", "Remind me 2 days before {} is due", "Set a reminder for {}",
    "Nudge me about {}, 3 days before", "Remind me about {} tomorrow", "Remind me to pay {} a week before",
)
CHOICES = ("{}", "{} 5 days before", "Remind me about {} 5 days before", "number")
ANSWERS = ("2", "2 days before {} is due", "Remind me about {} 2 days before", "{}", "Remind me about {}")


class Chat:
    """`run_turn` over bills in memory. `account` holds titles, newest first."""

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
            due, start, end = JANUARY if "January" in self.titles[document_id] else DECEMBER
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
        result = await turn.run_turn(None, uuid.UUID(int=0), text, self.panel, self.earlier, "A bill")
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
    lacks = kinds - TITLES[card][0], months - TITLES[card][1]
    for other in account:
        if lacks[1] & TITLES[other][1]:
            return "another bill has the month"
        if lacks[0] & TITLES[other][0]:
            return "another bill has the kind"
    return None


async def _converse(rng, monkeypatch, account, way_in):
    """One conversation. Returns the messages, the card's title or None, and what is wrong with it, if anything."""
    names, first = _names(account), rng.choice(account)
    chat = Chat(monkeypatch, account, rng.choice([None, 5]), first if way_in == "panel" else None)
    said, chose = [], NOTHING
    if way_in in ("facts", "question"):
        said.append(f"How much is {first}?" if way_in == "facts" else f"Remind me about {first} tomorrow")
        action = await chat.say(said[-1])
        chose = (*TITLES[first], first)
        if chat.about(action) != first:
            return said, None, None  # the way in failed, so there's no earlier bill to test against
    shapes = REQUESTS if way_in != "question" else (*REQUESTS, *ANSWERS)
    for _ in range(5):
        words, *named = rng.choice(names)
        shape = rng.choice(shapes)
        if shape == "number":
            pick = rng.randrange(len(account))
            text, chose = str(pick + 1), (*TITLES[account[pick]], account[pick])
        else:
            text = shape.format(words)
            if "{}" in shape and tuple(named) != NOTHING:
                chose = tuple(named)
        said.append(text)
        action = await chat.say(text)
        if action.kind == "reminder_proposal":
            card = chat.about(action)
            return said, card, _broken(card, account, *chose)
        if action.kind != "question":
            return said, None, None
        # The last answer to "how many days?" is often just "2".
        shapes = CHOICES if action.missing == "which_bill" else (*ANSWERS, "2", "2", "2")
    return said, None, None


async def test_a_card_is_never_for_another_bill_than_the_one_named(monkeypatch):
    rng = random.Random(SEED)
    accounts = list(itertools.permutations(TITLES, 2)) + rng.sample(list(itertools.permutations(TITLES, 3)), 150)
    ways = ("new", "facts", "question", "panel")
    cards, broken = Counter(), {}
    for n in range(CONVERSATIONS):
        account, way_in = accounts[n % len(accounts)], ways[rng.randrange(4)]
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


@pytest.mark.parametrize("titles, used, message, expected", [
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
])
def test_the_rule_for_which_bill(titles, used, message, expected):
    bills = _bills(*titles)
    chosen = bill_for_reminder(message, None if used is None else bills[used], bills)
    assert chosen == (None if expected is None else bills[expected])


@pytest.mark.parametrize("panel", [None, "City electric bill"])
async def test_which_bill_stays_open_until_a_bill_is_named_and_the_days_survive(monkeypatch, panel):
    chat = Chat(monkeypatch, ("City electric bill", "River gas bill"), setting=5, panel=panel)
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
