"""The chat uses the days saved in Settings when a reminder request gives none, and says so (issue #35)."""
import random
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
from app.services.assistant.reminder_times import WORDS, read_answer, read_reminder
from app.services.assistant.rules import _BILL_WORDS, _MONTHS, _NUMBERS, read_list_number, select_by_rules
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


UNDERSTOOD = _table([
    (SETTING, """
        Remind me about the electric bill
        Remind me about the electricity bill
        Remind me about the City electric bill
        Remind me about City electric bill, please
        Remind me to pay City electric bill
        Set a reminder for City electric bill
        Can you remind me about this bill?
        Remind me before this one is due
        Remind me before it's due
        Remind me before City electric bill is due
        Remind me about the bill that is due
        Remind me about the January electricity bill
        Remind me about the January one
        Remind me about the October 2026 bill
        Remind me before the January bill is due
        Set a reminder for the January bill"""),
    (2, """
        Remind me two days before it's due
        Remind me 2 days before
        REMIND ME 2 DAYS BEFORE!
        Remind me 2 days early
        Remind me 2 days ahead
        Remind me two days before City electric bill is due.
        Remind me 2 days before the due date
        Two days before it's due, remind me about the electric bill
        Set a reminder for 2 days before it's due"""),
    (1, """
        Remind me one day before
        Remind me a day before it's due
        Remind me a day early"""),
    (7, "Remind me a week before"),
    (14, "Remind me two weeks before"),
    (21, """
        Remind me three weeks before
        Remind me 3 weeks before the electric bill is due"""),
    (0, """
        Remind me on the due date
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
    Remind me early"""),
])


@pytest.mark.parametrize("text, expected", UNDERSTOOD + NOT_UNDERSTOOD)
def test_what_docbot_understands(text, expected):
    assert select_by_rules(text, [], []).tool == "propose_reminder" or expected == ASKS
    assert _read(text) == expected


@pytest.mark.parametrize("text, title, expected", [
    # A title counts once, as whole words, when it or the next word says it is a bill.
    ("Remind me about Monday Gas", "Monday Gas", SETTING),
    ("Remind me about the Monday Gas bill 2 days before", "Monday Gas", 2),
    ("Remind me about Flat 4 electric", "Flat 4 electric", SETTING),
    ("Remind me about the October electricity bill", "October electricity bill", SETTING),
    ("Remind me about the Vodafone bill", "Vodafone", SETTING),
    ("Remind me about the 30 days notice bill", "30 days notice", SETTING),
    ("Remind me about Vodafone", "Vodafone", SETTING),
    ("Remind me two days before Vodafone is due", "Vodafone", 2),
    ("Remind me two days before Playwright card 17668 is due.", "Playwright card 17668", 2),
    ("Set a reminder for Vodafone", "Vodafone", ASKS),
    ("Remind me before Vodafone", "Vodafone", ASKS),
    ("Remind me about 5pm", "5pm", ASKS),
    ("Set a reminder for Monday bill", "Monday", ASKS),
    ("Remind me Vodafone is due", "Vodafone", ASKS),
    # The title can also be a time for the reminder.
    ("Remind me on Monday Gas", "Monday Gas", ASKS),
    ("Remind me Monday Gas", "Monday Gas", ASKS),
    ("Set a reminder for Monday Gas", "Monday Gas", ASKS),
    ("Remind me to pay Monday Gas", "Monday Gas", ASKS),
    ("Remind me before Monday Gas is due", "Monday Gas", ASKS),
    ("Remind me on Friday about Monday Gas", "Monday Gas", ASKS),
    ("Remind me on 3 January Electric", "3 January Electric", ASKS),
    ("Remind me before Mon Gas", "Mon Gas", ASKS),
    ("Remind me tomorrow", "Tomorrow", ASKS),
    ("Remind me tonight", "Tonight", ASKS),
    ("Remind me asap", "ASAP", ASKS),
    ("Set a reminder for 5pm", "5pm", ASKS),
    ("Remind me 2 days before it's due", "2 days", ASKS),
    ("Remind me 90 days before", "90 days", ASKS),
    ("Remind me about rent a week before", "Rent a week before", ASKS),
    ("Remind me about Gas Friday", "Gas Friday", ASKS),
    ("Remind me about City electric bill 3 days before", "City electric bill 3", ASKS),
])
def test_only_this_bills_title_is_taken_out(text, title, expected):
    assert _read(text, title) == expected


