"""Each document has its own chat, found by id and limited to the signed-in account."""
import asyncio
import uuid

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import func, select, update

from app.dependencies import async_session
from app.main import app
from app.models.base import Conversation, ConversationMessage, Document, ReminderProposal
from app.schemas.assistant import Selection
from app.services.auth_service import create_access_token
from app.services.rag_service import RAGResult, Source
from tests.accounts import create_users_and_document, delete_users


def _bill(amount):
    return (
        f"Electricity bill\nTotal amount due: EUR {amount}\n"
        "Billing period: 1 October 2026 to 31 October 2026\nPayment due date: 23 November 2026"
    )


class Api:
    def __init__(self, client, user_id):
        self.client = client
        self.headers = {"Authorization": f"Bearer {create_access_token(user_id)}"}

    async def call(self, method, path, expected=200, **body):
        response = await self.client.request(method, f"/api/v1/{path}", headers=self.headers, json=body or None)
        assert response.status_code == expected, response.text
        return response.json() if response.content else None

    async def open(self, document_id):
        return await self.call("POST", "conversations", 201, document_id=str(document_id))

    async def say(self, chat, question, **body):
        reply = await self.call("POST", f"conversations/{chat['id']}/messages", question=question, **body)
        return reply["assistant_message"]


@pytest.fixture
async def bills():
    """An owner with two bills called "Bill" (€45.00 and €80.10), and another account."""
    owner_id, other_id, first = await create_users_and_document(raw_text=_bill("45.00"))
    async with async_session() as db:
        await db.execute(update(Document).where(Document.id == first).values(title="Bill"))
        second = Document(user_id=owner_id, title="Bill", s3_key_original="x", raw_text=_bill("80.10"),
                          processing_status="complete")
        db.add(second)
        await db.commit()
        second_id = second.id
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield Api(client, owner_id), Api(client, other_id), first, second_id
    await delete_users(owner_id, other_id)


async def _rows(model):
    async with async_session() as db:
        return (await db.execute(select(func.count()).select_from(model))).scalar_one()


async def test_two_documents_with_the_same_title_have_separate_chats(bills):
    owner, _, first, second = bills
    chats = {document_id: await owner.open(document_id) for document_id in (first, second)}
    for document_id, amount in ((first, "45.00"), (second, "80.10")):
        reply = await owner.say(chats[document_id], "How much is this bill?", document_id=str(document_id))
        assert reply["action"]["document_id"] == str(document_id) and f"€{amount}" in reply["content"]
    listed = {chat["id"]: chat["document_id"] for chat in await owner.call("GET", "conversations")}
    assert listed == {chats[first]["id"]: str(first), chats[second]["id"]: str(second)}


async def test_opening_a_documents_chat_again_gives_the_same_chat_with_its_messages(bills):
    owner, _, first, second = bills
    chat = await owner.open(first)
    await owner.say(chat, "How much is this bill?")
    again = await owner.call("POST", "conversations", 200, document_id=str(first))
    assert again["id"] == chat["id"]
    assert [message["role"] for message in again["messages"]] == ["user", "assistant"]
    assert (await owner.open(second))["id"] != chat["id"]
    # Once deleted, the next question starts a new one.
    await owner.call("DELETE", f"conversations/{chat['id']}", 204)
    assert (await owner.open(first))["id"] != chat["id"]


async def test_opening_a_documents_chat_twice_at_once_gives_one_chat(bills):
    owner, _, first, _ = bills
    path, body = "/api/v1/conversations", {"document_id": str(first)}
    replies = await asyncio.gather(
        *(owner.client.post(path, headers=owner.headers, json=body) for _ in range(5))
    )
    assert sorted(reply.status_code for reply in replies) == [200, 200, 200, 200, 201]
    assert len({reply.json()["id"] for reply in replies}) == 1
    assert len(await owner.call("GET", "conversations")) == 1


async def test_a_renamed_document_keeps_its_chat_and_the_chat_keeps_its_title(bills):
    owner, _, first, _ = bills
    chat = await owner.open(first)
    assert (chat["title"], chat["document_id"]) == ("[Bill] Chat", str(first))
    async with async_session() as db:
        await db.execute(update(Document).where(Document.id == first).values(title="Gas"))
        await db.commit()
    await owner.say(chat, "How much is this bill?")
    detail = await owner.call("GET", f"conversations/{chat['id']}")
    assert (detail["title"], detail["document_id"]) == ("[Bill] Chat", str(first))


