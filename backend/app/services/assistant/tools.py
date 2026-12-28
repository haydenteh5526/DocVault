"""Run one selection against the owner's own records and write the reply from what the services return.

Nothing here saves anything: it shows facts, previews a split, creates a pending reminder proposal,
drafts text, asks, or declines. Every figure comes from a revision, the review, a split preview or a proposal.
"""
import re
import uuid
from datetime import date

from sqlalchemy.ext.asyncio import AsyncSession

from app.schemas.assistant import (
    AssistantAction,
    BillFacts,
    Selection,
    SelectorMeta,
    TraceDocument,
    TraceStep,
    TurnResult,
    trace_label,
)
from app.schemas.bill_split import BillSplitRequest
from app.schemas.document import BillSourceLine
from app.schemas.reminder import ReminderProposalRequest
from app.services.assistant.bills import BillRef, resolve_bill
from app.services.assistant.reminder_times import ASK, SETTING, read_answer, read_choice, read_reminder
from app.services.assistant.rules import named_bill, read_list_number
from app.services.assistant.which_bill import bill_for_reminder
from app.services.bill_review import extract_bill_review
from app.services.bill_revisions import latest_revision
from app.services.bill_split import BillSplitConflict, preview_split
from app.services.household import get_preferences_row
from app.services.housemates import list_housemates
from app.services.rag_service import ChatTurn, RAGResult, generate_rag_answer
from app.services.reminders import ReminderConflict, current_request_numbers, propose_reminder
from app.services.routines import days_before_due, irish_today

NO_BILLS = "I can't find a bill in your documents yet. Upload one, then open it and confirm its values."
NO_HOUSEMATES = "You have no saved housemates yet. Open the bill and add them in the Bill split panel."
ONE_HOUSEMATE = (
    "A split needs at least two people and you have saved only one housemate. "
    "Open the bill and add them in the Bill split panel."
)
CHANGED = "The bill changed while I was preparing that. Ask again."
PENDING = (
    "A reminder proposal is already waiting for your decision on this bill. "
    "Approve or cancel it in the bill's Reminder section."
)
DECLINES = {
    "payment": (
        "I can't pay bills or move money. I can show what a bill says, split it between your housemates, "
        "or prepare a reminder before it is due."
    ),
    "external_sending": (
        "I can't send anything outside DocVault. I can draft a question for you to copy and send yourself."
    ),
    "other": (
        "I can't do that. I can answer from your documents, show a bill's amount and dates, split a bill, "
        "prepare a reminder, or draft a question for the supplier."
    ),
}
NEEDS_BILL = ("get_bill_facts", "split_bill", "propose_reminder", "draft_enquiry")
REFUSALS = {
    "payment": "Refused: DocVault can't pay bills or move money.",
    "external_sending": "Refused: DocVault can't send anything outside your account.",
    "other": "Refused: this isn't something DocVault can do.",
}
CONFLICTS = {
    "no_confirmed_bill": "Stopped: you need to confirm the bill's values first.",
    "revision_changed": "Stopped: the bill changed.",
    "unknown_housemate": "Stopped: the housemate list changed.",
    "split_changed": "Stopped: the saved split changed.",
    "proposal_changed": "Stopped: the reminder proposal changed.",
    "proposal_pending": "Stopped: a proposal was already waiting.",
}
# The name in the few steps that need it. The page has its own copy in `frontend/src/lib/assistant.ts`.
ASSISTANT_NAME = "DocBot"
CHECKS = {
    # The search can find more documents than fit in what the writer reads, so this says "the text".
    "passed": "The same model checked the answer against the text. It can still be wrong.",
    "rejected": f"The documents didn't clearly support that answer, so {ASSISTANT_NAME} didn't show it.",
    "failed": "The check gave no clear result, so I kept the answer.",
}


def _conflict_step(code: str) -> TraceStep:
    return TraceStep(kind="stopped", text=CONFLICTS.get(code, "Stopped: something changed while I was working."))