@pytest.mark.parametrize("reply, expected", [
    ("2", 2), ("2.", 2), ("two", 2), ("0", 0), ("60", 60), ("2 days before", 2), ("a week before", 7),
    ("on the due date", 0), ("Remind me 3 days before", 3), ("make it 5 days before", 5),
    ("61", ASKS), ("-2", ASKS), ("2.5", ASKS), ("2 3", ASKS), ("2 days", ASKS), ("2 days after", ASKS),
    ("in two days", ASKS), ("tomorrow", ASKS), ("the day before it's due", ASKS), ("the electric bill", ASKS),
])
def test_an_answer_to_how_many_days_is_a_bare_number_or_an_exact_phrase(reply, expected):
    assert read_answer(reply, "City electric bill", BILL_DATES) == expected


@pytest.mark.parametrize("reply, expected", [
    ("2", SETTING), ("the second one", SETTING), ("October", SETTING), ("the October one", SETTING),
    ("October electricity bill", SETTING), ("the October one, 5 days before", 5), ("make it 5 days before", 5),
    ("the October one, on Friday", ASKS), ("the October one, 90 days before", ASKS),
    ("the October one, actually tomorrow", ASKS), ("October 5 days before", ASKS), ("November", ASKS),
])
def test_a_reply_that_chooses_a_bill_follows_the_same_rule(reply, expected):
    assert _read(reply, "October electricity bill", chooses_bill=True) == expected


def test_no_word_on_the_list_carries_a_time():
    """The next test trusts the list, so a time word added to it must fail here."""
    times = """
        on in by at until till from after before early late later soon now when once every next last not first second
        day days week weeks month months year hour minute today tonight tomorrow yesterday morning evening weekend date
        overdue deadline monday tuesday wednesday thursday friday saturday sunday
    """.split()
    assert not WORDS.intersection(times) and not WORDS.intersection(_MONTHS) and not WORDS.intersection(_NUMBERS)


def test_a_word_that_is_not_on_the_list_always_asks():
    """The rule itself, so that the next unusual phrase doesn't need its own test."""
    rng = random.Random(SEED)
    known = [word for word in sorted(_BILL_WORDS | {"on", "early", "ahead", "after", "later", "not"}) if word not in WORDS]
    # Months of this bill and the pronoun "one" are allowed in some places.
    known = [word for word in known if word not in ("january", "october", "one")]
    for _ in range(INSERTIONS):
        text, _expected = rng.choice(UNDERSTOOD)
        kind = rng.randrange(4)
        if kind == 0:
            word = rng.choice(known)
        elif kind == 1:
            word = "".join(rng.choices("abcdefghijklmnopqrstuvwxyz", k=rng.randint(1, 9)))
        elif kind == 2:
            word = str(rng.randint(0, 3000))
        else:
            word = "".join(rng.choices("0123456789-+.,/:€%'éß½²٣", k=rng.randint(1, 5)))
        bare = word.rstrip(".,?!")
        if bare in WORDS | {"", "one", "2026", "2027"}:
            continue
        words = text.split()
        words.insert(rng.randint(0, len(words)), word)
        assert _read(" ".join(words)) == ASKS, " ".join(words)


@pytest.mark.parametrize("message", [
    "1" + " " * 40_000 + "remind me", "remind me " * 4_000, "2 days before " * 3_000, "City electric " * 3_000,
    "before " * 6_000, "1 " * 20_000, "January " * 5_000, "a" * 40_000, "the " * 10_000,
])
def test_a_long_message_is_read_quickly(message):
    started = time.perf_counter()
    _read(message)
    read_answer(message, "City electric bill", BILL_DATES)
    read_list_number(message)
    assert time.perf_counter() - started < 1


async def test_a_named_time_asks_in_the_chat(bill):
    owner_id, _, document_id = bill
    await _save_days(owner_id, 5)
    message = await _ask(owner_id, document_id, f"{ASK} tomorrow")
    assert _steps(message) == [RULES, READ, ASKED]
    assert await _count(ReminderProposal, document_id) == 0


@pytest.mark.parametrize("reply, days", [
    ("the September one", 2), ("the September one, 5 days before", 5), ("the September one, actually tomorrow", None),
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


@pytest.mark.parametrize("reply", ["90", "2.5", "-2", "tomorrow", "on Friday", "next week", "2 days after it's due"])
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