async def test_the_longest_document_title_still_gets_a_chat(bills):
    owner, _, first, _ = bills
    async with async_session() as db:
        await db.execute(update(Document).where(Document.id == first).values(title="x" * 255))
        await db.commit()
    assert (await owner.open(first))["title"].endswith("] Chat")


@pytest.mark.parametrize("question", ["How much is the Gas bill?", "Remind me two days before the Gas bill is due"])
@pytest.mark.parametrize("selected_by_model", [False, True])
async def test_naming_another_bill_never_leaves_the_chats_document(bills, monkeypatch, question, selected_by_model):
    owner, _, first, second = bills
    async with async_session() as db:
        await db.execute(update(Document).where(Document.id == second).values(title="Gas"))
        await db.commit()
    offered = []

    async def model(data, client=None):
        offered.append(data.bills)
        if not selected_by_model:
            return None, "no model configured"
        return Selection(tool="get_bill_facts", document_ref="bill-2"), None

    monkeypatch.setattr("app.services.assistant.turn.select_by_model", model)
    reply = await owner.say(await owner.open(first), question)
    assert reply["action"]["document_id"] in (str(first), None)
    assert "80.10" not in reply["content"]
    assert [title for _, title in offered[0]] == ["Bill"]


async def test_a_reminder_for_another_bill_is_not_prepared_here(bills):
    owner, _, first, second = bills
    async with async_session() as db:
        await db.execute(update(Document).where(Document.id == first).values(title="Vodafone"))
        await db.execute(update(Document).where(Document.id == second).values(title="River gas bill"))
        await db.commit()
    chat = await owner.open(first)
    before = await _rows(ReminderProposal)
    for question in ("Remind me about the River gas bill 2 days before", "Remind me about the gas bill 2 days before"):
        reply = await owner.say(chat, question)
        assert reply["content"] == "This chat is only about Vodafone. To set a reminder for another bill, open it first."
        assert (reply["action"]["reason"], reply["action"]["document_id"]) == ("other_bill", None)
        assert reply["action"]["trace"][-1]["text"] == "Stopped: you named another bill."
    assert await _rows(ReminderProposal) == before


async def test_a_document_that_is_not_a_bill_keeps_its_own_chat(bills, monkeypatch):
    owner, _, first, _ = bills
    async with async_session() as db:
        await db.execute(update(Document).where(Document.id == first).values(title="Lease", raw_text="Rent is due."))
        await db.commit()
    searched = []

    async def answer(**kwargs):
        searched.append(kwargs["document_id"])
        return RAGResult("From the lease.", [])

    monkeypatch.setattr("app.services.assistant.tools.generate_rag_answer", answer)
    chat = await owner.open(first)
    refused = await owner.say(chat, "Remind me two days before the Bill bill is due")
    assert refused["action"]["reason"] == "not_a_bill" and refused["action"]["document_id"] == str(first)
    await owner.say(chat, "What does it say about pets?")
    assert searched == [str(first)]


async def test_the_steps_in_a_documents_chat_name_only_that_document(bills, monkeypatch):
    owner, _, first, second = bills
    async with async_session() as db:
        await db.execute(update(Document).where(Document.id == second).values(title="Gas"))
        await db.commit()

    async def answer(**kwargs):
        return RAGResult("From the bill.", [Source(str(first), "Bill", "private", 0.9)], outcome="passages")

    monkeypatch.setattr("app.services.assistant.tools.generate_rag_answer", answer)
    chat = await owner.open(first)
    for question, step, linked in [
        ("Remind me two days before the Gas bill is due", "Stopped: you named another bill.", []),
        ("Remind me two days before this bill is due", "Read Bill, which had no confirmed values.", [str(first)]),
        ("What does the Gas bill say about pets?", "Searched this document: 1 passage.", [str(first)]),
    ]:
        trace = (await owner.say(chat, question))["action"]["trace"]
        assert trace[1]["text"] == step
        assert [doc["id"] for each in trace for doc in each["documents"]] == linked
        assert "Gas" not in str(trace)
    async with async_session() as db:
        await db.execute(update(Document).where(Document.id == first).values(title="Lease", raw_text="Rent is due."))
        await db.commit()
    trace = (await owner.say(chat, "Remind me two days before it is due"))["action"]["trace"]
    assert trace[-1]["text"] == "Stopped: I couldn't use this document as a bill."


