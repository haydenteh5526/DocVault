"""The chat uses the days saved in Settings when a reminder request gives none, and says so (issue #35)."""
import time
import uuid
from datetime import date, datetime
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select

from app.dependencies import async_session
from app.models.base import HouseholdPreferences, Reminder, ReminderProposal
from app.schemas.assistant import Selection
from app.services import routines
from app.services.assistant.reminder_times import mentions_time, reminder_days
from app.services.assistant.rules import select_by_rules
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


OVERDUE = "Owner only was due on 23 November 2026, so the date for a reminder before it has already passed."
STOPPED = ("stopped", "Stopped: this bill is overdue.")


@pytest.mark.parametrize("text", [ASK, f"{ASK} 2 days before it's due", f"{ASK} on the due date", f"{ASK} tomorrow"])
@pytest.mark.parametrize("saved", [None, 3])
async def test_an_overdue_bill_gets_a_plain_reply_and_no_proposal(bill, today, text, saved):
    owner_id, _, document_id = bill
    today(date(2026, 11, 24))
    if saved is not None:
        await _save_days(owner_id, saved)
    message = await _ask(owner_id, document_id, text)
    action = message["action"]
    assert message["content"] == OVERDUE
    assert (action["kind"], action["reason"], action["document_id"]) == ("notice", "overdue", str(document_id))
    assert action["pending"] is None and action["missing"] is None and action["proposal"] is None
    assert _steps(message) == [RULES, READ, STOPPED]
    assert await _count(ReminderProposal, document_id) == 0


async def test_a_bill_due_today_is_not_overdue(bill, today):
    owner_id, _, document_id = bill
    today(date(2026, 11, 23))
    message = await _ask(owner_id, document_id, f"{ASK} on the due date")
    assert message["action"]["kind"] == "reminder_proposal"
    assert await _details(document_id) == (0, "2026-11-23")


async def test_an_answer_given_after_the_bill_became_overdue_gets_the_same_reply(bill, today):
    owner_id, _, document_id = bill
    async with _client() as client:
        conversation = await _confirmed_chat(client, owner_id, document_id)
        first = await _say(client, owner_id, conversation, ASK)
        assert first["action"]["missing"] == "how_many_days"
        today(date(2026, 11, 24))
        message = await _say(client, owner_id, conversation, "2")
    assert message["content"] == OVERDUE
    assert _steps(message) == [PENDING_REPLY, READ, STOPPED]
    assert await _count(ReminderProposal, document_id) == 0


async def test_a_number_counted_from_today_asks_and_the_answer_is_used(bill):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    async with _client() as client:
        conversation = await _confirmed_chat(client, owner_id, document_id)
        first = await _say(client, owner_id, conversation, f"{ASK} in two days")
        assert _steps(first) == [RULES, READ, ASKED]
        again = await _say(client, owner_id, conversation, "in two days")
        assert again["action"]["missing"] == "how_many_days"
        assert await _count(ReminderProposal, document_id) == 0
        await _say(client, owner_id, conversation, "2")
    assert await _details(document_id) == (2, "2026-11-21")


async def test_the_days_until_the_bill_is_due_are_not_the_reminders(bill):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    message = await _ask(owner_id, document_id, "Remind me about the Owner only bill due in a week")
    assert await _details(document_id) == (5, "2026-11-18")
    assert _steps(message)[2][0] == "used_setting"


@pytest.mark.parametrize("request_text, kind, days", [
    ("Remind me in two days.", "question", None),
    ("Remind me about the bill due in two days", "reminder_proposal", 5),
    ("Remind me two days before it's due.", "reminder_proposal", 2),
])
async def test_the_number_is_read_from_the_message_that_gave_it(bill, request_text, kind, days):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    async with _client() as client:
        _, conversation = await _two_bills(client, owner_id, document_id)
        first = await _say(client, owner_id, conversation, request_text)
        assert first["action"]["missing"] == "which_bill"
        second = await _say(client, owner_id, conversation, "2")
    assert second["action"]["kind"] == kind
    if days is not None:
        assert (await _details(uuid.UUID(first["action"]["option_ids"][1])))[0] == days


async def test_a_number_the_model_counted_from_today_asks(bill, monkeypatch):
    owner_id, _, document_id = bill
    _fake_model(monkeypatch, (Selection(tool="propose_reminder", days_before_due=21), None))
    message = await _ask(owner_id, document_id, f"{ASK} in three weeks")
    assert message["action"]["missing"] == "how_many_days"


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