def _answer_steps(result: RAGResult, scope: str, *, one_document: bool = False) -> list[TraceStep]:
    if result.outcome == "no_documents":
        return [TraceStep(kind="searched", text="There was no searchable text.")]
    if result.outcome == "not_found":
        return [TraceStep(kind="searched", text=f"Searched {scope} and found no match.")]
    if result.outcome != "passages":
        return []

    titles = {s.document_id: s.document_title for s in result.sources}
    docs = [TraceDocument(id=key, title=title or "this document") for key, title in titles.items()]
    p, m = len(result.sources), len(docs)
    text = f"Searched {scope}: {p} passage{'' if p == 1 else 's'}"
    text += "." if one_document else f" from {m} document{'' if m == 1 else 's'}."
    if result.via == "keyword_fallback":
        text += " The search found words from your question."
    steps = [TraceStep(kind="searched", text=text, documents=docs)]
    if result.writer_failed:
        # A forced evaluation writer returns an empty answer on failure, without listing passages.
        if result.answer:
            steps.append(TraceStep(kind="wrote", text="The local model didn't give a usable answer, so I listed the passages."))
    elif result.writer_model is None:
        steps.append(TraceStep(kind="wrote", text="No answer model was set up, so I listed the passages."))
    elif result.check == "skipped":
        # The model itself said it couldn't find an answer, and the reply says the same.
        steps.append(TraceStep(kind="wrote", text=f"Asked {trace_label(result.writer_model)}, which found no answer in the text."))
    else:
        steps.append(TraceStep(kind="wrote", text=f"Wrote an answer with {trace_label(result.writer_model)}."))
    if result.check in CHECKS:
        steps.append(TraceStep(kind="checked", text=CHECKS[result.check], check=result.check))
    return steps


def fmt_date(value: date) -> str:
    return f"{value.day} {value:%B} {value.year}"


def _days_before(days: int) -> str:
    return f"{days} day{'' if days == 1 else 's'} before"


def _setting_step(setting: int, days: int, remind_on: date) -> TraceStep:
    if days < setting:
        text = (
            f"Your setting is {_days_before(setting)}, but the bill is due sooner, "
            f"so the reminder is for {fmt_date(remind_on)}."
        )
    elif days:
        text = f"Used your setting: remind {_days_before(days)} the due date."
    else:
        text = "Used your setting: remind on the due date."
    return TraceStep(kind="used_setting", text=text)


def _euro(amount: str) -> str:
    return f"€{amount}"


def _words(topic: str) -> list[str]:
    return [word.casefold() for word in re.findall(r"[^\W_]+", topic) if len(word) > 3]


def _evidence(raw_text: str | None, topic: str) -> list[BillSourceLine]:
    words = _words(topic)
    if not words or not raw_text:
        return []
    lines = []
    for number, line in enumerate(raw_text.splitlines(), start=1):
        folded = line.casefold()
        if all(word in folded for word in words):
            lines.append(BillSourceLine(line=number, text=line))
        if len(lines) == 3:
            break
    return lines