async def test_a_question_with_no_document_id_uses_the_chats_document(bills):
    owner, _, first, _ = bills
    reply = await owner.say(await owner.open(first), "How much is this bill?")
    assert reply["action"]["document_id"] == str(first)


async def test_another_documents_id_is_refused_before_anything_runs(bills, monkeypatch):
    owner, _, first, second = bills
    chat = await owner.open(first)

    async def never(*args, **kwargs):
        raise AssertionError("the turn ran")

    monkeypatch.setattr("app.routers.conversations.run_turn", never)
    messages, proposals = await _rows(ConversationMessage), await _rows(ReminderProposal)
    for wrong in (second, uuid.uuid4()):
        refused = await owner.call("POST", f"conversations/{chat['id']}/messages", 409,
                                   question="Remind me two days before it is due", document_id=str(wrong))
        assert refused["detail"]["code"] == "document_mismatch"
    assert (await _rows(ConversationMessage), await _rows(ReminderProposal)) == (messages, proposals)


async def test_another_accounts_document_is_not_found_and_its_chats_never_appear(bills):
    owner, other, first, _ = bills
    before = await _rows(Conversation)
    for missing in (first, uuid.uuid4()):
        assert (await other.call("POST", "conversations", 404, document_id=str(missing)))["detail"] == "Document not found"
    assert await _rows(Conversation) == before
    chat = await owner.open(first)
    assert await other.call("GET", "conversations") == []
    await other.call("GET", f"conversations/{chat['id']}", 404)
    await other.call("POST", f"conversations/{chat['id']}/messages", 404, question="Hello", document_id=str(first))


async def test_deleting_a_document_deletes_its_chat_and_no_other(bills, monkeypatch):
    owner, _, first, second = bills
    monkeypatch.setattr("app.routers.documents.storage_service.delete_file", lambda key: None)
    gone, kept = await owner.open(first), await owner.open(second)
    normal = await owner.call("POST", "conversations", 201, title="Hello")
    await owner.say(gone, "How much is this bill?")
    await owner.call("DELETE", f"documents/{first}", 204)
    assert {chat["id"] for chat in await owner.call("GET", "conversations")} == {kept["id"], normal["id"]}
    async with async_session() as db:
        left = select(func.count()).where(ConversationMessage.conversation_id == uuid.UUID(gone["id"]))
        assert (await db.execute(left)).scalar_one() == 0


async def test_a_document_deleted_while_its_reply_is_written_is_not_found(bills, monkeypatch):
    owner, _, first, _ = bills
    chat = await owner.open(first)
    from app.routers import conversations

    real = conversations.run_turn

    async def deleted_meanwhile(*args, **kwargs):
        result = await real(*args, **kwargs)
        async with async_session() as db:
            await db.delete(await db.get(Document, first))
            await db.commit()
        return result

    monkeypatch.setattr(conversations, "run_turn", deleted_meanwhile)
    await owner.call("POST", f"conversations/{chat['id']}/messages", 404, question="How much is this bill?")


async def test_a_pinned_chat_says_so_when_it_is_reloaded(bills):
    owner, _, first, _ = bills
    chat = await owner.open(first)
    assert chat["is_pinned"] is False
    pinned = await owner.call("PATCH", f"conversations/{chat['id']}", is_pinned=True)
    assert pinned["document_id"] == str(first)
    assert (await owner.call("GET", f"conversations/{chat['id']}"))["is_pinned"] is True


async def test_a_normal_chat_takes_its_first_question_as_its_title_even_with_a_bracket(bills):
    owner, _, _, _ = bills
    chat = await owner.call("POST", "conversations", 201, title="[draft")
    assert chat["document_id"] is None
    await owner.say(chat, "[urgent] how much do I owe?")
    [listed] = await owner.call("GET", "conversations")
    assert (listed["title"], listed["document_id"]) == ("[urgent] how much do I owe?", None)
