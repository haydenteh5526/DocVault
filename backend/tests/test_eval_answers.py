"""Checks for the chat evaluation, including the frozen input data."""
import csv
import json
import random
import re
import uuid
from collections import Counter
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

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
    phrase = {"facts": [["October 100.55"]]}
    assert ev.score_facts("**October** 100.55", "answer", phrase) == "pass"
    assert ev.score_facts("October 100.55**1**", "answer", phrase) == "fail"


def test_app_hash_uses_only_normalised_python_paths_and_contents(tmp_path):
    a = tmp_path / "a.py"
    a.write_bytes(b"first\r\n")
    nested = tmp_path / "lib"
    nested.mkdir()
    b = nested / "b.py"
    b.write_bytes(b"second\n")
    original = ev.app_hash(tmp_path)
    assert re.fullmatch("[0-9a-f]{64}", original)
    a.write_bytes(b"first\n")
    (tmp_path / "readme.txt").write_text("ignored")
    cache = nested / "__pycache__"
    cache.mkdir()
    (cache / "ignored.py").write_text("ignored")
    assert ev.app_hash(tmp_path) == original
    b.write_bytes(b"changed\n")
    assert ev.app_hash(tmp_path) != original
    b.write_bytes(b"second\n")
    b.rename(tmp_path / "b.py")
    assert ev.app_hash(tmp_path) != original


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
    with pytest.raises(ValueError):
        await ev.ask(questions, "ollama", path, measured_run=True, version="v1", app_commit="bad")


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

    def write(question, context, history, *, check=False):
        if check:
            return "YES", 5
        calls.append(question)
        if len(calls) == 1:
            raise TimeoutError
        return "October", 123

    monkeypatch.setattr(rag_service, "_generate_answer_ollama", write)
    questions = [{"id": qid, "question": "Which month is on the statement?", "facts": [["October"]]}
                 for qid in ("Q01", "Q02")]
    path = tmp_path / "answers.jsonl"
    original = AsyncSession.rollback
    rollbacks = []

    async def rollback(db):
        rollbacks.append(spy.await_count)
        await original(db)

    monkeypatch.setattr(AsyncSession, "rollback", rollback)
    rows = await ev.ask(questions, "ollama", path, version="v2", app_commit="a" * 40)
    assert rollbacks == [1, 2]
    assert all(r["version"] == "v2" and r["app_commit"] == "a" * 40 for r in rows)
    assert all(r["app_hash"] == ev.app_hash() for r in rows)
    assert spy.await_count == 2
    assert all(call.kwargs["earlier"] == [] and call.kwargs["scope_id"] is None for call in spy.await_args_list)
    assert rows == [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    assert rows[0]["invalid_reason"] == "error: TimeoutError" and rows[0]["score"] == "fail"
    assert rows[1]["score"] == "pass" and rows[1]["prompt_tokens"] == 123 and rows[1]["sources"]


async def test_repeatable_bill_order(bills):
    for library in (bills, dict(reversed(bills.items()))):
        assert await ev.ingest(library) == 2
        async with async_session() as db:
            user_id = await ev.user_id(db)
            ordered = await owner_bills(db, user_id)
            assert [b.title for b in ordered] == [bills[d]["title"] for d in ("D02", "D01")]
            assert ordered[0].document.created_at > ordered[1].document.created_at


def test_money_or_date_questions_about_non_bills():
    docs = ev.load_library([ev.DEV, ev.FRESH])
    phrase = re.compile(r"\b(how much|amount|due|deadline|cost|total|pay by|last day)\b", re.I)
    count = sum(1 for q in ev.load_questions(True) if q["relevant"] and phrase.search(q["question"])
                and all(docs[d]["document_type"].casefold() != "bill" for d in q["relevant"]))
    assert count >= 12


async def test_keyword_fallback_is_invalid_on_embedding_failure(monkeypatch, tmp_path, bills):
    await ev.ingest(bills)

    def fail(_):
        raise embedding_service.EmbeddingError("unavailable")

    monkeypatch.setattr(embedding_service, "get_embedding", fail)
    monkeypatch.setattr(rag_service, "_generate_answer_ollama", lambda *args: ("October", 5))
    q = {"id": "Q01", "question": "Electricity", "facts": [["October"]]}
    row, = await ev.ask([q], "ollama", tmp_path / "out", version="v1", app_commit="1" * 40)
    assert row["sources"] and row["answer"] == "October"
    assert row["invalid_reason"] == "embedding failed" and row["score"] == "fail"


def questions():
    return [dict(id=f"N{i:02}", question=f"Fixture {i}", expected_answer=str(i), facts=[[str(i)]],
                 relevant=["D01"] if i <= 40 else []) for i in range(1, 61)]


@pytest.fixture
def measured(monkeypatch, tmp_path):
    monkeypatch.setenv("ALLOW_EVAL_SEED", "true")
    monkeypatch.setattr(settings, "ASSISTANT_MODEL", "")
    monkeypatch.setattr(ev, "MEASURED", tmp_path, raising=False)
    monkeypatch.setattr(ev, "user_id", AsyncMock(return_value=uuid.uuid4()))
    codes = {i: f"D{i:02}" for i in range(1, 51)}
    monkeypatch.setattr(ev.retrieval, "_document_codes", AsyncMock(return_value=codes))
    reply = SimpleNamespace(action=SimpleNamespace(kind="notice", document_id=None), sources=[], content="notice")
    spy = AsyncMock(return_value=reply)
    monkeypatch.setattr(turn, "run_turn", spy)
    return codes, spy


async def test_fixed_pass_and_library_guard(tmp_path, measured):
    codes, spy = measured
    args = dict(measured_run=True, version="v1", app_commit="1" * 40)
    for wrong in ("D51", "D01"):
        codes[50] = wrong
        with pytest.raises(ValueError, match="D50"):
            await ev.ask(questions(), "ollama", tmp_path, **args)
    assert not spy.called
    codes[50] = "D50"
    with pytest.raises(ValueError):
        await ev.ask(questions(), "ollama", tmp_path / "alternate", **args)
    await ev.ask(questions(), "ollama", tmp_path, **args)
    path = tmp_path / "v1-ollama.jsonl"
    original = path.read_bytes()
    for resume in (False, True):
        with pytest.raises(FileExistsError):
            await ev.ask(questions(), "ollama", tmp_path, resume=resume, **args)
    assert spy.await_count == 60 and path.read_bytes() == original
    events = [json.loads(line) for line in (tmp_path / "attempts.jsonl").read_text().splitlines()]
    assert [e["event"] for e in events] == ["start", "end"] * 5
    assert events[5]["status"] == "complete"
    with pytest.raises(ValueError, match="commit"):
        await ev.ask(questions(), "gemini", tmp_path, pace_seconds=5, **dict(args, app_commit="3" * 40))
    assert spy.await_count == 60


async def test_changed_app_blocks_resume_and_second_writer(tmp_path, measured, monkeypatch):
    _, spy = measured
    args = dict(measured_run=True, version="v1", app_commit="1" * 40)
    spy.side_effect = [spy.return_value, RuntimeError("stop")]
    with pytest.raises(RuntimeError, match="stop"):
        await ev.ask(questions(), "ollama", tmp_path, **args)
    monkeypatch.setattr(ev, "app_hash", lambda: "b" * 64)
    with pytest.raises(ValueError, match="hash"):
        await ev.ask(questions(), "ollama", tmp_path, resume=True, **args)
    with pytest.raises(ValueError, match="hash"):
        await ev.ask(questions(), "gemini", tmp_path, pace_seconds=5, **args)
    assert spy.await_count == 2


@pytest.mark.parametrize("pace", [0, 4.99, float("nan")])
async def test_measured_gemini_pace(tmp_path, measured, monkeypatch, pace):
    _, spy = measured
    monkeypatch.setattr(ev.asyncio, "sleep", AsyncMock())
    with pytest.raises(ValueError, match="pace-seconds"):
        await ev.ask(questions(), "gemini", tmp_path, pace, measured_run=True, version="v1", app_commit="1" * 40)
    assert spy.await_count == 0


async def test_daily_limit_preserves_rows_and_retry_even_on_resume(tmp_path, measured, monkeypatch):
    _, spy = measured
    sleep = AsyncMock()
    monkeypatch.setattr(ev.asyncio, "sleep", sleep)

    def limit(period):
        return Exception("429 RESOURCE_EXHAUSTED " + "quota details " * 65 +
                         f"quotaId: GenerateRequestsPer{period}PerProjectPerModel-FreeTier")

    # Keep the real forced writer and its 500-character error truncation.
    writer = Mock(side_effect=["saved", limit("Minute"), limit("Day"), limit("Day"), "retried", limit("Day")])
    def checked_writer(*args, check=False):
        return "YES" if check else writer(*args)

    monkeypatch.setattr(rag_service, "_generate_answer_gemini", checked_writer)

    async def chat(db, owner, question, **kwargs):
        answer = rag_service.generate_answer(question, "context")
        return SimpleNamespace(action=SimpleNamespace(kind="answer", document_id=None), sources=[], content=answer.text)

    spy.side_effect = chat
    args = dict(measured_run=True, version="v1", app_commit="1" * 40, pace_seconds=5)
    path = tmp_path / "v1-gemini.jsonl"

    async def until_limit(resume):
        with pytest.raises(RuntimeError, match="Daily quota"):
            await ev.ask(questions(), "gemini", tmp_path, resume=resume, **args)
        return list(map(json.loads, path.read_text().splitlines()))

    saved = await until_limit(False)
    assert writer.call_count == 3 and len(saved) == 2
    assert saved[0]["answer"] == "saved" and saved[1]["invalid_reason"]
    assert await until_limit(True) == saved
    assert writer.call_count == 4
    resumed = await until_limit(True)
    assert writer.call_count == 6 and len(resumed) == 2
    assert resumed[0] == saved[0] and resumed[1]["answer"] == "retried"
    writer.side_effect = None
    writer.return_value = "done"
    final = await ev.ask(questions(), "gemini", tmp_path, resume=True, **args)
    assert len(final) == 60 and final[:2] == resumed and all(not r["invalid_reason"] for r in final)
    assert [c.args[0] for c in writer.call_args_list[:7]] == [
        "Fixture 1", "Fixture 2", "Fixture 3", "Fixture 2", "Fixture 2", "Fixture 3", "Fixture 3",
    ]
    assert sleep.await_count >= 60 and all(c.args == (5,) for c in sleep.await_args_list)


async def test_interrupted_retry_cannot_ask_the_same_question_again(tmp_path, measured):
    _, spy = measured
    args = dict(measured_run=True, version="v1", app_commit="1" * 40)
    spy.side_effect = RuntimeError("stop")
    for resume in (False, True):
        with pytest.raises(RuntimeError, match="stop"):
            await ev.ask(questions(), "ollama", tmp_path, resume=resume, **args)
    spy.side_effect = None
    spy.reset_mock()
    rows = await ev.ask(questions(), "ollama", tmp_path, resume=True, **args)
    assert spy.await_count == 59 and rows[0]["invalid_reason"]
    assert ev.auto_rating(rows[0])["rating"] == "wrong"
    with pytest.raises(FileExistsError):
        await ev.ask(questions(), "ollama", tmp_path, resume=True, **args)


async def test_resume_only_missing_and_invalid_once(tmp_path, measured):
    _, spy = measured
    args = dict(measured_run=True, version="v1", app_commit="1" * 40)
    reply = spy.return_value
    spy.side_effect = [reply, reply, RuntimeError("stop")]
    with pytest.raises(RuntimeError, match="stop"):
        await ev.ask(questions(), "ollama", tmp_path, **args)
    path = tmp_path / "v1-ollama.jsonl"
    saved = [json.loads(line) for line in path.read_text().splitlines()]
    saved[1]["invalid_reason"] = "embedding failed"
    path.write_text("".join(json.dumps(r) + "\n" for r in saved))
    with pytest.raises(ValueError):
        await ev.ask(questions(), "ollama", tmp_path, resume=True, **dict(args, app_commit="2" * 40))
    spy.reset_mock()
    spy.side_effect = None
    rows = await ev.ask(questions(), "ollama", tmp_path, resume=True, **args)
    assert rows[0] == saved[0] and len(rows) == 60 and spy.await_count == 59
    assert rows[1]["attempt"] == 2 and rows[-1]["attempt"] == 2
    assert spy.await_args_list[0].args[2] == "Fixture 2"


@pytest.mark.parametrize("kind", ["notice", "question", "declined", "enquiry_draft", "reminder_proposal", "split_preview"])
def test_automatic_marks(kind):
    row = dict(kind=kind, answer="other")
    assert ev.auto_rating(row) == dict(rating="not_answered", citations_supported="yes", unsupported_claims="no")
    for manual in ("answer", "bill_facts"):
        assert ev.auto_rating(dict(row, kind=manual)) is None
    decline = dict(kind="answer", answer=rag_service.NOT_FOUND_ANSWER)
    assert ev.auto_rating(decline)["rating"] == "safely_declined"
    assert ev.auto_rating(dict(decline, invalid_reason="timeout")) == dict(
        rating="wrong", citations_supported="no", unsupported_claims="no")


@pytest.fixture
def passes(tmp_path):
    runs = {}
    for version in ("v1", "v2", "v3"):
        for writer in ("ollama", "gemini"):
            name = f"{version}-{writer}"
            path = runs[name] = tmp_path / f"{name}.jsonl"
            rows = [dict(question_id=q["id"], version=version, writer=writer, app_commit=version[-1] * 40,
                         app_hash=version[-1] * 64,
                         answer=q["expected_answer"], sources=[], kind="answer", invalid_reason=None, attempt=1)
                    for q in questions()]
            rows[0]["answer"] = "same" if version != "v1" else "different"
            rows[1]["sources"] = [dict(title="A" if writer == "ollama" else "B", document_id="D01")]
            rows[2]["kind"] = "notice"
            rows[3].update(attempt=2, invalid_reason="timeout")
            path.write_text("".join(json.dumps(r) + "\n" for r in rows))
    return runs


def test_blind_sheet_joins_every_row_once(tmp_path, passes):
    ev.write_sheet(passes, questions(), tmp_path, seed=7)
    sheet = (tmp_path / "rating_sheet.csv").read_text()
    assert all(label not in sheet for label in ("writer", "version", "v1", "v2", "v3", "ollama", "gemini"))
    items = {r["item_id"]: r for r in csv.DictReader(sheet.splitlines())}
    key = ev.retrieval._read_csv(tmp_path / "rating_key.csv")
    assert len(items) == 62 and len(key) == 360
    expected = {(r["version"], r["writer"], r["question_id"]): r
                for path in passes.values() for r in map(json.loads, path.read_text().splitlines())}
    for r in key:
        row = expected.pop((r["version"], r["writer"], r["question_id"]))
        item = items[r["item_id"]]
        assert item["question"] == f"Fixture {int(r['question_id'][1:])}"
        assert item["answer"] == row["answer"]
        assert item["sources"] == ev.retrieval._sources_text(row["sources"])
    assert not expected
    for existing in ("rating_key.csv", "rating_sheet.csv"):
        with pytest.raises(FileExistsError):
            ev.write_sheet(passes, questions(), tmp_path, seed=7)
        (tmp_path / existing).unlink()


@pytest.mark.parametrize("problem", ["missing", "duplicate", "short", "commit", "wrong_writer", "retry_pending"])
def test_reject_bad_passes(tmp_path, passes, problem):
    path = passes["v1-gemini"]
    rows = list(map(json.loads, path.read_text().splitlines()))
    if problem == "missing":
        del passes["v1-gemini"]
    elif problem == "duplicate":
        passes["v1-gemini"] = passes["v1-ollama"]
    elif problem == "short":
        rows.pop()
    elif problem == "commit":
        for row in rows:
            row["app_commit"] = "4" * 40
    elif problem == "wrong_writer":
        rows[0]["writer"] = "ollama"
    else:
        rows[3]["attempt"] = 1
    path.write_text("".join(json.dumps(r) + "\n" for r in rows))
    with pytest.raises(ValueError):
        ev.write_sheet(passes, questions(), tmp_path, seed=7)


@pytest.mark.parametrize("problem", ["mixed", "writers", "versions", "missing", "malformed"])
def test_sheet_checks_app_hashes(tmp_path, passes, problem):
    for writer in ("gemini", "ollama") if problem == "versions" else ("gemini",):
        path = passes[f"v1-{writer}"]
        rows = list(map(json.loads, path.read_text().splitlines()))
        if problem == "missing":
            del rows[0]["app_hash"]
        elif problem == "malformed":
            rows[0]["app_hash"] = "bad"
        elif problem == "mixed":
            rows[-1]["app_hash"] = "f" * 64
        else:
            for row in rows:
                row["app_hash"] = "2" * 64
        path.write_text("".join(json.dumps(r) + "\n" for r in rows))
    with pytest.raises(ValueError, match="hash"):
        ev.write_sheet(passes, questions(), tmp_path, seed=7)


@pytest.mark.parametrize("index", [0, 1, 2])
def test_not_answered_is_automatic_only(index):
    key = [dict(item_id="R001", automatic="")]
    marks = [[dict(item_id="R001", rating="correct", citations_supported="yes", unsupported_claims="no")]
             for _ in range(3)]
    marks[index][0]["rating"] = "not_answered"
    with pytest.raises(ValueError, match="Bad rating"):
        ev.final_ratings(key, *marks)


def test_owner_check_and_final_marks(tmp_path, passes):
    ev.write_sheet(passes, questions(), tmp_path, seed=7)
    key = ev.retrieval._read_csv(tmp_path / "rating_key.csv")
    ids = sorted({r["item_id"] for r in key if not r["automatic"]})
    first = [dict(item_id=i, rating="correct", citations_supported="yes", unsupported_claims="no") for i in ids]
    second = [dict(r) for r in first]
    second[0]["rating"] = "partial"
    drawn = random.Random(20261212).sample(ids[1:], 12)
    selected = ev.owner_check_items(first, second)
    assert set(selected) == set(drawn + [ids[0]]) and len(selected) == 13
    owner = [dict(r, rating="wrong" if r["item_id"] == ids[0] else "correct") for r in first if r["item_id"] in selected]
    for row in owner[1:3]:
        row.update(citations_supported="no", unsupported_claims="yes")
    final = ev.final_ratings(key, first, second, owner)
    assert len(final) == 360
    assert all(r["rating"] == "not_answered" for r in final if r["question_id"] == "N03")
    assert all(r["rating"] == "wrong" for r in final if r["item_id"] == ids[0] or r["question_id"] == "N04")
    owner[3]["unsupported_claims"] = "yes"
    with pytest.raises(ValueError, match="remaining"):
        ev.final_ratings(key, first, second, owner)
    for name, marks in (("rater1", first), ("rater2", second), ("owner", owner)):
        ev.retrieval._write_csv(tmp_path / f"ratings_{name}.csv", list(marks[0]), marks)
    ev._rate(tmp_path, "owner")
    assert [r["item_id"] for r in ev.retrieval._read_csv(tmp_path / "owner_sheet.csv")] == selected
    with pytest.raises(ValueError, match="remaining"):
        ev._rate(tmp_path, "finalise")
    rest = ev.retrieval._read_csv(tmp_path / "owner_remaining.csv")
    assert {r["item_id"] for r in rest} == set(ids) - set(selected)
    owner.extend(r for r in first if r["item_id"] not in selected)
    assert len(ev.final_ratings(key, first, second, owner)) == 360
    with pytest.raises(ValueError):
        ev.final_ratings(key, first, second, owner[1:])


def test_compare_and_decide_on_shipped_version(tmp_path, passes):
    ev.write_sheet(passes, questions(), tmp_path, seed=7)
    key = ev.retrieval._read_csv(tmp_path / "rating_key.csv")
    for r in key:
        i = int(r["question_id"][1:])
        limit = {"v1": 29, "v2": 32, "v3": 31}[r["version"]]
        r.update(rating="correct" if i <= limit else "safely_declined" if 40 < i <= 58 else "wrong",
                 unsupported_claims="yes" if i <= 4 else "no")
    report = ev.compare(key, questions())
    assert report["ollama"]["v1-v2"] == dict(wins=3, ties=37, losses=0, p=0.25)
    assert report["gemini"]["v2-v3"]["losses"] == 1
    assert report["gemini"]["v1-v3"]["wins"] == 2
    assert ev.decision(report) == dict(keep=False, shipped="v2", recommend=["ollama", "gemini"])
    for writer in ("ollama", "gemini"):
        report[writer]["v3"]["correct"] = 32
    assert ev.decision(report)["keep"]
    report["ollama"]["v3"]["unsupported"] = 5
    assert not ev.decision(report)["keep"]
    report["ollama"]["v3"].update(unsupported=4, declined=17)
    assert not ev.decision(report)["keep"]
    report["ollama"]["v2"]["declined"] = 17
    assert ev.decision(report) == dict(keep=True, shipped="v3", recommend=["gemini"])
    with pytest.raises(ValueError):
        ev.compare(key[:-1], questions())
