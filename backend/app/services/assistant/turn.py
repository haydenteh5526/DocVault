"""One chat turn: answer a pending question, pick a tool (model, then keyword router) and run it."""
import re
import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models.base import ConversationMessage
from app.schemas.assistant import AssistantAction, Selection, SelectorMeta, TraceStep, TurnResult, trace_label
from app.services.assistant.bills import BillRef, owner_bills
from app.services.assistant.model import SelectorInput, select_by_model
from app.services.assistant.reminder_times import ASK, read_answer
from app.services.assistant.rules import (
    _ASKS,
    _OPENS_QUESTION,
    _fold,
    fill_pending,
    read_list_number,
    select_by_rules,
)
from app.services.assistant.tools import run_selection
from app.services.assistant.which_bill import bill_for_reminder
from app.services.bill_revisions import latest_revision
from app.services.housemates import list_housemates
from app.services.rag_service import ChatTurn


def _document_id(action: dict | None) -> uuid.UUID | None:
    try:
        return uuid.UUID(action["document_id"]) if action and action.get("document_id") else None
    except (ValueError, TypeError, KeyError):
        return None


_NEW_REQUEST = re.compile(
    r"(?:please )?(?:show|tell|find|list|open|search|compare|split|explain|give|get|read|check|look|summari[sz]e|draft"
    r")\b"
)


_GIVES_UP = re.compile(
    r"(?:(?:actually|please|ok|okay|no|oh)\b,? )*(?:cancel|stop|forget|never ?mind|no thanks|no thank you"
    r"|(?:don't|do not)(?! forget| let))\b|(?:no|nope)[.!]?$"
)


def _closed() -> TurnResult:
    """The reply when the owner gives up on a reminder DocBot was asking about."""
    trace = [
        TraceStep(kind="understood", text="Took your reply as the answer to the last question."),
        TraceStep(kind="stopped", text="Stopped: you cancelled this request."),
    ]
    meta = SelectorMeta(selector="pending", model=None, fallback_reason=None)
    action = AssistantAction(kind="notice", meta=meta, trace=trace, reason="cancelled")
    return TurnResult(content="OK, I won't prepare a reminder.", action=action)


async def _answers_how_many_days(
    db: AsyncSession, reply: str, asked_about: BillRef | None, bills: list[BillRef], housemates: list[str]
) -> bool:
    """Whether a reply to "How many days before the due date?" answers it, or tries to. If not, it's a new request."""
    if asked_about is None:
        return False
    # Decide the bill before any number is read, because a month can fit both. The reminder tool asks which if unclear.
    if bill_for_reminder(reply, None, asked_about, bills) not in (None, asked_about):
        return False
    revision = await latest_revision(db, asked_about.document.id)
    dates = (revision.due_date, revision.billing_period_start, revision.billing_period_end) if revision else None
    if read_answer(reply, asked_about.title, dates) != ASK:
        return True
    routed, folded = select_by_rules(reply, bills, housemates), _fold(reply).strip()
    if routed.tool not in ("propose_reminder", "answer_from_documents"):
        return False
    is_request = _ASKS.search(folded) or _OPENS_QUESTION.search(folded) or _NEW_REQUEST.match(folded)
    return not is_request and len(folded.split()) <= 8


def _open_requests(past: list[tuple[str, str, dict | None]]) -> list[str]:
    """The reminder request that "which bill?" is about, and the owner's replies to it so far, newest first."""
    requests = []
    for (_, content, _), (_, _, action) in zip(past[-2::-2], past[::-2], strict=False):
        action = action or {}
        if action.get("missing") != "which_bill" or (action.get("pending") or {}).get("tool") != "propose_reminder":
            break
        requests.append(content)
        if (action.get("meta") or {}).get("selector") != "pending":
            break  # this message was the request itself
    return requests


