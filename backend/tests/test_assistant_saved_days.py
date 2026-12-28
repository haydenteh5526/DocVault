"""The chat uses the days saved in Settings when a reminder request gives none, and says so (issue #35)."""
import random
import time
import uuid
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import select

from app.dependencies import async_session
from app.models.base import HouseholdPreferences, Reminder, ReminderProposal
from app.schemas.assistant import Selection
from app.services import routines
from app.services.assistant.bills import owner_bills
from app.services.assistant.reminder_times import read_answer, read_choice, read_reminder
from app.services.assistant.rules import read_list_number, select_by_rules
from app.services.assistant.tools import run_selection
from tests.accounts import create_users_and_document, delete_users
from tests.test_assistant_tools import META
from tests.test_assistant_turn import (
    BILL,
    READ,
    RULES,
    _add_document,
    _chat,
    _client,
    _confirmed_chat,
    _count,
    _fake_model,
    _headers,
    _rename,
    _say,
    _steps,
    _two_bills,
)
from tests.test_reminders import _confirm as _confirm_due

SEED, INSERTIONS = 20261227, 20_000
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


async def test_a_number_the_model_left_out_is_read_from_the_message(bill, monkeypatch):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    _fake_model(monkeypatch, (Selection(tool="propose_reminder"), None))
    message = await _ask(owner_id, document_id, f"{ASK} 2 days before it's due")
    assert message["action"]["kind"] == "reminder_proposal"
    assert await _details(document_id) == (2, "2026-11-21")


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
    (date(2026, 11, 21), 3, 2, "Your setting is 3 days before, but the bill is due sooner, so the reminder is for {today}."),
    (date(2026, 11, 23), 3, 0, "Your setting is 3 days before, but the bill is due sooner, so the reminder is for {today}."),
    (date(2026, 11, 23), 1, 0, "Your setting is 1 day before, but the bill is due sooner, so the reminder is for {today}."),
    (date(2026, 11, 23), 0, 0, "Used your setting: remind on the due date."),
])
async def test_a_bill_due_sooner_than_the_setting_is_for_today(bill, today, now, saved, left, text):
    owner_id, _, document_id = bill
    today(now)
    await _save_days(owner_id, saved)
    message = await _ask(owner_id, document_id)
    assert await _details(document_id) == (left, now.isoformat())
    assert _steps(message) == [RULES, READ, ("used_setting", text.format(today=f"{now.day} November 2026")), PROPOSED]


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


async def test_a_time_that_belongs_to_the_bill_asks(bill):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    message = await _ask(owner_id, document_id, "Remind me about the Owner only bill due in a week")
    assert _steps(message) == [RULES, READ, ASKED]
    assert await _count(ReminderProposal, document_id) == 0


