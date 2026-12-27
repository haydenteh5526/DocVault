"""The chat uses the days saved in Settings when a reminder request gives none, and says so (issue #35)."""
import uuid
from datetime import date, datetime
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select

from app.dependencies import async_session
from app.models.base import HouseholdPreferences, Reminder, ReminderProposal
from app.schemas.assistant import Selection
from app.services import routines
from app.services.assistant.rules import mentions_days
from tests.accounts import create_users_and_document, delete_users
from tests.test_assistant_turn import (
    BILL,
    READ,
    RULES,
    _chat,
    _client,
    _confirmed_chat,
    _count,
    _fake_model,
    _say,
    _steps,
    _two_bills,
)
from tests.test_reminders import _confirm as _confirm_due

ASK = "Remind me about the Owner only bill"  # due on 23 November 2026
PENDING_REPLY = ("understood", "Took your reply as the answer to the last question.")
ASKED = ("asked", "Asked how many days before the due date.")
PROPOSED = ("proposed", "Prepared reminder proposal 1 for your approval.")


@pytest.fixture
async def bill():
    owner_id, other_id, document_id = await create_users_and_document(raw_text=BILL)
    yield owner_id, other_id, document_id
    await delete_users(owner_id, other_id)


@pytest.fixture(autouse=True)
def today(monkeypatch):
    def set_today(value):
        monkeypatch.setattr("app.services.assistant.tools.irish_today", lambda: value)

    set_today(date(2026, 11, 10))
    return set_today


async def _save_days(user_id, days):
    async with async_session() as db:
        db.add(HouseholdPreferences(user_id=user_id, reminder_days_before_due=days))
        await db.commit()


async def _details(document_id):
    async with async_session() as db:
        query = select(ReminderProposal.details).where(ReminderProposal.document_id == document_id)
        details = (await db.execute(query)).scalar_one()
    return details["days_before_due"], details["remind_on"]


async def _ask(owner_id, document_id, text=ASK):
    async with _client() as client:
        conversation = await _confirmed_chat(client, owner_id, document_id)
        return await _say(client, owner_id, conversation, text)


@pytest.mark.parametrize(
    "days, remind_on, text",
    [
        (5, "2026-11-18", "Used your setting: remind 5 days before the due date."),
        (1, "2026-11-22", "Used your setting: remind 1 day before the due date."),
        (0, "2026-11-23", "Used your setting: remind on the due date."),
        (13, "2026-11-10", "Used your setting: remind 13 days before the due date."),
    ],
)
async def test_the_saved_setting_fills_the_days_and_the_step_says_so(bill, days, remind_on, text):
    owner_id, _, document_id = bill
    await _save_days(owner_id, days)
    message = await _ask(owner_id, document_id)
    assert message["action"]["kind"] == "reminder_proposal"
    assert await _details(document_id) == (days, remind_on)
    assert _steps(message) == [RULES, READ, ("used_setting", text), PROPOSED]
    # The chat proposes; it never saves.
    assert message["action"]["proposal"]["status"] == "pending"
    assert await _count(Reminder, document_id) == 0


async def test_no_saved_setting_still_asks_and_uses_no_default(bill):
    owner_id, _, document_id = bill
    message = await _ask(owner_id, document_id)
    assert message["action"]["missing"] == "how_many_days"
    assert _steps(message) == [RULES, READ, ASKED]
    assert await _count(ReminderProposal, document_id) == 0


async def test_another_accounts_setting_is_never_read(bill):
    owner_id, other_id, document_id = bill
    await _save_days(other_id, 5)
    message = await _ask(owner_id, document_id)
    assert message["action"]["missing"] == "how_many_days"
    assert await _count(ReminderProposal, document_id) == 0


async def test_a_number_in_the_message_beats_the_setting(bill):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    message = await _ask(owner_id, document_id, f"{ASK} 2 days before it's due")
    assert await _details(document_id) == (2, "2026-11-21")
    assert _steps(message) == [RULES, READ, PROPOSED]