async def run_selection(
    db: AsyncSession,
    user_id: uuid.UUID,
    selection: Selection,
    bills: list[BillRef],
    scope_id: uuid.UUID | None,
    focus_id: uuid.UUID | None,
    question: str,
    history: list[ChatTurn],
    meta: SelectorMeta,
    scope_title: str | None = None,
    understood: TraceStep | None = None,
    answers: str | None = None,
    requests: list[str] | None = None,
    others: list[BillRef] | None = None,
) -> TurnResult:
    """`answers` is the `missing` value of the assistant's question, when this message answers one.

    `requests` are the owner's earlier messages that "which bill?" was asked about, newest first.
    `others` are the bills that a document's own chat can't move to.
    """
    # A service conflict rolls the session back and expires loaded rows, so read the ids now.
    ids = {b.ref: b.document.id for b in bills}
    trace = [understood] if understood else []

    def reply(content: str, kind: str, bill: BillRef | None = None, **parts) -> TurnResult:
        sources = parts.pop("sources", [])
        action = AssistantAction(
            kind=kind,
            meta=meta,
            trace=trace,
            document_id=ids[bill.ref] if bill else None,
            document_title=bill.title if bill else None,
            **parts,
        )
        return TurnResult(content=content, action=action, sources=sources)

    tool = selection.tool
    if tool == "decline":
        reason = selection.decline_reason or "other"
        trace.append(TraceStep(kind="refused", text=REFUSALS[reason]))
        return reply(DECLINES[reason], "declined", reason=reason)

    non_bill_scope = selection.document_ref is None and scope_id is not None and scope_id not in ids.values()
    if tool == "get_bill_facts" and non_bill_scope:
        tool = "answer_from_documents"

    if tool in NEEDS_BILL and non_bill_scope:
        trace.append(TraceStep(kind="stopped", text="Stopped: I couldn't use this document as a bill."))
        action = AssistantAction(
            kind="notice",
            meta=meta,
            trace=trace,
            document_id=scope_id,
            document_title=scope_title,
            reason="not_a_bill",
        )
        content = (
            f"{scope_title} is not one of the bills I can work with. "
            "To ask about a bill, open it first."
        )
        return TurnResult(content=content, action=action, sources=[])

    if tool in NEEDS_BILL and not bills:
        trace.append(TraceStep(kind="stopped", text="Stopped: I couldn't find a bill."))
        return reply(NO_BILLS, "notice", reason="no_bills")

    bill = resolve_bill(bills, selection.document_ref, scope_id, focus_id)
    if tool == "propose_reminder":
        # Without this, a message that names another bill could still get the last bill talked about.
        chosen_by_number = answers == "which_bill" and read_list_number(question) is not None
        if not (bill and chosen_by_number):
            # A bill the question was about, or a local model's choice, isn't the router's pick.
            is_pick = answers == "which_bill" or meta.selector == "rules"
            picked = next((b for b in bills if is_pick and b.ref == selection.document_ref), None)
            # While "which bill?" is open, only the answer to it gives a bill.
            otherwise = resolve_bill(bills, None if is_pick else selection.document_ref, scope_id, focus_id)
            still_open = answers == "which_bill" and len(bills) > 1
            bill = bill_for_reminder(question, picked, None if still_open else otherwise, bills)
        if bill and others:
            # Another bill with this one's title can't be told apart from it, so it doesn't count.
            apart = [other for other in others if other.title.casefold() != bill.title.casefold()]
            if bill_for_reminder(question, None, bill, [bill, *apart]) != bill:
                trace.append(TraceStep(kind="stopped", text="Stopped: you named another bill."))
                return reply(
                    f"This chat is only about {bill.title}. To set a reminder for another bill, open it first.",
                    "notice",
                    reason="other_bill",
                )
    if bill is None and tool in NEEDS_BILL:
        titles = [b.title for b in bills]
        listing = "\n".join(f"{n}. {title}" for n, title in enumerate(titles, start=1))
        trace.append(TraceStep(kind="asked", text="Asked which bill you mean."))
        return reply(
            f"Which bill do you mean?\n{listing}",
            "question",
            missing="which_bill",
            options=titles,
            option_ids=[ids[b.ref] for b in bills],
            pending=selection.model_copy(update={"document_ref": None}),
        )

    if tool == "answer_from_documents":
        # Search all the owner's documents unless the owner scoped the request or the message names a bill in full.
        named_ref = named_bill(question, bills)
        named = next((b for b in bills if b.ref == named_ref), None)
        searched = scope_id if scope_id else (ids[named.ref] if named else None)
        result = await generate_rag_answer(
            question=question,
            user_id=user_id,
            db=db,
            document_id=str(searched) if searched else None,
            history=history,
        )
        sources = [source.to_dict() for source in result.sources]
        where = "this document" if scope_id else trace_label(named.title or "this document") if named else "all your documents"
        trace.extend(_answer_steps(result, where, one_document=scope_id is not None))
        if scope_id:
            action = AssistantAction(
                kind="answer", meta=meta, trace=trace, document_id=scope_id, document_title=scope_title
            )
            return TurnResult(content=result.answer, action=action, sources=sources)
        return reply(result.answer, "answer", named, sources=sources)

    document = bill.document
    document_id, title, raw_text = ids[bill.ref], bill.title, document.raw_text
    revision = await latest_revision(db, document_id)
    link = TraceDocument(id=document_id, title=title or "this document")
    read_text = (
        f"Read the confirmed {link.title}, revision {revision.revision_number}."
        if revision else f"Read {link.title}, which had no confirmed values."
    )
    trace.append(TraceStep(kind="read_bill", text=read_text, documents=[link]))

    def not_confirmed() -> TurnResult:
        trace.append(_conflict_step("no_confirmed_bill"))
        return reply(
            f"{title} has no confirmed values yet. Open the bill, check the amount and dates, and confirm them first.",
            "notice",
            bill,
            reason="not_confirmed",
        )

    if tool == "get_bill_facts":
        if revision is not None:
            facts = BillFacts(
                confirmed=True,
                revision=revision.revision_number,
                amount_due=revision.amount_due,
                due_date=revision.due_date,
                billing_period_start=revision.billing_period_start,
                billing_period_end=revision.billing_period_end,
                evidence=revision.evidence,
            )
            content = (
                f"{title}: {_euro(revision.amount_due)} is due on {fmt_date(revision.due_date)}, "
                f"for {fmt_date(revision.billing_period_start)} to {fmt_date(revision.billing_period_end)}. "
                f"These are the values you confirmed (revision {revision.revision_number})."
            )
            return reply(content, "bill_facts", bill, facts=facts)
        review = extract_bill_review(raw_text)
        amount = review.amount_due.value if review else None
        due = date.fromisoformat(review.due_date.value) if review and review.due_date.value else None
        start = end = None
        if review and review.billing_period.value:
            first, second = review.billing_period.value.split("/")
            start, end = date.fromisoformat(first), date.fromisoformat(second)
        facts = BillFacts(
            confirmed=False,
            revision=None,
            amount_due=amount,
            due_date=due,
            billing_period_start=start,
            billing_period_end=end,
            evidence=review,
        )
        parts = []
        if amount:
            parts.append(f"amount due {_euro(amount)}")
        if due:
            parts.append(f"due date {fmt_date(due)}")
        if start and end:
            parts.append(f"billing period {fmt_date(start)} to {fmt_date(end)}")
        read = (
            f"{title} reads: {'; '.join(parts)}."
            if parts
            else f"I could not read the amount, due date or billing period from {title}."
        )
        content = f"{read} These have not been confirmed. Open the bill and check them against the original."
        return reply(content, "bill_facts", bill, facts=facts)

    if tool == "split_bill":
        if revision is None:
            return not_confirmed()
        saved = await list_housemates(db, user_id)
        if not saved:
            trace.append(TraceStep(kind="stopped", text="Stopped: no housemates were saved."))
            return reply(NO_HOUSEMATES, "notice", bill, reason="no_housemates")
        if len(saved) < 2:
            trace.append(TraceStep(kind="stopped", text="Stopped: only one housemate was saved."))
            return reply(ONE_HOUSEMATE, "notice", bill, reason="no_housemates")
        by_key = {person.label.casefold(): person for person in saved}
        names = [person.label for person in saved]
        chosen = []
        unknown = False
        for name in selection.people:
            person = by_key.get(name.casefold())
            if person is None:
                unknown = True
            elif person not in chosen:
                chosen.append(person)
        if not selection.people and selection.count in (None, len(saved)):
            chosen = list(saved)
        if unknown or len(chosen) < 2:
            trace.append(TraceStep(kind="asked", text="Asked who is sharing."))
            return reply(
                f"Who is sharing this bill? Your saved housemates are {', '.join(names)}.",
                "question",
                bill,
                missing="which_people",
                options=names,
                pending=selection.model_copy(update={"document_ref": None}),
            )
        try:
            preview = await preview_split(
                db,
                document,
                user_id,
                BillSplitRequest(
                    bill_revision=revision.revision_number, rule="equal", housemate_ids=[p.id for p in chosen]
                ),
            )
        except BillSplitConflict as conflict:
            trace.append(_conflict_step(conflict.code))
            return reply(CHANGED, "notice", bill, reason="changed")
        trace.append(TraceStep(
            kind="calculated", text=f"Split {_euro(preview.total)} between {len(preview.shares)} people in whole cents."
        ))
        shares = ", ".join(f"{share.label} {_euro(share.amount)}" for share in preview.shares)
        content = (
            f"Equal split of {_euro(preview.total)} from revision {preview.bill_revision}: {shares}. "
            "Nothing was saved. Open the bill to review and save this split."
        )
        return reply(content, "split_preview", bill, preview=preview)

    if tool == "propose_reminder":
        if revision is None:
            return not_confirmed()
        today = irish_today()
        if revision.due_date < today:
            trace.append(TraceStep(kind="stopped", text="Stopped: this bill is overdue."))
            return reply(
                f"{title} was due on {fmt_date(revision.due_date)}, "
                "so the date for a reminder before it has already passed.",
                "notice",
                bill,
                reason="overdue",
            )
        # The days come from the owner's own words, read whole, and never from the selection.
        dates = (revision.due_date, revision.billing_period_start, revision.billing_period_end)
        if answers == "how_many_days":
            reading = read_answer(question, title, dates)
        elif answers == "which_bill":
            # The newest message that gives a time wins, so a number given with the bill replaces the request's.
            for message in [question, *(requests or [])]:
                reading = read_choice(message, title, dates)
                if reading == ASK and message != question:
                    # The request can itself be an answer, such as "2 days before the gas bill is due".
                    reading = read_answer(message, title, dates)
                if reading != SETTING:
                    break
        else:
            reading = read_reminder(question, title, dates)
        # After "which bill?" the selector is "pending", whoever made the first selection.
        if reading == SETTING and meta.selector != "rules" and selection.days_before_due is not None:
            reading = ASK  # the model saw a number that isn't in this message
        days, setting = (reading if isinstance(reading, int) else None), None
        if reading == SETTING:
            preferences = await get_preferences_row(db, user_id)
            if preferences is not None:
                setting = preferences.reminder_days_before_due
                days = days_before_due(setting, revision.due_date, today)
        if days is None:
            trace.append(TraceStep(kind="asked", text="Asked how many days before the due date."))
            return reply(
                f"How many days before {title} is due should I remind you? It's due on {fmt_date(revision.due_date)}.",
                "question",
                bill,
                missing="how_many_days",
                # A number that couldn't be used is forgotten: the next message gives the days.
                pending=selection.model_copy(update={"document_ref": None, "days_before_due": None}),
            )
        numbers = await current_request_numbers(db, document_id)
        if numbers is None:
            return not_confirmed()
        number, split_number, proposal_number = numbers
        if number != revision.revision_number:
            # The bill was confirmed again since it was read, so its due date may be another one.
            trace.append(_conflict_step("revision_changed"))
            return reply(CHANGED, "notice", bill, reason="changed")
        try:
            proposal = await propose_reminder(
                db,
                document,
                user_id,
                ReminderProposalRequest(
                    action="bill_reminder",
                    days_before_due=days,
                    bill_revision=number,
                    bill_split=split_number,
                    base_proposal=proposal_number,
                ),
                source="assistant",
            )
        except ReminderConflict as conflict:
            trace.append(_conflict_step(conflict.code))
            if conflict.code == "proposal_pending":
                return reply(PENDING, "notice", bill, reason="proposal_pending")
            return reply(CHANGED, "notice", bill, reason="changed")
        if setting is not None:
            trace.append(_setting_step(setting, days, proposal.details.remind_on))
        trace.append(TraceStep(
            kind="proposed", text=f"Prepared reminder proposal {proposal.proposal_number} for your approval."
        ))
        details = proposal.details
        when = "on the day" if days == 0 else _days_before(days)
        content = (
            f"I've prepared a reminder for {title} on {fmt_date(details.remind_on)}, {when} "
            f"{_euro(details.amount_due)} is due on {fmt_date(details.due_date)}. "
            "Nothing is saved until you approve it."
        )
        return reply(content, "reminder_proposal", bill, proposal=proposal)

    # draft_enquiry
    if selection.topic is None:
        trace.append(TraceStep(kind="asked", text="Asked what to ask about."))
        return reply(
            "What should the question to the supplier be about?",
            "question",
            bill,
            missing="what_topic",
            pending=selection.model_copy(update={"document_ref": None}),
        )
    topic = selection.topic
    evidence = _evidence(raw_text, topic)
    period = (
        f" for {fmt_date(revision.billing_period_start)} to {fmt_date(revision.billing_period_end)}"
        if revision
        else ""
    )
    body = f"I have a question about {topic} on my bill{period}."
    if revision:
        body += f" The amount due is {_euro(revision.amount_due)}, payable by {fmt_date(revision.due_date)}."
    block = ""
    if evidence:
        block = "The bill shows:\n" + "\n".join(f'"{line.text}"' for line in evidence) + "\n\n"
    draft = (
        f"Subject: Question about {title}\n\nHello,\n\n{body}\n\n{block}"
        "Could you explain how this was worked out?\n\nThank you."
    )
    lines = len(evidence)
    draft_text = (
        f"Wrote a draft with {lines} line{'' if lines == 1 else 's'} quoted from {link.title}. Nothing was sent."
        if lines else "Wrote a draft for you to edit. Nothing was sent."
    )
    trace.append(TraceStep(kind="drafted", text=draft_text))
    return reply(
        "Here is a draft you can edit and send yourself. DocVault does not send it.",
        "enquiry_draft",
        bill,
        draft=draft,
        topic=topic,
        evidence=evidence,
    )