@pytest.mark.parametrize("request_text, kind, days", [
    ("Remind me in two days.", "question", None),
    ("Remind me about the bill due in two days", "question", None),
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


BILL_DATES = (date(2027, 1, 16), date(2026, 10, 1), date(2026, 10, 31))  # due, then the billing period
SETTING, ASKS = "setting", "ask"


def _read(text, title="City electric bill", **kwargs):
    return read_reminder(text, title, BILL_DATES, **kwargs)


def _table(rows):
    return [(text.strip(), expected) for expected, texts in rows for text in texts.strip().splitlines()]


# How people ask, written before the reader. The last seven are requests from the evaluation files.
UNDERSTOOD = _table([
    (SETTING, """
        Remind me about the electric bill
        Remind me about the electricity bill
        Remind me about the City electric bill
        Remind me about City electric bill, please
        Remind me about my City electric bill.
        Remind me about this
        Remind me about it
        Remind me about this one
        Remind me about the electric one
        Remind me to pay City electric bill
        Remind me to pay the electric bill
        Remind me to pay this bill
        Please remind me about this bill
        Hi DocBot, please remind me about my electric bill, thanks!
        Good morning, remind me about the electric bill
        Can you remind me about this bill?
        Could you please remind me to pay it?
        Will you remind me about our electricity bill?
        Set a reminder for City electric bill
        Set a reminder for this bill
        Add a reminder for the January bill
        Create a reminder for my electric bill
        Give me a reminder about the bill
        I need a reminder for this bill
        I'd like a reminder to pay the electric bill
        I want to be reminded about this bill
        Remind me before this one is due
        Remind me before City electric bill is due
        Remind me before the January bill is due
        Remind me before the due date
        Remind me about the bill before it's due
        Remind me about the January electricity bill
        Remind me about the January one
        Remind me about the October 2026 bill
        Nudge me about this bill
        Alert me before it's due
        Notify me about this bill please
        Set me a reminder for this bill
        I would like a reminder for this bill
        I need you to remind me about this bill
        And remind me about this bill
        Also remind me to pay the electric bill
        Remind me before the deadline
        Remind me about this bill, before it's due
        Set up a reminder for this bill
        Can you set up a reminder for City electric bill?
        Reminder for this bill
        Remind me of this bill
        Remind me before due date
        Remind me before it's due."""),
    (2, """
        Remind me 2 days in advance
        Remind me 2 days before due date
        Remind me about this bill 2 days in advance
        Set up a reminder for this bill 2 days before
        Two days before it's due, remind me about the electric bill
        2 days before, remind me to pay this bill
        Two days before the deadline remind me about this bill
        Hi, 2 days early, nudge me about it
        Remind me about the electric bill, 2 days before
        Set a reminder for this bill, 2 days before it's due, please
        Nudge me 2 days before
        Remind me 2 days before the deadline
        Remind me 2 days ahead of the due date
        And remind me two days before it's due.
        Can you nudge me 2 days ahead of the deadline?
        Remind me 2 days before
        REMIND ME 2 DAYS BEFORE!
        Remind me 2 days early
        Remind me 2 days ahead
        Remind me 2 days before the due date
        Remind me two days before City electric bill is due.
        Remind me two days before the electric bill is due
        Remind me about the electric bill 2 days before
        Remind me about City electric bill two days before it's due
        Remind me to pay this bill 2 days early
        Remind me 2 days before about the electric bill
        Set a reminder 2 days before it's due
        Set a reminder for 2 days before it's due
        Set a reminder for this bill 2 days before the due date
        Remind me two days before it's due."""),
    (1, """
        Remind me one day before
        Remind me a day before it's due
        Remind me a day early"""),
    (7, """
        Remind me a week before
        Remind me a week before the October bill is due."""),
    (14, "Remind me two weeks before"),
    (21, "Remind me 3 weeks before the electric bill is due"),
    (0, """
        Remind me on the due date
        Remind me on the day
        Remind me on the day it's due
        Remind me about this bill on the day it's due
        On the due date, remind me about this bill
        Remind me about the electric bill on the due date
        Remind me 0 days before"""),
    (60, "Remind me 60 days before"),
])

# Every other phrasing from the first two lists and the code review.
NOT_UNDERSTOOD = _table([(ASKS, """
    Remind me 90 days before
    Remind me 61 days before
    Remind me nine weeks before
    Remind me thirty days before
    Remind me two working days before
    Remind me a month before
    Remind me a few days before
    Remind me some days before
    Remind me a couple of days before
    Remind me about a week before it's due
    Remind me for a week before it's due
    Remind me the day it's due
    Remind me tomorrow
    Remind me about the gas bill tomorrow morning
    Remind me tonight
    Remind me later today
    Remind me on Friday
    Remind me about the gas bill on Friday
    Remind me next Fri
    Remind me next week
    Remind me next month about the gas bill
    Remind me this weekend
    Remind me on 3 January
    Remind me on the 3rd
    Remind me on the first of the month
    Remind me in January about the electricity bill
    Remind me January about the bill
    Remind me January electric bill
    Remind me in early January about the bill
    Remind me before January
    Remind me before January bill is due
    Remind me the day before
    Remind me the previous day
    Remind me the night before it's due
    Remind me just before it's due
    Remind me after the due date
    Remind me the week it's due
    Remind me once it's overdue
    Remind me nearer the time
    Remind me as late as possible
    Remind me at the end of the month
    Remind me at month end
    Remind me in an hour
    Remind me at 5pm
    Remind me at lunchtime
    Remind me every month
    Remind me weekly about the gas bill
    Remind me after Christmas
    Remind me right now
    Remind me asap
    Remind me in two days
    Remind me about the gas bill in 2 days
    Remind me in a week
    Remind me in a fortnight
    Remind me in a couple of days
    Remind me two days from now
    Remind me in two days' time
    Remind me within a week
    Remind me a week on Friday
    Remind me in two days, 3 days before it's due
    Remind me in two days about the bill due in a week
    Remind me the gas bill is due in two days
    Remind me on Thursday about the bill due on Friday
    Remind me tomorrow about the January electricity bill
    My gas bill is due on Friday, remind me tomorrow
    Remind me about the bill due on Friday 90 days before
    Remind me about the bill due on Friday 2 days before
    My bill is due in two days, remind me 1 day before
    The bill is due in 10 days. Remind me 3 days before.
    Remind me before it's due on Friday
    Remind me the gas bill is due tomorrow
    Remind me when it's due
    Remind me about the bill I uploaded on Friday
    Remind me about this month electricity bill
    Remind me about the €45 gas bill
    Remind me about the gas bill
    Remind me to pay the gas bill on time
    Good morning, remind me about the gas bill
    Morning remind me about the electric bill
    Remind me about my monthly gas bill
    Remind me about the Friday bill
    Remind me about the bill I got yesterday
    May I have a reminder about the gas bill
    Remind me about January's electricity bill
    Remind me about the February electricity bill
    Remind me about the October 2027 bill
    Remind me about the 2026 bill
    Remind me about the bill for January
    Remind me about this month's gas bill
    Remind me about last month's gas bill
    Remind me about the bill from last month
    Remind me about the bill due on Friday
    Remind me about the bill that's due on Friday
    Remind me about the bill due tomorrow
    Remind me about the bill due next week
    Remind me about the bill due in 3 weeks
    Remind me about the bill due in a week
    Remind me about the bill due in two days
    Remind me about the bill due in 10 days
    Remind me about the bill that's due in 5 days
    Remind me about the bill due on 3 January
    Remind me about the bill due 03/01/2027
    Remind me about the bill due at the end of the month
    My gas bill is due on Friday, remind me about it
    My gas bill is due in a week, remind me about it
    Remind me about Monday Gas
    Remind me on Friday about Monday Gas
    Remind me on Monday Gas
    Remind me about the October electricity bill and the rent
    Remind me on the day before it's due
    Remind me on the day after tomorrow
    Remind me 2 days after it's due
    Remind me 2 days later
    Remind me every 2 days
    Remind me once a week
    Remind me 2 days before payday
    Remind me in around 2 days
    Remind me in 2-3 days
    Remind me 2-3 days before
    Remind me 2 to 3 days before
    Remind me 2 or 3 days before
    Remind me in 2 days before I leave
    Remind me 2 days before I need to pay it
    Remind me about the bill due in 5 days before I forget
    Remind me twenty-one days before
    Remind me twenty one days before
    Remind me 2.5 days before
    Remind me 2,5 days before
    Remind me -2 days before
    Remind me - 2 days before
    Remind me +2 days before
    Remind me half a day before
    Remind me 2 days before, 3 days before
    Remind me in 2027
    Remind me on the January due date
    Remind me by the January deadline
    Remind me before Friday's meeting
    Remind me by next week's deadline
    Remind me in Jan
    Remind me before Dec
    Remind me next Oct
    Remind me before Fri
    Remind me till Fri
    Remind me on Weds
    Remind me about the gas bill Fri
    Remind me on the fifteenth
    Remind me by the first
    Remind me about the gas bill now
    Nudge me now
    Remind me shortly
    Remind me immediately
    Remind me in a second
    Remind me in a moment
    Remind me tmrw
    Remind me tomorow
    Remind me about the gas bill I split with Eve
    Remind me after all
    Remind me once
    Remind me about the bill due in a couple of days
    Remind me about the bill due on the 15th of next month
    Remind me about the bill due on Friday the 13th
    Remind me about the bill due on Jan 15
    Remind me about the one from October
    Remind me about the Friday electricity and gas bill
    Morning, remind me about the gas bill
    Remind me about the bill before this one
    Remind me about the bill 2 days before this one
    Remind me 2 days before the rent is due
    Don't remind me about the electric bill
    Remind me early
    Remind me about the gas one
    Remind me about the electric bill, remind me about the gas one
    Remind me 2 days before the rent one is due
    Remind me about... a week before
    Remind me for... a week before
    Remind me about, a week before
    Remind me about the bill for 2 days before
    Remind me about the electric bill and the gas bill
    Remind me about the electric gas bill
    Remind me about the bill that is due
    Remind me about the electric
    Remind me about the bill 2 days before the gas bill is due
    Remind me before
    Remind me
    Remind me please
    Set a reminder
    Remind me; 2 days before
    Remind me 2 days before!!
    Remind me a week before bill 2 is due.
    Remind me, 2 days before
    Remind me 2 days before, about this bill
    Remind me about this bill,, 2 days before
    Remind me about this bill, 2 days before, 3 days before
    Remind me about this bill, remind me 2 days before
    2 days before, remind me about this bill 3 days before
    2 days before, remind me about this bill, 3 days before
    Two days before it's due, remind me about the gas bill
    Two days before, tomorrow, remind me about this bill
    Tomorrow, remind me about this bill
    On Friday, 2 days before, remind me about this bill
    2 days, remind me about this bill
    2 days before it's due, and remind me about this bill
    Tomorrow and remind me about this bill
    Not this one and remind me about this bill
    Remind me about this bill and
    Remind me about this bill and remind me 2 days before
    And also remind me about this bill
    And, remind me about this bill
    And
    Remind me 2 days ahead of
    Remind me 2 days ahead of payday
    Remind me by the deadline
    Remind me about the deadline
    Remind me 2 days after the deadline
    Remind me before the January deadline
    Nudge me
    Notify Ben about this bill
    Set Ben a reminder for this bill
    I need Ben to remind me about this bill
    I don't need you to remind me about this bill
    Remind me about electricity
    Remind me about October"""),
])


@pytest.mark.parametrize("text, expected", UNDERSTOOD + NOT_UNDERSTOOD)
def test_what_docbot_understands(text, expected):
    # The keyword router doesn't know "reminded", so only a local model can send that one here.
    assert expected == ASKS or "reminded" in text or select_by_rules(text, [], []).tool == "propose_reminder"
    assert _read(text) == expected


@pytest.mark.parametrize("text, title, expected", [
    # A title that fills the slot is the bill, even when it holds a word that can be a time.
    ("Remind me about Monday Gas", "Monday Gas", SETTING),
    ("Set a reminder for Monday Gas", "Monday Gas", SETTING),
    ("Remind me to pay Monday Gas", "Monday Gas", SETTING),
    ("Remind me before Monday Gas is due", "Monday Gas", SETTING),
    ("Remind me about the Monday Gas bill 2 days before", "Monday Gas", 2),
    ("Set a reminder for Mon Gas", "Mon Gas", SETTING),
    ("Remind me before Mon Gas is due", "Mon Gas", SETTING),
    ("Remind me about rent early", "Rent early", SETTING),
    ("Remind me about gas Fri", "Gas Fri", SETTING),
    ("Remind me about rent a week before", "Rent a week before", SETTING),
    ("Remind me about rent a week before", "Rent", 7),
    ("Remind me about Flat 4 electric", "Flat 4 electric", SETTING),
    ("Remind me 3 weeks before Flat 4 electric is due", "Flat 4 electric", 21),
    ("Remind me about the October electricity bill", "October electricity bill", SETTING),
    ("Remind me about the Vodafone bill", "Vodafone", SETTING),
    ("Set a reminder for Vodafone", "Vodafone", SETTING),
    ("Remind me two days before Vodafone is due", "Vodafone", 2),
    ("Remind me two days before Playwright card 17668 is due.", "Playwright card 17668", 2),
    ("Remind me about the 30 days notice bill", "30 days notice", SETTING),
    ("Remind me about St. John's (gas), no. 2", "St. John's (gas), no. 2", SETTING),
    # A title made only of times or numbers needs "bill" after it.
    ("Remind me about the Tomorrow bill", "Tomorrow", SETTING),
    ("Remind me about the Monday bill", "Monday bill", SETTING),
    ("Remind me about the 10 January bill 2 days before", "10 January bill", 2),
    ("Remind me about Tomorrow", "Tomorrow", ASKS),
    ("Set a reminder for tomorrow", "Tomorrow", ASKS),
    ("Set a reminder for 10 January", "10 January", ASKS),
    ("Set a reminder for asap", "ASAP", ASKS),
    ("Set a reminder for 5pm", "5pm", ASKS),
    ("Set a reminder for Mon", "Mon", ASKS),
    ("Set a reminder for next Fri", "Next Fri", ASKS),
    ("Remind me before 2 days is due", "2 days", ASKS),
    # Outside the slot, the same words are not the bill.
    ("Remind me on Monday Gas", "Monday Gas", ASKS),
    ("Remind me Monday Gas", "Monday Gas", ASKS),
    ("Remind me on Friday about Monday Gas", "Monday Gas", ASKS),
    ("Remind me on 3 January Electric", "3 January Electric", ASKS),
    ("Remind me before Mon Gas", "Mon Gas", ASKS),
    ("Remind me tomorrow", "Tomorrow", ASKS),
    ("Remind me tonight", "Tonight", ASKS),
    ("Remind me asap", "ASAP", ASKS),
    ("Remind me 2 days before it's due", "2 days", 2),
    ("Remind me 90 days before", "90 days", ASKS),
    ("Remind me about Vodafone", "Eir", ASKS),
    ("Remind me about the electric bill", "Eir", SETTING),
    ("Remind me 2 days before the October gas bill is due", "Eir", 2),
    ("Remind me about the electric gas bill", "Eir", ASKS),
    ("Remind me about the electric bill, gas", "Eir", ASKS),
    ("Remind me about the electric bill 2 days before the gas bill is due", "Eir", ASKS),
    ("2 days before the gas bill is due, remind me about the electric bill", "Eir", ASKS),
    ("Remind me about the electric bill 2 days before the electricity bill is due", "Eir", 2),
    ("Remind me about the gas bill", "Eir electricity", ASKS),
    ("Remind me about the bill", "", SETTING),
])
def test_a_title_is_the_bill_only_in_its_slot(text, title, expected):
    assert _read(text, title) == expected


@pytest.mark.parametrize("reply, expected", [
    ("2", 2), ("2.", 2), ("two", 2), ("0", 0), ("60", 60), ("2 days before", 2), ("a week before", 7),
    ("on the due date", 0), ("Remind me 3 days before", 3),
    ("3 weeks before City electric bill is due", 21), ("two days before the electric bill is due", 2), ("2 days early please", 2),
    ("2 days before the deadline", 2), ("2 days ahead of the deadline", 2), ("nudge me 2 days before", 2),
    ("make it 5 days before", ASKS), ("before it's due", ASKS), ("Remind me about it", ASKS), ("3 weeks before the gas bill is due", ASKS),
    ("61", ASKS), ("-2", ASKS), ("2.5", ASKS), ("2 3", ASKS), ("2 days after", ASKS), ("a", ASKS), ("70 days", ASKS),
    ("2 days", 2), ("3 days", 3), ("a week", 7), ("a day please", 1), ("two weeks", 14), ("2 please", 2), ("2, thanks.", 2),
    ("on the day", 0), ("on the day it's due", 0), ("on the day before", ASKS), ("in a week", ASKS), ("2 days in advance", 2),
    ("in two days", ASKS), ("tomorrow", ASKS), ("the day before it's due", ASKS), ("the electric bill", ASKS),
])
def test_an_answer_to_how_many_days_is_a_bare_number_or_an_exact_phrase(reply, expected):
    assert read_answer(reply, "City electric bill", BILL_DATES) == expected


@pytest.mark.parametrize("reply, expected", [
    ("2", SETTING), ("the second one", SETTING), ("October electricity bill", SETTING), ("the October one", SETTING),
    ("the October electricity bill please", SETTING), ("this one", SETTING), ("the October one 5 days before", 5),
    ("October electricity bill on the due date", 0),
    ("the October one, 5 days before", 5), ("the October one, on Friday", ASKS),
    ("October", SETTING), ("October 2026", SETTING), ("January 2027", SETTING), ("October bill", SETTING),
    ("electricity", SETTING), ("October electricity", SETTING), ("the October", SETTING), ("October, please", SETTING),
    ("October, 5 days before", 5), ("electricity, a week before it's due", 7),
    ("October 5", ASKS), ("October 2027", ASKS), ("2026", ASKS), ("gas", ASKS), ("October gas", ASKS), ("bill", ASKS),
    ("October November", ASKS), ("October, January", ASKS), ("October tomorrow", ASKS), ("in October", ASKS),
    ("The October one, remind me about January", ASKS), ("October, remind me 2 days before", ASKS),
    ("Remind me about the October electricity bill 5 days before", 5), ("Remind me about the October one", SETTING),
    ("Remind me about the gas bill 5 days before", ASKS),
    ("October and remind me 2 days before", ASKS), ("and October", ASKS), ("October,", ASKS),
    ("the October one 90 days before", ASKS), ("the October one, actually tomorrow", ASKS), ("make it 5 days before", ASKS),
    ("October 5 days before", ASKS), ("November", ASKS), ("the November one", ASKS), ("the gas one", ASKS),
    ("The October one, remind me about January 2027", ASKS), ("October electricity bill, about January", ASKS),
])
def test_a_reply_that_chooses_a_bill_is_that_bill_and_at_most_one_time(reply, expected):
    assert read_choice(reply, "October electricity bill", BILL_DATES) == expected


@pytest.mark.parametrize("reply, expected", [("gas", SETTING), ("October gas", SETTING), ("gas water", ASKS)])
def test_any_one_kind_chooses_a_bill_whose_title_names_none(reply, expected):
    assert read_choice(reply, "Eir", BILL_DATES) == expected


def test_the_exact_title_chooses_a_bill_even_when_it_is_a_time():
    assert read_choice("Tomorrow", "Tomorrow", BILL_DATES) == SETTING


OTHER_WORDS = """
    today tonight tomorrow yesterday now later soon asap early late once after until by in on at from every each next last
    monday mon friday fri weekend morning evening noon day days week weeks month months year hour one two three ten 2 5 90
    january january's february march may december jan dec christmas easter overdue deadline weekly monthly
    gas water broadband internet phone rent insurance gas's
    not don't never no without unless stop cancel except
    ben aoife landlord eve housemate everyone and also or but with if when of ahead
""".split()


def test_one_extra_word_anywhere_always_asks():
    """The rule itself, so that the next unusual phrase doesn't need its own test."""
    print("seed", SEED)
    rng = random.Random(SEED)
    for _ in range(INSERTIONS):
        text, _expected = rng.choice(UNDERSTOOD)
        random_text = "".join(rng.choices("abcdefghijklmnopqrstuvwxyz0123456789-+.,/:€%'éß½²٣", k=rng.randint(1, 8)))
        word = rng.choice([rng.choice(OTHER_WORDS), random_text])
        # January names this bill, and "a" and some marks are part of the shapes.
        if word == "january" or word in ("a", ",", ".", "2026", "2027"):
            continue
        words, place = text.split(), rng.randint(0, len(text.split()))
        if place == 0 and word in ("and", "also"):
            continue  # a request can start with one of them
        words.insert(place, word)
        assert _read(" ".join(words)) == ASKS, " ".join(words)


@pytest.mark.parametrize("message", [
    "1" + " " * 40_000 + "remind me", "remind me " * 4_000, "2 days before " * 3_000, "City electric " * 3_000,
    "before " * 6_000, "1 " * 20_000, "January " * 5_000, "a" * 40_000, "the " * 10_000, "remind me " * 1_000,
    "Remind me about the City electric bill" + " " * 40_000 + "x", "hi please " * 4_000, "Remind me 2 days before" + "!" * 40_000,
])
def test_a_long_message_is_read_quickly(message):
    for read in (read_reminder, read_choice, read_answer, lambda text, *_: read_list_number(text)):
        times = []
        for _ in range(5):
            started = time.perf_counter()
            read(message, "City electric bill", BILL_DATES)
            times.append(time.perf_counter() - started)
        assert min(times) < 0.01  # the best of five, so a busy machine doesn't fail it


async def test_a_named_time_asks_in_the_chat(bill):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    message = await _ask(owner_id, document_id, f"{ASK} tomorrow")
    assert _steps(message) == [RULES, READ, ASKED]
    assert await _count(ReminderProposal, document_id) == 0


@pytest.mark.parametrize("reply, days", [
    ("the September one", 2), ("September", 2), ("September bill", 2), ("the September one 5 days before", 5),
    ("September, 5 days before", 5), ("September 5 days before", None), ("the September one, remind me about January", None),
    ("the September one, actually tomorrow", None),
])
async def test_a_new_time_with_the_chosen_bill_replaces_the_earlier_one(bill, reply, days):
    owner_id, _, document_id = bill
    async with _client() as client:
        september, conversation = await _two_bills(client, owner_id, document_id)
        await _say(client, owner_id, conversation, "Remind me two days before it's due.")
        message = await _say(client, owner_id, conversation, reply)
    if days is None:
        assert message["action"]["missing"] == "how_many_days"
        assert await _count(ReminderProposal, september) == 0
    else:
        assert (await _details(september))[0] == days


@pytest.mark.parametrize("reply", ["90", "2.5", "-2", "tomorrow", "on Friday", "next week", "the day before",
                                   "in an hour", "at 5pm", "next Fri", "asap", "in two days", "Remind me tomorrow"])
async def test_an_answer_docbot_cannot_use_asks_again(bill, reply):
    owner_id, _, document_id = bill
    async with _client() as client:
        conversation = await _confirmed_chat(client, owner_id, document_id)
        await _say(client, owner_id, conversation, ASK)
        again = await _say(client, owner_id, conversation, reply)
        assert again["action"]["missing"] == "how_many_days"
        assert _steps(again) == [PENDING_REPLY, READ, ASKED]
        assert await _count(ReminderProposal, document_id) == 0
        await _say(client, owner_id, conversation, "3 weeks before")
    assert await _details(document_id) == (21, "2026-11-02")


async def test_a_number_only_the_model_saw_asks(bill, monkeypatch):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    _fake_model(monkeypatch, (Selection(tool="propose_reminder", days_before_due=3), None))
    message = await _ask(owner_id, document_id)
    assert message["action"]["missing"] == "how_many_days"


@pytest.mark.parametrize("reply, days", [
    ("3 weeks before", 21), ("3 weeks before the Owner only bill is due", 21), ("Remind me 3 weeks before", 21),
    ("3 weeks before the October bill is due", 21), ("two", 2),
])
async def test_an_answer_in_weeks_or_with_the_bill_is_used(bill, reply, days):
    owner_id, _, document_id = bill
    async with _client() as client:
        conversation = await _confirmed_chat(client, owner_id, document_id)
        await _say(client, owner_id, conversation, ASK)
        await _say(client, owner_id, conversation, reply)
    assert (await _details(document_id))[0] == days


@pytest.mark.parametrize("reply, kind", [
    ("Show me the October electricity bill", "answer"), ("Tell me about the bill", "answer"),
    ("Show me my balance", "answer"), ("please list my warranties", "answer"),
    ("Is it Friday?", "answer"), ("How much is it?", "bill_facts"), ("Split it between us", "notice"),
    ("Pay this bill for me", "declined"),
    ("My landlord said something about the deposit for the flat yesterday", "answer"),
])
async def test_another_request_after_how_many_days_is_a_new_one(bill, reply, kind):
    owner_id, _, document_id = bill
    async with _client() as client:
        conversation = await _confirmed_chat(client, owner_id, document_id)
        await _say(client, owner_id, conversation, ASK)
        message = await _say(client, owner_id, conversation, reply)
    assert message["action"]["kind"] == kind
    assert message["action"]["meta"]["selector"] == "rules"


async def test_a_reminder_for_another_bill_after_how_many_days_is_a_new_request(bill):
    owner_id, _, document_id = bill
    async with _client() as client:
        september, conversation = await _two_bills(client, owner_id, document_id)
        await _say(client, owner_id, conversation, "Remind me about the October electricity bill")
        message = await _say(client, owner_id, conversation, "Remind me about the September electricity bill")
    assert message["action"]["document_id"] == str(september)


async def test_a_number_only_the_model_saw_asks_after_the_bill_is_chosen_too(bill, monkeypatch):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    _fake_model(monkeypatch, (Selection(tool="propose_reminder", days_before_due=3), None))
    async with _client() as client:
        _, conversation = await _two_bills(client, owner_id, document_id)
        first = await _say(client, owner_id, conversation, "Remind me before it's due")
        assert first["action"]["missing"] == "which_bill"
        message = await _say(client, owner_id, conversation, "the September one")
    assert message["action"]["missing"] == "how_many_days"


DECEMBER = ("December electricity bill", "2027-01-06", "2026-12-01", "2026-12-31")
JANUARY = ("January electricity bill", "2027-02-06", "2027-01-01", "2027-01-31")  # due after December's due month
VODAFONE, ELECTRICITY, GAS = (
    (title, "2027-01-20", "2026-12-01", "2026-12-31") for title in ("Vodafone", "Electricity", "Gas bill")
)


async def _confirmed_pair(client, owner_id, document_id, first, second):
    """Two confirmed bills, the first one older, and a new chat."""
    await _rename(document_id, first[0])
    ids = {first[0]: document_id, second[0]: await _add_document(owner_id, second[0], minutes=1)}
    for title, due, start, end in (first, second):
        detail = (await client.get(f"/api/v1/documents/{ids[title]}", headers=_headers(owner_id))).json()
        confirmed = await client.post(
            f"/api/v1/documents/{ids[title]}/bill-revisions",
            headers=_headers(owner_id),
            json={
                "document_id": str(ids[title]), "amount_due": "123.47", "due_date": due,
                "billing_period_start": start, "billing_period_end": end,
                "base_revision": 0, "reviewed": detail["bill_review"],
            },
        )
        assert confirmed.status_code == 201
    return ids, await _chat(client, owner_id)


async def _asked_how_many_days(client, owner_id, document_id, first, second, about):
    """The same, after DocBot has asked how many days about one of them."""
    ids, conversation = await _confirmed_pair(client, owner_id, document_id, first, second)
    asked = await _say(client, owner_id, conversation, f"Remind me about {about[0]} tomorrow")
    assert (asked["action"]["missing"], asked["action"]["document_id"]) == ("how_many_days", str(ids[about[0]]))
    return ids, conversation


@pytest.mark.parametrize("swapped", [False, True])
@pytest.mark.parametrize("about, other, reply, kind", [
    (DECEMBER, JANUARY, "Remind me about the January electricity bill 2 days before", "reminder_proposal"),
    # Without "remind me", the router searches the bill that the new message names.
    (DECEMBER, JANUARY, "2 days before the January electricity bill is due", "answer"),
    (DECEMBER, JANUARY, "January electricity bill", "answer"),
    (JANUARY, DECEMBER, "Remind me about the December electricity bill 2 days before", "reminder_proposal"),
    (VODAFONE, GAS, "Remind me about the gas bill 2 days before", "reminder_proposal"),
    (ELECTRICITY, GAS, "Remind me about the gas bill 2 days before", "reminder_proposal"),
    (GAS, ELECTRICITY, "Remind me about electricity 2 days before", "reminder_proposal"),
])
async def test_an_answer_that_names_another_bill_is_a_new_request(bill, today, swapped, about, other, reply, kind):
    owner_id, _, document_id = bill
    today(date(2026, 12, 28))
    pair = (other, about) if swapped else (about, other)
    async with _client() as client:
        ids, conversation = await _asked_how_many_days(client, owner_id, document_id, *pair, about)
        message = await _say(client, owner_id, conversation, reply)
    action = message["action"]
    assert action["kind"] == kind and action["meta"]["selector"] == "rules"
    # Never a card for the bill the question was about.
    assert await _count(ReminderProposal, ids[about[0]]) == 0
    assert (action["document_id"], action["document_title"]) == (str(ids[other[0]]), other[0])
    if kind == "reminder_proposal":
        assert action["proposal"]["details"]["due_date"] == other[1]
        assert await _details(ids[other[0]]) == (2, str(date.fromisoformat(other[1]) - timedelta(days=2)))


@pytest.mark.parametrize("swapped", [False, True])
@pytest.mark.parametrize("about, other, reply", [
    (DECEMBER, JANUARY, "2"),
    (DECEMBER, JANUARY, "two"),
    (DECEMBER, JANUARY, "2 days before"),
    (DECEMBER, JANUARY, "2 days before the December electricity bill is due"),
    (DECEMBER, JANUARY, "Remind me about the December electricity bill 2 days before"),
    (DECEMBER, JANUARY, "Remind me about the December bill 2 days before"),
    (JANUARY, DECEMBER, "Remind me about the January bill 2 days before"),
    (VODAFONE, GAS, "Remind me about Vodafone 2 days before"),
])
async def test_an_answer_that_names_no_bill_or_this_one_is_about_this_one(bill, today, swapped, about, other, reply):
    owner_id, _, document_id = bill
    today(date(2026, 12, 28))
    pair = (other, about) if swapped else (about, other)
    async with _client() as client:
        ids, conversation = await _asked_how_many_days(client, owner_id, document_id, *pair, about)
        message = await _say(client, owner_id, conversation, reply)
    assert message["action"]["document_id"] == str(ids[about[0]])
    assert message["action"]["meta"]["selector"] == "pending"
    assert (await _details(ids[about[0]]))[0] == 2
    assert await _count(ReminderProposal, ids[other[0]]) == 0


RIVER, CITY, POWER = (
    (title, "2027-01-20", "2026-12-01", "2026-12-31") for title in ("River gas bill", "City electric bill", "Electricity")
)
GAS_2_DAYS = "Remind me about the gas bill 2 days before"


def _asks_which_bill(message):
    action = message["action"]
    assert (action["kind"], action["missing"], action["proposal"]) == ("question", "which_bill", None)
    assert _steps(message)[-1] == ("asked", "Asked which bill you mean.")


@pytest.mark.parametrize("swapped", [False, True])
@pytest.mark.parametrize("after_question", [False, True])
@pytest.mark.parametrize("chosen, other, text", [
    (VODAFONE, RIVER, GAS_2_DAYS),
    (VODAFONE, RIVER, "2 days before the gas bill is due"),
    (CITY, RIVER, GAS_2_DAYS),
    (CITY, RIVER, "2 days before the gas bill is due"),
    (RIVER, CITY, "Remind me about the electricity bill 2 days before"),
    (VODAFONE, POWER, "Remind me about the electric bill 2 days before"),
])
@pytest.mark.parametrize("by_number", [False, True])
async def test_a_kind_that_only_another_bill_has_asks_which_bill(
    bill, today, swapped, after_question, chosen, other, text, by_number
):
    if not after_question and not text.startswith("Remind"):
        pytest.skip("on its own, the router doesn't take this for a reminder")
    owner_id, _, document_id = bill
    today(date(2026, 12, 28))
    pair = (other, chosen) if swapped else (chosen, other)
    async with _client() as client:
        if after_question:
            ids, conversation = await _asked_how_many_days(client, owner_id, document_id, *pair, chosen)
        else:
            ids, conversation = await _confirmed_pair(client, owner_id, document_id, *pair)
            await _say(client, owner_id, conversation, f"How much is {chosen[0]}?")
        message = await _say(client, owner_id, conversation, text)
        _asks_which_bill(message)
        assert await _count(ReminderProposal, ids[chosen[0]]) == await _count(ReminderProposal, ids[other[0]]) == 0
        number = str(message["action"]["options"].index(other[0]) + 1)
        card = await _say(client, owner_id, conversation, number if by_number else other[0])
    # The number of days survives the choice, and the card is for the bill that was chosen.
    assert (card["action"]["kind"], card["action"]["document_id"]) == ("reminder_proposal", str(ids[other[0]]))
    assert (await _details(ids[other[0]]))[0] == 2
    assert await _count(ReminderProposal, ids[chosen[0]]) == 0


@pytest.mark.parametrize("reply", ["Vodafone", "number"])
async def test_the_owners_choice_of_bill_is_not_questioned_again(bill, today, reply):
    owner_id, _, document_id = bill
    today(date(2026, 12, 28))
    async with _client() as client:
        ids, conversation = await _confirmed_pair(client, owner_id, document_id, VODAFONE, RIVER)
        asked = await _say(client, owner_id, conversation, GAS_2_DAYS)
        _asks_which_bill(asked)
        number = str(asked["action"]["options"].index("Vodafone") + 1)
        card = await _say(client, owner_id, conversation, number if reply == "number" else reply)
    assert (card["action"]["kind"], card["action"]["document_id"]) == ("reminder_proposal", str(ids["Vodafone"]))
    assert (await _details(ids["Vodafone"]))[0] == 2


@pytest.mark.parametrize("chosen, other, text, expected", [
    # No other bill has that kind, so nothing changes.
    (VODAFONE, CITY, GAS_2_DAYS, "reminder_proposal"),
    (CITY, VODAFONE, GAS_2_DAYS, "how_many_days"),
    # The chosen bill has the kind itself.
    (CITY, RIVER, "Remind me about the electricity bill 2 days before", "reminder_proposal"),
    (RIVER, CITY, "Remind me about the River gas bill 2 days before", "reminder_proposal"),
    # Two kinds: it asks when another bill has one that this bill doesn't.
    (CITY, RIVER, "Remind me about the electric bill and the gas bill", "which_bill"),
    (VODAFONE, RIVER, "Remind me about the water bill and the gas bill", "which_bill"),
    (VODAFONE, CITY, "Remind me about the water bill and the gas bill", "how_many_days"),
])
async def test_which_bill_is_asked_only_for_a_kind_another_bill_has(bill, today, chosen, other, text, expected):
    owner_id, _, document_id = bill
    today(date(2026, 12, 28))
    async with _client() as client:
        ids, conversation = await _confirmed_pair(client, owner_id, document_id, chosen, other)
        await _say(client, owner_id, conversation, f"How much is {chosen[0]}?")
        action = (await _say(client, owner_id, conversation, text))["action"]
    assert expected in (action["kind"], action["missing"])
    if expected != "which_bill":
        assert action["document_id"] == str(ids[chosen[0]])


async def test_ordinary_requests_do_not_start_asking_which_bill(bill, today):
    """Every request in the table, about City electric bill, with a gas bill in the same account."""
    owner_id, _, document_id = bill
    today(date(2026, 12, 28))
    async with _client() as client:
        await _confirmed_pair(client, owner_id, document_id, CITY, RIVER)
    async with async_session() as db:
        bills = await owner_bills(db, owner_id)
        city = next(b for b in bills if b.title == CITY[0])
        for text, _expected in UNDERSTOOD:
            selection = Selection(tool="propose_reminder")
            result = await run_selection(db, owner_id, selection, bills, None, city.document.id, text, [], META)
            assert result.action.missing != "which_bill", text
            await db.rollback()
            bills = await owner_bills(db, owner_id)
            city = next(b for b in bills if b.title == CITY[0])


async def test_an_answer_that_names_another_bill_by_its_month_asks_which_bill(bill, today):
    owner_id, _, document_id = bill
    today(date(2026, 12, 28))
    async with _client() as client:
        ids, conversation = await _asked_how_many_days(client, owner_id, document_id, DECEMBER, JANUARY, DECEMBER)
        _asks_which_bill(await _say(client, owner_id, conversation, "Remind me about the January bill 2 days before"))
        await _say(client, owner_id, conversation, "January electricity bill")
    assert (await _details(ids[JANUARY[0]]))[0] == 2
    assert await _count(ReminderProposal, ids[DECEMBER[0]]) == 0


async def test_a_rejected_number_is_forgotten_when_docbot_asks_for_days(bill, today):
    owner_id, _, document_id = bill
    today(date(2026, 12, 28))
    await _save_days(owner_id, 5)
    async with _client() as client:
        ids, conversation = await _confirmed_pair(client, owner_id, document_id, CITY, RIVER)
        asked = await _say(client, owner_id, conversation, "Remind me about the City electric bill in 2 days")
        assert asked["action"]["missing"] == "how_many_days" and asked["action"]["pending"]["days_before_due"] is None
        _asks_which_bill(await _say(client, owner_id, conversation, "Remind me about the gas bill"))
        card = await _say(client, owner_id, conversation, "River gas bill")
    assert card["action"]["kind"] == "reminder_proposal"
    assert (await _details(ids["River gas bill"]))[0] == 5


async def test_a_long_title_fits_the_question(bill):
    owner_id, _, document_id = bill
    title = "A" * 255
    await _rename(document_id, title)
    async with _client() as client:
        message = await _say(client, owner_id, await _confirmed_chat(client, owner_id, document_id), "Remind me tomorrow")
    assert message["content"] == (
        f"How many days before {title} is due should I remind you? It's due on 23 November 2026."
    )