TITLES = ("Flat 4 electric", "90", "Monday Gas", "October electricity bill")
SETTING, ASK_DAYS = "setting", "asks"


@pytest.mark.parametrize("text, expected", [
    # No time given.
    ("Remind me about the electric bill", SETTING),
    ("Remind me before this one is due", SETTING),
    ("Remind me to pay the gas bill on time", SETTING),
    ("Good morning, remind me about the gas bill", SETTING),
    # A number of days before the due date.
    ("Remind me two days before it's due", 2),
    ("Remind me a week before", 7),
    ("Remind me on the due date", 0),
    ("Remind me the day it's due", 0),
    ("Remind me 2 days before", 2),
    ("Remind me a couple of days before", 2),
    ("Remind me a day early", 1),
    ("Remind me about the bill due on Friday 2 days before", 2),
    ("My bill is due in two days, remind me 1 day before", 1),
    # A number that counts from today.
    ("Remind me in two days", ASK_DAYS),
    ("Remind me about the gas bill in 2 days", ASK_DAYS),
    ("Remind me in a week", ASK_DAYS),
    ("Remind me in a fortnight", ASK_DAYS),
    ("Remind me in a couple of days", ASK_DAYS),
    ("Remind me two days from now", ASK_DAYS),
    ("Remind me in two days' time", ASK_DAYS),
    ("Remind me within a week", ASK_DAYS),
    ("Remind me a week on Friday", ASK_DAYS),
    ("Remind me in two days, 3 days before it's due", ASK_DAYS),
    ("Remind me in two days about the bill due in a week", ASK_DAYS),
    ("Remind me the gas bill is due in two days", ASK_DAYS),
    ("Remind me about the bill due in a week", SETTING),
    ("Remind me about the bill due in two days", SETTING),
    ("Remind me about the bill that's due in 5 days", SETTING),
    ("My gas bill is due in a week, remind me about it", SETTING),
    ("Remind me about the bill due in 10 days", SETTING),
    ("The bill is due in 10 days. Remind me 3 days before.", 3),
    # A number that can't be used.
    ("Remind me 90 days before", ASK_DAYS),
    ("Remind me 3 weeks before Flat 4 electric is due", ASK_DAYS),
    ("Remind me three weeks before", ASK_DAYS),
    ("Remind me thirty days before", ASK_DAYS),
    ("Remind me two working days before", ASK_DAYS),
    ("Remind me a month before", ASK_DAYS),
    ("Remind me a few days before", ASK_DAYS),
    ("Remind me some days before", ASK_DAYS),
    # A time for the reminder.
    ("Remind me tomorrow", ASK_DAYS),
    ("Remind me about the gas bill tomorrow morning", ASK_DAYS),
    ("Remind me tonight", ASK_DAYS),
    ("Remind me later today", ASK_DAYS),
    ("Remind me on Friday", ASK_DAYS),
    ("Remind me about the gas bill on Friday", ASK_DAYS),
    ("Remind me next Fri", ASK_DAYS),
    ("Remind me next week", ASK_DAYS),
    ("Remind me next month about the gas bill", ASK_DAYS),
    ("Remind me this weekend", ASK_DAYS),
    ("Remind me on 3 January", ASK_DAYS),
    ("Remind me on the 3rd", ASK_DAYS),
    ("Remind me on the first of the month", ASK_DAYS),
    ("Remind me in January about the electricity bill", ASK_DAYS),
    ("Remind me before January", ASK_DAYS),
    ("Remind me the day before", ASK_DAYS),
    ("Remind me the night before it's due", ASK_DAYS),
    ("Remind me just before it's due", ASK_DAYS),
    ("Remind me after the due date", ASK_DAYS),
    ("Remind me at the end of the month", ASK_DAYS),
    ("Remind me at month end", ASK_DAYS),
    ("Remind me in an hour", ASK_DAYS),
    ("Remind me every month", ASK_DAYS),
    ("Remind me after Christmas", ASK_DAYS),
    ("Remind me right now", ASK_DAYS),
    ("Remind me January about the bill", ASK_DAYS),
    ("Remind me in early January about the bill", ASK_DAYS),
    ("Remind me the previous day", ASK_DAYS),
    ("Remind me the week it's due", ASK_DAYS),
    ("Remind me once it's overdue", ASK_DAYS),
    ("Remind me nearer the time", ASK_DAYS),
    ("Remind me as late as possible", ASK_DAYS),
    ("Remind me at lunchtime", ASK_DAYS),
    ("Remind me at 5pm", ASK_DAYS),
    ("Remind me weekly about the gas bill", ASK_DAYS),
    ("Remind me asap", ASK_DAYS),
    # The time belongs to the bill.
    ("Remind me about my monthly gas bill", SETTING),
    ("Remind me about the Friday bill", SETTING),
    ("Remind me about the bill I got yesterday", SETTING),
    ("Remind me about the bill due in 3 weeks", SETTING),
    ("Remind me about the bill due 03/01/2027", SETTING),
    ("May I have a reminder about the gas bill", SETTING),
    ("Remind me about the January electricity bill", SETTING),
    ("Remind me about January's electricity bill", SETTING),
    ("Remind me about the January one", SETTING),
    ("Remind me about the October 2026 bill", SETTING),
    ("Remind me about the bill for January", SETTING),
    ("Remind me before the January bill is due", SETTING),
    ("Remind me about this month's gas bill", SETTING),
    ("Remind me about last month's gas bill", SETTING),
    ("Remind me about the bill from last month", SETTING),
    ("Remind me about the bill due on Friday", SETTING),
    ("Remind me about the bill that's due on Friday", SETTING),
    ("Remind me about the bill due tomorrow", SETTING),
    ("Remind me about the bill due next week", SETTING),
    ("Remind me about the bill due on 3 January", SETTING),
    ("Remind me about the bill due at the end of the month", SETTING),
    ("My gas bill is due on Friday, remind me about it", SETTING),
    ("Remind me about Monday Gas", SETTING),
    ("Remind me about Flat 4 electric", SETTING),
    ("Remind me about the October electricity bill", SETTING),
    # One time for the bill and one for the reminder.
    ("Remind me on Thursday about the bill due on Friday", ASK_DAYS),
    ("Remind me tomorrow about the January electricity bill", ASK_DAYS),
    ("Remind me on Friday about Monday Gas", ASK_DAYS),
    ("My gas bill is due on Friday, remind me tomorrow", ASK_DAYS),
    ("Remind me about the bill due on Friday 90 days before", ASK_DAYS),
    # It can be read either way.
    ("Remind me before it's due on Friday", ASK_DAYS),
    ("Remind me the gas bill is due tomorrow", ASK_DAYS),
    ("Remind me when it's due", ASK_DAYS),
    ("Remind me on Monday Gas", ASK_DAYS),
    ("Remind me about the bill I uploaded on Friday", ASK_DAYS),
    ("Remind me about this month electricity bill", ASK_DAYS),
    ("Remind me about the €45 gas bill", ASK_DAYS),
])
def test_a_time_for_the_reminder_is_never_replaced_by_the_setting(text, expected):
    selection = select_by_rules(text, [], [])
    assert selection.tool == "propose_reminder"
    days = reminder_days(text, list(TITLES), selection.days_before_due)
    if days is not None:
        outcome = days
    else:
        outcome = ASK_DAYS if mentions_time(text, list(TITLES)) else SETTING
    assert outcome == expected


@pytest.mark.parametrize("run", ["due ", "due on the end of ", "january a b ", "in the next ", "remind me ", "1 "])
def test_a_long_message_is_read_quickly(run):
    started = time.perf_counter()
    mentions_time(run * 20_000, list(TITLES))
    assert time.perf_counter() - started < 5


@pytest.mark.parametrize("reply, expected", [
    ("2", SETTING), ("the second one", SETTING), ("October", SETTING), ("the October one", SETTING),
    ("Monday Gas", SETTING), ("the October one, on Friday", ASK_DAYS), ("the October one, 90 days before", ASK_DAYS),
])
def test_a_reply_that_chooses_a_bill_is_not_a_time(reply, expected):
    assert (ASK_DAYS if mentions_time(reply, list(TITLES)) else SETTING) == expected


async def test_a_named_time_asks_in_the_chat(bill):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    message = await _ask(owner_id, document_id, f"{ASK} tomorrow")
    assert _steps(message) == [RULES, READ, ASKED]
    assert await _count(ReminderProposal, document_id) == 0