async def run_turn(
    db: AsyncSession,
    user_id: uuid.UUID,
    question: str,
    scope_id: uuid.UUID | None,
    earlier: list[ConversationMessage],
    scope_title: str | None = None,
    only_scope: bool = False,
) -> TurnResult:
    """`only_scope` is for a document's own chat: no other document is offered, so naming one cannot reach it."""
    # Read the earlier messages first: the tools may commit or roll back this session.
    past = [(m.role, m.content, m.action) for m in earlier]
    bills = await owner_bills(db, user_id)
    # In a document's own chat, the other titles only show that a reminder is meant for another bill.
    others = [bill for bill in bills if only_scope and bill.document.id != scope_id]
    if only_scope:
        bills = [bill for bill in bills if bill.document.id == scope_id]
    housemates = [person.label for person in await list_housemates(db, user_id)]
    ref_by_document = {bill.document.id: bill.ref for bill in bills}

    focus_id = None
    for role, _, action in reversed(past):
        document_id = _document_id(action)
        if role == "assistant" and document_id in ref_by_document:
            focus_id = document_id
            break

    rag_history = [ChatTurn(role=role, content=content) for role, content, _ in past]

    if past and past[-1][0] == "assistant":
        action = past[-1][2] or {}
        if action.get("kind") == "question" and action.get("pending"):
            try:
                pending = Selection.model_validate(action["pending"])
                if pending.tool == "propose_reminder" and _GIVES_UP.match(_fold(question).strip()):
                    return _closed()
                number = read_list_number(question) if action.get("missing") == "which_bill" else None
                if number is not None:
                    # A list number means the list the owner was shown, not today's list of bills.
                    shown = action.get("options") or []
                    offered = action.get("option_ids")
                    if offered:
                        # The ids the owner was offered, in order: the number chooses one of them.
                        matches = (
                            [bill for bill in bills if str(bill.document.id) == str(offered[number - 1])]
                            if 1 <= number <= len(offered)
                            else []
                        )
                    else:
                        matches = (
                            [bill for bill in bills if bill.title == shown[number - 1]]
                            if 1 <= number <= len(shown)
                            else []
                        )
                    filled = (
                        pending.model_copy(update={"document_ref": matches[0].ref}) if len(matches) == 1 else None
                    )
                elif action.get("missing") == "how_many_days":
                    # The reminder tool reads the days from the reply itself.
                    asked_about = next((bill for bill in bills if bill.document.id == _document_id(action)), None)
                    answers = await _answers_how_many_days(db, question, asked_about, bills, housemates)
                    filled = pending if answers else None
                else:
                    # For a reminder, a title written out in full is the bill, even with a shorter title inside it.
                    written = bill_for_reminder(question, None, None, bills) if pending.tool == "propose_reminder" else None
                    offered = [written] if written else bills
                    filled = fill_pending(pending, action.get("missing"), question, offered, housemates)
                    if filled is None and pending.tool == "propose_reminder" and action.get("missing") == "which_bill":
                        routed = select_by_rules(question, bills, housemates)
                        if routed.tool == "propose_reminder" and routed.document_ref is None:
                            # "Remind me about it" doesn't say which, so the question stays open.
                            filled = pending
                if filled is not None and action.get("missing") in ("which_people", "how_many_days", "what_topic"):
                    # The question was about a bill that was already resolved: keep it (by its current ref).
                    resolved = _document_id(action)
                    if resolved in ref_by_document:
                        filled = filled.model_copy(update={"document_ref": ref_by_document[resolved]})
                    elif resolved is not None:
                        # The bill the question was about has gone: never replace it with another bill.
                        filled = None
            except Exception:  # noqa: BLE001 - an unreadable stored question is treated as a new request
                filled = None
            if filled is not None:
                meta = SelectorMeta(selector="pending", model=None, fallback_reason=None)
                understood = TraceStep(kind="understood", text="Took your reply as the answer to the last question.")
                return await run_selection(
                    db, user_id, filled, bills, scope_id, focus_id, question, rag_history, meta, scope_title, understood,
                    answers=action.get("missing"), requests=_open_requests(past), others=others,
                )

    history: list[tuple[str, str]] = []
    for role, content, action in past[-6:]:
        if role == "user":
            history.append(("user", content))
            continue
        # Earlier assistant prose is never sent: a retrieval answer can repeat text from a document.
        kind = (action or {}).get("kind", "reply")
        ref = ref_by_document.get(_document_id(action))
        history.append(("assistant", f"[{kind} for {ref}]" if ref else f"[{kind}]"))

    data = SelectorInput(
        question=question,
        history=history,
        bills=[(bill.ref, bill.title) for bill in bills],
        focus_ref=ref_by_document.get(focus_id),
        housemates=housemates,
    )
    try:
        selection, reason = await select_by_model(data)
    except Exception as error:  # noqa: BLE001 - a selector failure of any kind falls back to the router
        selection, reason = None, f"error: {type(error).__name__}"
    if selection is None:
        selection = select_by_rules(question, bills, housemates)
        meta = SelectorMeta(
            selector="rules",
            model=None,
            fallback_reason=None if reason == "no model configured" else reason,
        )
        text = (
            "The local model couldn't work out what you asked, so key words were matched instead."
            if meta.fallback_reason else "Worked out what you asked by matching key words."
        )
    else:
        meta = SelectorMeta(selector="model", model=settings.ASSISTANT_MODEL, fallback_reason=None)
        text = f"Worked out what you asked with the local model {trace_label(settings.ASSISTANT_MODEL)}."
    if only_scope:
        selection = selection.model_copy(update={"document_ref": None})
    return await run_selection(
        db, user_id, selection, bills, scope_id, focus_id, question, rag_history, meta, scope_title,
        TraceStep(kind="understood", text=text), others=others,
    )