async def test_a_number_in_the_reply_to_the_question_beats_the_setting(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        conversation = await _confirmed_chat(client, owner_id, document_id)
        await _say(client, owner_id, conversation, ASK)
        await _save_days(owner_id, 5)
        message = await _say(client, owner_id, conversation, "2")
    assert await _details(document_id) == (2, "2026-11-21")
    assert _steps(message) == [PENDING_REPLY, READ, PROPOSED]


async def test_a_number_the_router_cannot_use_asks_instead_of_using_the_setting(bill):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    message = await _ask(owner_id, document_id, f"{ASK} 90 days before it's due")
    assert message["action"]["missing"] == "how_many_days"
    assert await _count(ReminderProposal, document_id) == 0


async def test_a_number_the_model_left_out_asks_instead_of_using_the_setting(bill, monkeypatch):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    _fake_model(monkeypatch, (Selection(tool="propose_reminder"), None))
    message = await _ask(owner_id, document_id, f"{ASK} 2 days before it's due")
    assert message["action"]["missing"] == "how_many_days"
    assert await _count(ReminderProposal, document_id) == 0


@pytest.mark.parametrize("request_text, kind", [
    ("Remind me before it's due.", "reminder_proposal"),
    ("Remind me 90 days before it's due.", "question"),
])
async def test_choosing_a_bill_from_the_list_keeps_what_the_first_message_said(bill, request_text, kind):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    async with _client() as client:
        await _two_bills(client, owner_id, document_id)
        conversation = await _chat(client, owner_id)
        first = await _say(client, owner_id, conversation, request_text)
        assert first["action"]["missing"] == "which_bill"
        # A list number is the choice of a bill, not a number of days.
        second = await _say(client, owner_id, conversation, "2")
    assert second["action"]["kind"] == kind
    chosen = uuid.UUID(first["action"]["option_ids"][1])
    if kind == "reminder_proposal":
        assert await _details(chosen) == (5, "2026-11-18")
    else:
        assert second["action"]["missing"] == "how_many_days"
        assert await _count(ReminderProposal, chosen) == 0


@pytest.mark.parametrize("now, saved, left, text", [
    (date(2026, 11, 21), 3, 2, "Your setting is 3 days before, but the bill is due sooner, so the reminder is for today."),
    (date(2026, 11, 23), 3, 0, "Your setting is 3 days before, but the bill is due sooner, so the reminder is for today."),
    (date(2026, 11, 23), 1, 0, "Your setting is 1 day before, but the bill is due sooner, so the reminder is for today."),
    (date(2026, 11, 23), 0, 0, "Used your setting: remind on the due date."),
])
async def test_a_bill_due_sooner_than_the_setting_is_for_today(bill, today, now, saved, left, text):
    owner_id, _, document_id = bill
    today(now)
    await _save_days(owner_id, saved)
    message = await _ask(owner_id, document_id)
    assert await _details(document_id) == (left, now.isoformat())
    assert _steps(message) == [RULES, READ, ("used_setting", text), PROPOSED]


async def test_an_overdue_bill_asks(bill, today):
    owner_id, _, document_id = bill
    today(date(2026, 11, 24))
    await _save_days(owner_id, 3)
    message = await _ask(owner_id, document_id)
    assert message["action"]["missing"] == "how_many_days"
    assert _steps(message) == [RULES, READ, ASKED]
    assert await _count(ReminderProposal, document_id) == 0


async def test_the_day_changes_at_midnight_in_ireland(bill, monkeypatch):
    class FrozenDateTime(datetime):
        @classmethod
        def now(cls, tz=None):
            # 23:30 UTC on 9 June is already 10 June in Dublin (UTC+1).
            return datetime(2026, 6, 9, 23, 30, tzinfo=ZoneInfo("UTC")).astimezone(tz)

    monkeypatch.undo()  # use the real date function, with the clock stopped
    monkeypatch.setattr(routines, "datetime", FrozenDateTime)
    owner_id, _, document_id = bill
    await _save_days(owner_id, 1)
    async with _client() as client:
        await _confirm_due(client, document_id, owner_id, due_date="2026-06-10")
        message = await _say(client, owner_id, await _chat(client, owner_id), ASK)
    # Due today in Ireland. Counted in UTC there would still be a day left.
    assert await _details(document_id) == (0, "2026-06-10")
    assert _steps(message)[2][1].startswith("Your setting is 1 day before, but")


async def test_a_waiting_proposal_does_not_claim_the_setting_was_used(bill):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    async with _client() as client:
        conversation = await _confirmed_chat(client, owner_id, document_id)
        await _say(client, owner_id, conversation, ASK)
        message = await _say(client, owner_id, conversation, ASK)
    assert message["action"]["reason"] == "proposal_pending"
    assert _steps(message) == [RULES, READ, ("stopped", "Stopped: a proposal was already waiting.")]


async def test_a_bill_confirmed_again_meanwhile_does_not_get_days_counted_from_the_old_date(bill, monkeypatch):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)

    async def newer_numbers(db, document_id):
        return (2, 0, 0)

    monkeypatch.setattr("app.services.assistant.tools.current_request_numbers", newer_numbers)
    calls = []
    monkeypatch.setattr("app.services.assistant.tools.propose_reminder", lambda *args, **kwargs: calls.append(args))
    message = await _ask(owner_id, document_id)
    assert message["action"]["reason"] == "changed" and calls == []
    assert _steps(message) == [RULES, READ, ("stopped", "Stopped: the bill changed.")]


@pytest.mark.parametrize("text, expected", [
    ("Remind me about the electric bill", False),
    ("Remind me before this one is due", False),
    ("Remind me about the October 2026 bill", False),
    ("Remind me about Flat 4 electric", False),
    ("the second one", False),
    ("Remind me 90 days before", True),
    ("Remind me 3 weeks before Flat 4 electric is due", True),
    ("Remind me three weeks before", True),
    ("Remind me thirty days before", True),
    ("Remind me two working days before", True),
    ("Remind me a month before", True),
    ("Remind me a few days before", True),
    ("Remind me the day before", True),
    ("Remind me on the due date", True),
    ("Remind me on 20 November", True),
])
def test_what_counts_as_the_owner_giving_a_number(text, expected):
    assert mentions_days(text, ["Flat 4 electric", "90"]) is expected
