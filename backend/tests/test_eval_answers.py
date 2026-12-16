"""Checks for the chat evaluation, including the frozen input data."""
import csv
import json
import sys
import uuid
from collections import Counter
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import delete

from app.config import settings
from app.dependencies import async_session
from app.models.base import User
from app.services import embedding_service, rag_service
from app.services.assistant import tools, turn
from app.services.assistant.bills import owner_bills
from scripts import eval_answers as ev


def test_fresh_set():
    docs = ev.load_library([ev.DEV, ev.FRESH])
    assert set(docs) == {f"D{i:02}" for i in range(1, 51)}
    assert sum(8000 <= len(docs[f"D{i}"]["text"]) <= 20000 for i in range(31, 51)) == 5
    questions = ev.load_questions(True)
    assert {q["id"] for q in questions} == {f"N{i:02}" for i in range(1, 61)}
    assert Counter(q["category"] for q in questions) == {
        "exact": 10, "paraphrase": 10, "confuser": 6, "cross_document": 8, "long_document": 6,
        "unanswerable_absent": 10, "unanswerable_near_miss": 10,
    }
    old = {q["question"].casefold() for q in ev.retrieval.load_questions()}
    for q in questions:
        assert set(q["relevant"]) <= docs.keys(), q["id"]
        assert bool(q["relevant"]) == (not q["category"].startswith("unanswerable")), q["id"]
        assert q["question"].casefold() not in old, q["id"]


@pytest.mark.parametrize("fresh", [False, True])
def test_fact_groups(fresh):
    docs = ev.load_library([ev.DEV, ev.FRESH] if fresh else [ev.DEV])
    questions = ev.load_questions(fresh)
    assert sum(bool(q["facts"]) for q in questions) == 40
    for q in questions:
        if not q["relevant"]:
            assert q["facts"] == [], q["id"]
            continue
        assert q["facts"], q["id"]
        for group in q["facts"]:
            assert group and all(isinstance(s, str) and s.strip() for s in group), q["id"]
            if not q.get("computed"):
                assert any(ev.score_facts(docs[d]["text"], "answer", {"facts": [group]}) == "pass"
                           for d in q["relevant"]), q["id"]


def test_score_facts():
    q = {"facts": [["100.55"], ["October", "Oct"]]}
    assert ev.score_facts("OCT **100.55**", "answer", q) == "pass"
    for text in ("1100.55 October", "100.551 October", "100.55", "October 100x55"):
        assert ev.score_facts(text, "answer", q) == "fail"
    assert ev.score_facts(rag_service.NOT_FOUND_ANSWER, "answer", q) == "declined"
    assert ev.score_facts("Which bill do you mean?\n1. October", "question", q) == "not_answered"
    assert ev.score_facts(tools.NO_BILLS, "notice", q) == "not_answered"
    assert ev.score_facts("October 100.55", "answer", {"facts": []}) == "fail"


async def test_guards(monkeypatch, tmp_path):
    questions = [{"id": "N01"}]
    path = tmp_path / "answers.jsonl"
    monkeypatch.delenv("ALLOW_EVAL_SEED", raising=False)
    with pytest.raises(RuntimeError, match="ALLOW_EVAL_SEED"):
        await ev.ingest({})
    with pytest.raises(RuntimeError, match="ALLOW_EVAL_SEED"):
        await ev.ask(questions, "ollama", path)
    monkeypatch.setenv("ALLOW_EVAL_SEED", "true")
    with pytest.raises(RuntimeError, match="--measured-run"):
        await ev.ask(questions, "ollama", path)
    monkeypatch.setattr(sys, "argv", ["eval_answers.py", "ask", "--measured-run"])
    path.write_text("original")
    with pytest.raises(FileExistsError):
        await ev.ask(questions, "ollama", path)
    assert path.read_text() == "original"


@pytest.fixture
async def bills(monkeypatch):
    monkeypatch.setenv("ALLOW_EVAL_SEED", "true")
    monkeypatch.setattr(ev, "EMAIL", f"answers-test-{uuid.uuid4().hex}@example.invalid")
    monkeypatch.setattr(settings, "ASSISTANT_MODEL", "")
    monkeypatch.setattr(settings, "ANSWER_MODEL", "qwen3:8b")
    monkeypatch.setattr(embedding_service, "get_embeddings", lambda texts: [[1.0] * 1536 for _ in texts])
    docs = ev.retrieval.load_corpus(ev.retrieval.RETRIEVAL_DIR / "corpus")
    try:
        yield {d: dict(docs[d], document_type="Bill") for d in ("D01", "D02")}
    finally:
        async with async_session() as db:
            await db.execute(delete(User).where(User.email == ev.EMAIL))
            await db.commit()


async def test_chat_continues_after_failure(monkeypatch, tmp_path, bills):
    await ev.ingest(bills)
    spy = AsyncMock(wraps=turn.run_turn)
    monkeypatch.setattr(turn, "run_turn", spy)
    calls = []

    def write(question, context, history):
        calls.append(question)
        if len(calls) == 1:
            raise TimeoutError
        return "October", 123

    monkeypatch.setattr(rag_service, "_generate_answer_ollama", write)
    questions = [{"id": qid, "question": "Which month is on the statement?", "facts": [["October"]]}
                 for qid in ("Q01", "Q02")]
    path = tmp_path / "answers.jsonl"
    rows = await ev.ask(questions, "ollama", path)
    assert spy.await_count == 2
    assert all(call.kwargs["earlier"] == [] and call.kwargs["scope_id"] is None for call in spy.await_args_list)
    assert rows == [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    assert rows[0]["invalid_reason"] == "error: TimeoutError" and rows[0]["score"] == "fail"
    assert rows[1]["score"] == "pass" and rows[1]["prompt_tokens"] == 123 and rows[1]["sources"]


def test_blind_sheet_and_paired_comparison(tmp_path):
    questions = [{"id": "Q01", "category": "exact", "question": "Month?", "expected_answer": "October"}]
    runs = {}
    for version in ("before", "after"):
        for writer in ("ollama", "gemini"):
            name = f"{version}-{writer}"
            runs[name] = tmp_path / f"{name}.jsonl"
            runs[name].write_text(json.dumps({"question_id": "Q01", "answer": "October", "writer": writer}))
    ev.write_sheet(runs, questions, tmp_path, seed=7)
    sheet = (tmp_path / "rating_sheet.csv").read_text()
    assert len(list(csv.DictReader(sheet.splitlines()))) == 4
    assert all(label not in sheet for label in ("writer", "version", "before", "after", "ollama", "gemini"))
    key = list(csv.DictReader((tmp_path / "rating_key.csv").read_text().splitlines()))
    assert {row["run"] for row in key} == runs.keys()
    wrong = [{"question_id": i, "rating": "wrong"} for i in range(3)]
    right = [dict(row, rating="correct") for row in wrong]
    assert ev.compare(wrong, right[::-1]) == {"wins": 3, "ties": 0, "losses": 0, "p": 0.25}
    with pytest.raises(ValueError):
        ev.compare(wrong, right[1:])


async def test_repeatable_bill_order(bills):
    for library in (bills, dict(reversed(bills.items()))):
        assert await ev.ingest(library) == 2
        async with async_session() as db:
            user_id = await ev.user_id(db)
            ordered = await owner_bills(db, user_id)
            assert [b.title for b in ordered] == [bills[d]["title"] for d in ("D02", "D01")]
            assert ordered[0].document.created_at > ordered[1].document.created_at
