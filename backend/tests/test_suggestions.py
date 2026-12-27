"""The questions DocBot offers: only ones the owner's documents can answer, each sent to the real router."""
import uuid
from datetime import date, timedelta
from unittest.mock import patch

import pytest
from sqlalchemy import update

from app.config import settings
from app.dependencies import async_session
from app.models.base import ReminderProposal
from app.services.assistant import suggestions as suggestions_module
from app.services.assistant.bills import owner_bills
from app.services.assistant.turn import run_turn
from tests.fixtures import household_texts
from tests.test_overview import TODAY, _doc, _overview, _proposal, _revision, owner  # noqa: F401

BILL = household_texts.ELECTRICITY_BILL_LIVE
DUE = TODAY + timedelta(days=8)
INSURANCE = "What does my insurance cover?"


async def _bill(user_id, title, due=DUE, kind="Bill"):
    document_id = await _doc(user_id, title, BILL, kind)
    return document_id, await _revision(document_id, BILL, due=due)


async def _questions(user_id, today=TODAY):
    return [s.question for s in (await _overview(user_id, today)).suggestions]


def _both(title):
    return [f"When is {title} due?", f"Remind me 3 days before {title} is due"]


async def test_nothing_to_suggest(owner):  # noqa: F811
    assert await _questions(owner) == []
    await _doc(owner, "Washer manual", household_texts.WASHER_MANUAL, "Manual")
    await _doc(owner, "Unconfirmed bill", BILL, "Bill")
    assert await _questions(owner) == []


async def test_the_next_confirmed_bill(owner):  # noqa: F811
    await _bill(owner, "Later bill", DUE + timedelta(days=5))
    await _bill(owner, "Broadband bill")
    await _bill(owner, "Paid bill", TODAY - timedelta(days=1))
    assert await _questions(owner) == _both("Broadband bill")


async def test_a_past_bill_is_not_suggested(owner):  # noqa: F811
    await _bill(owner, "Paid bill", TODAY - timedelta(days=1))
    assert await _questions(owner) == []


@pytest.mark.parametrize(("days", "count"), [(0, 1), (2, 1), (3, 2)])
async def test_a_reminder_needs_three_days(owner, days, count):  # noqa: F811
    await _bill(owner, "Broadband bill", TODAY + timedelta(days=days))
    assert await _questions(owner) == _both("Broadband bill")[:count]


@pytest.mark.parametrize(("status", "count"), [("pending", 1), ("saved", 1), ("cancelled", 2)])
async def test_a_waiting_or_saved_reminder_is_not_suggested_again(owner, status, count):  # noqa: F811
    document_id, revision_id = await _bill(owner, "Broadband bill")
    proposal_id = await _proposal(document_id, owner, revision_id)
    async with async_session() as db:
        await db.execute(update(ReminderProposal).where(ReminderProposal.id == proposal_id).values(status=status))
        await db.commit()
    assert await _questions(owner) == _both("Broadband bill")[:count]


async def test_insurance(owner):  # noqa: F811
    await _doc(owner, "Unread policy", None, "Insurance", status="processing")
    assert await _questions(owner) == []
    await _doc(owner, "Home insurance", household_texts.HOME_INSURANCE_RENEWAL, "Insurance")
    assert await _questions(owner) == [INSURANCE]
    await _bill(owner, "Broadband bill")
    assert await _questions(owner) == [*_both("Broadband bill"), INSURANCE]


async def test_two_bills_with_one_title_are_not_suggested(owner):  # noqa: F811
    await _bill(owner, "Broadband bill")
    await _doc(owner, "broadband BILL", BILL, "Bill")
    assert await _questions(owner) == []
    # The next bill that can be told apart is offered instead.
    await _bill(owner, "Gas bill", DUE + timedelta(days=5))
    assert await _questions(owner) == _both("Gas bill")


async def test_a_long_title_is_shortened_on_the_button_only(owner):  # noqa: F811
    fits, long = "B" * 40, "Synthetic broadband bill for the flat in Athlone"
    await _bill(owner, long)
    [due, remind] = (await _overview(owner)).suggestions
    assert due.label == "When is Synthetic broadband bill for the flat i… due?"
    assert remind.label == "Remind me 3 days before Synthetic broadband bill for the flat i… is due"
    assert [due.question, remind.question] == _both(long)
    await _bill(owner, fits, DUE - timedelta(days=1))
    assert (await _overview(owner)).suggestions[0].label == f"When is {fits} due?"


@pytest.mark.parametrize("title", ["Split system bill", "Reminder service bill", "October and November bill", "?"])
async def test_a_title_the_router_would_misread_is_not_suggested(owner, title):  # noqa: F811
    await _bill(owner, title)
    assert f"When is {title} due?" not in await _questions(owner)


async def test_another_account_sees_no_suggestions(owner):  # noqa: F811
    await _bill(owner, "Broadband bill")
    assert await _questions(uuid.uuid4()) == []


async def test_the_bills_are_numbered_as_a_chat_numbers_them(owner):  # noqa: F811
    await _bill(owner, "Confirmed, now a receipt", kind="Receipt")
    await _doc(owner, "Unconfirmed bill", BILL, None)
    await _doc(owner, "Washer manual", household_texts.WASHER_MANUAL, "Manual")
    await _doc(owner, "Still reading", BILL, "Bill", status="processing")
    for number in range(10):
        await _bill(owner, f"Bill {number}", DUE + timedelta(days=number))
    with patch("app.services.overview.suggest", wraps=suggestions_module.suggest) as spy:
        await _overview(owner)
    async with async_session() as db:
        expected = [(bill.ref, bill.title) for bill in await owner_bills(db, owner)]
    assert [(bill.ref, bill.title) for bill in spy.call_args.args[0]] == expected
    assert len(expected) == 10


@pytest.mark.parametrize("title", [
    "Broadband bill",
    "synthetic-broadband-bill.pdf",
    "Linkline Broadband bill — November 2026",
    "Email hosting bill",
    "O'Brien's €45 (gas) bill",
])
async def test_each_bill_suggestion_reaches_its_tool_and_bill(owner, monkeypatch, title):  # noqa: F811
    monkeypatch.setattr(settings, "ASSISTANT_MODEL", "")
    due = date.today() + timedelta(days=20)
    document_id, _ = await _bill(owner, title, due)
    await _bill(owner, "Water bill", due + timedelta(days=9))
    await _doc(owner, "Unconfirmed bill", BILL, "Bill")
    questions = await _questions(owner, date.today())
    assert questions == _both(title)
    for question, kind in zip(questions, ["bill_facts", "reminder_proposal"]):
        async with async_session() as db:
            action = (await run_turn(db, owner, question, None, [])).action
        assert (action.kind, action.document_id, action.meta.selector) == (kind, document_id, "rules")
    assert action.proposal.details.days_before_due == 3
