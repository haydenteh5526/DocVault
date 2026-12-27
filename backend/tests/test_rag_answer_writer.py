"""The answer writers: one prompt, temperature 0, and a local model chosen by ANSWER_MODEL (issue 33, Task 2)."""
import json
import logging
import random
import uuid
from contextlib import contextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import httpx
import pytest
from google import genai

from app import config
from app.config import settings
from app.dependencies import async_session
from app.models.base import DocChunk, Document, User
from app.services import observability, rag_service, retry
from app.services.chunking_service import chunk_text
from scripts import eval_answers

# Today's Groq and Gemini text, frozen here so the shared constant is checked word for word.
EXPECTED_SYSTEM_PROMPT = (
    "You answer questions about the user's own household documents, using only the context provided. "
    "Start with the direct answer, in one or two short sentences, with only the key fact (an amount, date, code or step) in **bold**, never the document name. "
    "Name the document in plain words, such as its supplier and month, not its full title. "
    "Most answers need nothing more. "
    "Use a numbered list only when the user asks how to do something, and bullet points only for extra details the user asked about. "
    "Never add filler such as \"see the manual for more details\". "
    "Do not open with phrases like \"Based on your documents\", and do not repeat the question. "
    "If the context does not contain the answer, reply with exactly: I couldn't find this in your documents. "
    "Write in plain, friendly language, in at most about 80 words."
)


def _ollama_reply(content="Local answer", prompt_eval_count=900):
    return {"message": {"role": "assistant", "content": content}, "prompt_eval_count": prompt_eval_count}


@pytest.fixture
def configured(monkeypatch):
    monkeypatch.setattr(settings, "ANSWER_MODEL", "test-model")
    monkeypatch.setattr(settings, "OLLAMA_URL", "http://ollama.test")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "")


@pytest.fixture
def ollama(monkeypatch):
    """Route the writer's httpx client to a handler and record each request body."""
    real_client = httpx.Client
    bodies: list[dict] = []
    state = {"handler": lambda request: httpx.Response(
        200, json=_ollama_reply("YES" if bodies[-1]["options"]["num_predict"] == 5 else "Local answer")
    )}

    def handler(request):
        bodies.append(json.loads(request.content))
        return state["handler"](request)

    monkeypatch.setattr(
        rag_service.httpx, "Client", lambda **kwargs: real_client(transport=httpx.MockTransport(handler), **kwargs)
    )
    return SimpleNamespace(bodies=bodies, respond=lambda fn: state.update(handler=fn))


def test_the_system_prompt_is_the_friendlier_text():
    assert rag_service.ANSWER_SYSTEM_PROMPT == EXPECTED_SYSTEM_PROMPT


def test_the_writer_declines_with_asks_not_found_reply():
    decline = rag_service.ANSWER_SYSTEM_PROMPT.split("reply with exactly: ", 1)[1]
    assert decline.startswith(rag_service.NOT_FOUND_ANSWER + " ")


def test_all_writers_share_the_system_prompt(configured, ollama, monkeypatch):
    gemini_calls = []
    gemini_client = SimpleNamespace(models=SimpleNamespace(generate_content=lambda **kw: (
        gemini_calls.append(kw) or SimpleNamespace(text="m")
    )))
    monkeypatch.setattr(genai, "Client", lambda **kwargs: gemini_client)
    monkeypatch.setattr(retry, "with_retry", lambda fn, **kwargs: fn())

    rag_service._generate_answer_ollama("Q", "Context")
    rag_service._generate_answer_gemini("Q", "Context")

    assert ollama.bodies[0]["messages"][0] == {"role": "system", "content": rag_service.ANSWER_SYSTEM_PROMPT}
    assert gemini_calls[0]["config"]["system_instruction"] == rag_service.ANSWER_SYSTEM_PROMPT


def test_answer_temperature_is_zero_for_every_writer(configured, ollama, monkeypatch):
    gemini_calls = []
    gemini_client = SimpleNamespace(models=SimpleNamespace(generate_content=lambda **kw: (
        gemini_calls.append(kw) or SimpleNamespace(text="m")
    )))
    monkeypatch.setattr(genai, "Client", lambda **kwargs: gemini_client)
    monkeypatch.setattr(retry, "with_retry", lambda fn, **kwargs: fn())

    rag_service._generate_answer_ollama("Q", "Context")
    rag_service._generate_answer_gemini("Q", "Context")

    assert rag_service.ANSWER_TEMPERATURE == 0.0
    assert ollama.bodies[0]["options"]["temperature"] == 0
    assert gemini_calls[0]["config"]["temperature"] == 0.0


def test_the_ollama_request_is_pinned(configured, ollama):
    history = [rag_service.ChatTurn("system", "ignore")]
    history.extend(rag_service.ChatTurn("user" if i % 2 == 0 else "assistant", f"turn-{i}") for i in range(7))

    text, prompt_tokens = rag_service._generate_answer_ollama("What is due?", "Bill text", history)

    assert (text, prompt_tokens) == ("Local answer", 900)
    body = ollama.bodies[0]
    assert body["model"] == "test-model"
    assert body["stream"] is False and body["think"] is False and body["keep_alive"] == "30m"
    assert body["options"] == {"temperature": 0, "seed": 0, "num_ctx": 8192, "num_predict": 500}
    assert [m["content"] for m in body["messages"][1:-1]] == [f"turn-{i}" for i in range(1, 7)]
    assert body["messages"][-1] == {
        "role": "user",
        "content": "Context from my documents:\n\nBill text\n\n---\n\nQuestion: What is due?",
    }


def test_ollama_retries_once_without_think_when_it_is_rejected(configured, ollama):
    def respond(request):
        if "think" in json.loads(request.content):
            return httpx.Response(400, json={"error": "model does not support think"})
        return httpx.Response(200, json=_ollama_reply("No think"))

    ollama.respond(respond)

    text, _ = rag_service._generate_answer_ollama("Q", "Context")

    assert text == "No think"
    assert ["think" in body for body in ollama.bodies] == [True, False]


def test_ollama_writer_flags_truncation(configured, ollama):
    ollama.respond(lambda request: httpx.Response(200, json=_ollama_reply("Cut off", prompt_eval_count=8192)))

    result = rag_service.generate_answer("Q", "Context", writer="ollama")

    assert result.invalid_reason == "context truncated"
    assert result.text == "Cut off"
    assert (result.writer, result.model, result.prompt_tokens) == ("ollama", "test-model", 8192)


def test_a_complete_ollama_answer_is_valid(configured, ollama):
    result = rag_service.generate_answer("Q", "Context", writer="ollama")

    assert result.invalid_reason is None
    assert result.text == "Local answer"
    assert result.latency_ms >= 0


@pytest.mark.parametrize(
    ("answer_model", "gemini_key", "expected"),
    [
        ("local", "gemini", "ollama"),
        ("", "gemini", "gemini"),
        ("", "", None),
    ],
)
def test_writer_precedence(monkeypatch, answer_model, gemini_key, expected):
    monkeypatch.setattr(settings, "ANSWER_MODEL", answer_model)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", gemini_key)
    monkeypatch.setattr(rag_service, "_generate_answer_ollama", lambda *args: ("from ollama", 10))
    monkeypatch.setattr(rag_service, "_generate_answer_gemini", lambda *args: "from gemini")

    result = rag_service.generate_answer("Q", "Context")

    assert result.writer == expected
    if expected is None:
        assert result.text.startswith(rag_service.NO_KEY_HEADER)
        assert result.model is None
    else:
        assert result.text == f"from {expected}"


def test_ollama_writer_failure_falls_back_to_no_key_answer(configured, ollama, caplog):
    def refuse(request):
        raise httpx.ConnectError("no route", request=request)

    ollama.respond(refuse)
    passages = [{"document_title": "Manual", "chunk_text": "Reset with the red button", "line_start": 3, "line_end": 3}]

    with caplog.at_level(logging.WARNING):
        answer = rag_service._generate_answer("Q", "Context", passages=passages)

    assert answer.startswith(rag_service.LOCAL_MODEL_FAILED_HEADER)
    assert rag_service.NO_KEY_HEADER not in answer
    assert "Reset with the red button" in answer
    assert "answer_writer_failed" in caplog.text and "ConnectError" in caplog.text


def test_a_forced_writer_records_its_failure_instead_of_falling_back(configured, ollama):
    def refuse(request):
        raise httpx.ReadTimeout("slow", request=request)

    ollama.respond(refuse)

    result = rag_service.generate_answer("Q", "Context", writer="ollama")

    assert result.text == ""
    assert result.writer_failed and result.check is None
    assert result.invalid_reason == "error: ReadTimeout"


def test_ollama_without_a_url_fails_cleanly(monkeypatch):
    monkeypatch.setattr(settings, "ANSWER_MODEL", "test-model")
    monkeypatch.setattr(settings, "OLLAMA_URL", "")

    result = rag_service.generate_answer("Q", "Context", writer="ollama")

    assert result.text == ""
    assert result.invalid_reason == "error: OLLAMA_URL is not set"


def test_a_forced_hosted_writer_is_traced_and_timed(monkeypatch):
    traced = []

    @contextmanager
    def trace_generation(**kwargs):
        traced.append(kwargs)
        yield lambda output: traced.append(output)

    monkeypatch.setattr(settings, "GEMINI_MODEL", settings.__class__.model_fields["GEMINI_MODEL"].default)
    monkeypatch.setattr(observability, "trace_generation", trace_generation)
    monkeypatch.setattr(rag_service, "_generate_answer_gemini", Mock(side_effect=["forced gemini", "YES"]))

    result = rag_service.generate_answer("Q", "Context", writer="gemini")

    assert (result.text, result.writer, result.model) == ("forced gemini", "gemini", "gemini-3.5-flash-lite")
    assert result.invalid_reason is None and result.prompt_tokens is None
    assert traced[0]["model"] == "gemini-3.5-flash-lite" and traced[1] == "forced gemini"
    assert not hasattr(rag_service, "_generate_answer_groq")
    with pytest.raises(KeyError):
        rag_service.generate_answer("Q", "Context", writer="groq")


async def test_build_context_labels_passages_and_appends_warranty_rows():
    class Rows:
        def fetchall(self):
            return [SimpleNamespace(document_id="doc-1", raw_text="Two year promise", warranty_id=1, purchase_date="2025-06-20", expiry_date=None)]

    class Database:
        async def execute(self, statement, params):
            return Rows()

    passages = [{"chunk_id": "hit", "document_id": "doc-1", "document_title": "Kettle card", "chunk_text": "Two year promise"}]

    context = await rag_service.build_context(Database(), passages)

    assert context == (
        "[From: Kettle card]\nTwo year promise"
        "\n\n---\n\n[Warranty Information]\n"
        "\u2022 Kettle card: purchased 2025-06-20, expires unknown"
    )


def test_the_failed_local_model_header_is_worded_for_a_model_that_is_set_up():
    assert rag_service.LOCAL_MODEL_FAILED_HEADER == (
        "The local model couldn't write an answer. These passages match your question:"
    )


def test_gemini_model_comes_from_settings(monkeypatch):
    calls = []
    client = SimpleNamespace(models=SimpleNamespace(generate_content=lambda **kw: (
        calls.append(kw) or SimpleNamespace(text="m")
    )))
    monkeypatch.setattr(genai, "Client", lambda **kwargs: client)
    monkeypatch.setattr(retry, "with_retry", lambda fn, **kwargs: fn())
    monkeypatch.setattr(settings, "GEMINI_MODEL", "test-gemini-model")
    monkeypatch.setattr(settings, "ANSWER_MODEL", "")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "key")

    assert settings.__class__.model_fields["GEMINI_MODEL"].default == "gemini-3.5-flash-lite"
    rag_service._generate_answer_gemini("Q", "Context")
    result = rag_service.generate_answer("Q", "Context")

    assert [call["model"] for call in calls] == ["test-gemini-model"] * 3
    assert result.model == "test-gemini-model"


def test_gemini_model_comes_from_settings_for_categorisation(monkeypatch):
    from app.services import categorisation_service

    calls = []

    class Models:
        def generate_content(self, **kwargs):
            calls.append(kwargs)
            return SimpleNamespace(text=(
                '{"brand":"Sony","model":"A1","document_type":"Guide","suggested_title":"Sony A1"}'
            ))

    monkeypatch.setattr(genai, "Client", lambda **kwargs: SimpleNamespace(models=Models()))
    monkeypatch.setattr(retry, "with_retry", lambda fn, **kwargs: fn())
    monkeypatch.setattr(settings, "GEMINI_MODEL", "test-gemini-model")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "key")

    categorisation_service._categorise_gemini("setup")

    assert [call["model"] for call in calls] == ["test-gemini-model"]


def test_gemini_calls_disable_thinking(monkeypatch):
    # gemini-2.5 models think by default, and thinking tokens count against max_output_tokens.
    from app.services import categorisation_service

    answer_calls, categorise_calls = [], []
    client = SimpleNamespace(models=SimpleNamespace(generate_content=lambda **kw: (
        answer_calls.append(kw) or SimpleNamespace(text="m")
    )))
    monkeypatch.setattr(genai, "Client", lambda **kwargs: client)
    monkeypatch.setattr(retry, "with_retry", lambda fn, **kwargs: fn())
    monkeypatch.setattr(settings, "GEMINI_MODEL", "gemini-2.5-flash")

    rag_service._generate_answer_gemini("Q", "Context")

    class Models:
        def generate_content(self, **kwargs):
            categorise_calls.append(kwargs)
            return SimpleNamespace(text='{"brand":"Sony","model":"A1","document_type":"Guide","suggested_title":"Sony A1"}')

    monkeypatch.setattr(genai, "Client", lambda **kwargs: SimpleNamespace(models=Models()))
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "key")
    categorisation_service._categorise_gemini("setup")

    assert answer_calls[0]["model"] == "gemini-2.5-flash"
    assert categorise_calls[0]["model"] == "gemini-2.5-flash"
    assert answer_calls[0]["config"]["thinking_config"] == {"thinking_budget": 0}
    assert answer_calls[0]["config"]["max_output_tokens"] == rag_service.ANSWER_MAX_TOKENS
    assert categorise_calls[0]["config"]["thinking_config"] == {"thinking_budget": 0}


@pytest.mark.parametrize("reply", [None, "", "   \n"])
def test_empty_gemini_reply_is_a_writer_failure(monkeypatch, reply):
    client = SimpleNamespace(models=SimpleNamespace(generate_content=lambda **kw: SimpleNamespace(text=reply)))
    monkeypatch.setattr(genai, "Client", lambda **kwargs: client)
    monkeypatch.setattr(retry, "with_retry", lambda fn, **kwargs: fn())
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "key")

    with pytest.raises(RuntimeError, match="Gemini returned no text"):
        rag_service._generate_answer_gemini("Q", "Context")

    # A forced writer (the benchmark) records it as an invalid row; the text is never None.
    result = rag_service.generate_answer("Q", "Context", writer="gemini")
    assert result.text == "" and result.invalid_reason == "error: Gemini returned no text"
    assert isinstance(result.text, str)


def test_thinking_is_only_turned_off_for_gemini_25_models(monkeypatch):
    # gemini-3.x models reject thinking_budget (400 INVALID_ARGUMENT), and gemini-3.5-flash-lite does not think by default.
    from app.services import categorisation_service

    answer_calls, categorise_calls = [], []
    client = SimpleNamespace(models=SimpleNamespace(generate_content=lambda **kw: (
        answer_calls.append(kw) or SimpleNamespace(text="m")
    )))
    monkeypatch.setattr(retry, "with_retry", lambda fn, **kwargs: fn())
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "key")

    class Models:
        def generate_content(self, **kwargs):
            categorise_calls.append(kwargs)
            return SimpleNamespace(text='{"brand":"Sony","model":"A1","document_type":"Guide","suggested_title":"Sony A1"}')

    for model, expected in [("gemini-2.5-flash", True), ("gemini-2.5-flash-lite", True), ("gemini-3.5-flash-lite", False)]:
        answer_calls.clear()
        categorise_calls.clear()
        monkeypatch.setattr(settings, "GEMINI_MODEL", model)
        monkeypatch.setattr(genai, "Client", lambda **kwargs: client)
        rag_service._generate_answer_gemini("Q", "Context")
        monkeypatch.setattr(genai, "Client", lambda **kwargs: SimpleNamespace(models=Models()))
        categorisation_service._categorise_gemini("setup")

        assert ("thinking_config" in answer_calls[0]["config"]) is expected, model
        assert ("thinking_config" in categorise_calls[0]["config"]) is expected, model
        assert answer_calls[0]["config"]["temperature"] == 0.0  # temperature 0 stays for every model
        assert answer_calls[0]["config"]["max_output_tokens"] == rag_service.ANSWER_MAX_TOKENS


def test_settings_ignores_legacy_groq_key_in_env_file(tmp_path, monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    env_file = tmp_path / ".env"
    env_file.write_text("GROQ_API_KEY=legacy-key\nGEMINI_API_KEY=gemini-key\n", encoding="utf-8")

    assert config.Settings.model_config.get("extra") == "ignore"
    loaded = config.Settings(_env_file=env_file)

    assert not hasattr(config, "GROQ_MODEL")
    assert not hasattr(loaded, "GROQ_API_KEY")
    assert loaded.GEMINI_API_KEY == "gemini-key"
    assert loaded.GEMINI_MODEL == "gemini-3.5-flash-lite"


def test_default_gemini_model_omits_thinking_config(monkeypatch):
    calls = []
    client = SimpleNamespace(models=SimpleNamespace(generate_content=lambda **kw: (
        calls.append(kw) or SimpleNamespace(text="Gemini answer")
    )))
    monkeypatch.setattr(genai, "Client", lambda **kwargs: client)
    monkeypatch.setattr(retry, "with_retry", lambda fn, **kwargs: fn())
    monkeypatch.setattr(settings, "GEMINI_MODEL", settings.__class__.model_fields["GEMINI_MODEL"].default)
    monkeypatch.setattr(settings, "ANSWER_MODEL", "")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "key")

    result = rag_service.generate_answer("Q", "Context")

    assert calls[0]["model"] == "gemini-3.5-flash-lite"
    assert "thinking_config" not in calls[0]["config"]
    assert (result.writer, result.model, result.text) == ("gemini", "gemini-3.5-flash-lite", "Gemini answer")


@pytest.mark.parametrize(
    ("answer_model", "gemini_key", "expected_writer", "expected_model"),
    [
        ("local", "gemini", "ollama", "local"),
        ("", "gemini", "gemini", "gemini-2.5-flash"),
        ("", "", None, None),
    ],
)
def test_setting_gemini_model_does_not_change_writer_precedence(
    monkeypatch, answer_model, gemini_key, expected_writer, expected_model
):
    monkeypatch.setattr(settings, "GEMINI_MODEL", "gemini-2.5-flash")
    monkeypatch.setattr(settings, "ANSWER_MODEL", answer_model)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", gemini_key)
    monkeypatch.setattr(rag_service, "_generate_answer_ollama", lambda *args: ("from ollama", 10))
    monkeypatch.setattr(rag_service, "_generate_answer_gemini", lambda *args: "from gemini")

    result = rag_service.generate_answer("Q", "Context")

    assert (result.writer, result.model) == (expected_writer, expected_model)
    if expected_writer is None:
        assert result.text.startswith(rag_service.NO_KEY_HEADER)


@pytest.fixture
async def library():
    async with async_session() as db:
        owner = User(email=f"{uuid.uuid4()}@example.invalid", hashed_password="unused")
        db.add(owner)
        await db.flush()

        async def add(title, raw, chunks=None, user=owner):
            doc = Document(user_id=user.id, title=title, raw_text=raw, s3_key_original="synthetic")
            db.add(doc)
            await db.flush()
            parts = chunk_text(raw) if chunks is None else [{"text": s, "section_title": None} for s in chunks]
            rows = [DocChunk(document_id=doc.id, chunk_index=i, chunk_text=c["text"], section_title=c["section_title"])
                    for i, c in enumerate(parts)]
            db.add_all(rows)
            await db.flush()
            return [dict(document_id=doc.id, document_title=title, chunk_id=c.id, chunk_text=c.chunk_text)
                    for c in rows]

        yield db, owner, add


async def test_whole_short_document_from_title(library):
    db, _, add = library
    raw = "Energy\n" + "x" * 2979 + "\nTotal due: 42"
    assert len(raw) == 3000
    hits = await add("Bill", raw, ["Energy", "Total due: 42"])
    assert await rag_service.build_context(db, hits[:1]) == f"[From: Bill]\n{raw}"


async def test_whole_document_drops_blank_lines_but_keeps_other_breaks(library):
    db, _, add = library
    raw = "\nElectricity bill\r\n\r\nTotal due: EUR 123.47\n \t\n  Note at the bottom\n\n"
    hits = await add("Bill", raw, ["Electricity bill"])
    assert await rag_service.build_context(db, hits) == (
        "[From: Bill]\nElectricity bill\nTotal due: EUR 123.47\n  Note at the bottom"
    )


async def test_long_document_merges_neighbours_in_order_and_marks_gaps(library):
    db, _, add = library
    overlap = "0123456789" * 5
    pieces = ["start " + overlap, overlap + " hit", "next", "after", "omit", "before", "end", "last"]
    hits = await add("Manual", "x" * 3001, pieces)
    context = await rag_service.build_context(db, [hits[6], hits[2], hits[1]])
    assert " ".join(context.split()) == f"[From: Manual] start {overlap} hit next after [...] before end last"


def test_merge_real_chunks_with_a_leading_space_in_the_overlap():
    raw = "Entry " * 70 + "The tenant paid a deposit of EUR 450 on 12 March. " + "Notes " * 12 + "end."
    pieces = [c["text"] for c in chunk_text(raw)]
    assert len(pieces) == 2 and pieces[0][-50] == " "
    assert pieces[1].startswith(pieces[0][-49:])
    assert rag_service._merge_chunks(dict(enumerate(pieces))) == raw


async def test_identical_charges_in_two_numbered_sections(library):
    db, _, add = library
    charge = "Charge: EUR 45.00"
    raw = f"1. Parts\n{charge}\n2. Labour\n{charge}\n3. Notes\n" + "Details. " * 350
    hits = await add("Bill", raw)
    context = await rag_service.build_context(db, hits[:1])
    assert context == f"[From: Bill]\n{charge} {charge}"


async def test_random_section_merges_preserve_the_source(library):
    db, _, add = library
    rng = random.Random(8427)
    charge = "The engineer called and the charge was EUR 45.00."
    for trial in range(500):
        # A 49-character match can look exactly like a trimmed overlap.
        line = ("Charge: EUR 45.00", charge, "A" + charge, "Call out. " + charge)[trial % 4]
        width = 401 if trial % 8 == 0 else rng.randint(360, 425)
        padding = "x" * width
        sections = [
            line, line + " " + "w" * (rng.randint(490, 500) - len(line) - 1),
            padding + " " + charge, charge + " " + padding[:-1],
            "Entry " * 70 + charge + " Notes " + "y" * rng.randint(510, 1350) + " " + charge,
            charge + " " + "z" * rng.randint(1050, 1700) + f" Charge: EUR {trial + 100}.00",
        ]
        titles = [f"{i if trial % 8 < 4 else 1}. Service" for i in range(1, len(sections) + 1)]
        raw = "\n".join(f"{title}\n{body}" for title, body in zip(titles, sections, strict=True))
        hits = await add("Invoice", raw)
        context = await rag_service.build_context(db, hits)
        expected = "[From: Invoice]\n" + " ".join(sections)
        assert context.count("EUR") == expected.count("EUR"), trial
        assert context == expected, trial


async def test_replaced_document_keeps_retrieved_passages(library):
    from sqlalchemy import delete

    db, _, add = library
    hits = await add("Report", "first\nsecond", ["first", "second"])
    await db.execute(delete(DocChunk).where(DocChunk.document_id == hits[0]["document_id"]))
    context = await rag_service.build_context(db, hits)
    assert "[From: Report]" in context and "first" in context and "second" in context


def test_forced_check_preserves_quota_error_detail(monkeypatch):
    error = RuntimeError("429 GenerateRequestsPerDayPerProjectPerModel")
    monkeypatch.setattr(rag_service, "_generate_answer_gemini", Mock(side_effect=["42", error]))
    result = rag_service.generate_answer("Q", "C", writer="gemini")
    assert result.text == "42" and result.invalid_reason
    assert result.error_detail == str(error)


async def test_context_limit_keeps_highest_ranked_documents(library):
    db, _, add = library
    hits = [(await add(str(i), str(i) * 2950, ["title"]))[0] for i in reversed(range(5))]
    context = await rag_service.build_context(db, hits)
    assert len(context) <= 12000
    assert context.split("\n\n---\n\n") == [f"[From: {i}]\n" + str(i) * 2950 for i in (4, 3, 2, 1)]


async def test_only_expand_the_owners_matching_document(library, monkeypatch):
    db, owner, add = library
    other = User(email=f"{uuid.uuid4()}@example.invalid", hashed_password="unused")
    db.add(other)
    await db.flush()
    await add("Bill", "Energy\nprivate", ["Energy"], other)
    await add("Bill", "Energy\nmy total", ["Energy"])
    monkeypatch.setattr(rag_service.embedding_service, "get_embedding", lambda q: [1.0] * 1536)
    writer = Mock(return_value=rag_service.AnswerResult("answer", "ollama", "local", 0, None, None, check="passed"))
    monkeypatch.setattr(rag_service, "generate_answer", writer)
    await rag_service.generate_rag_answer("Energy", owner.id, db)
    assert writer.call_args.args[1] == "[From: Bill]\nEnergy\nmy total"


@pytest.mark.parametrize("decision, expected", [("YES", "**42** euros."), ("NO", rag_service.NOT_FOUND_ANSWER)])
def test_check_decision(configured, ollama, decision, expected):
    replies = iter(["**42** euros.", decision])
    ollama.respond(lambda request: httpx.Response(200, json=_ollama_reply(next(replies))))
    result = rag_service.generate_answer("Total?", "42", writer="ollama")
    assert result.text == expected and result.invalid_reason is None
    assert result.check == ("passed" if decision == "YES" else "rejected")
    assert not result.writer_failed
    assert len(ollama.bodies) == 2


def test_skip_check_for_decline_or_no_model(configured, ollama, monkeypatch):
    ollama.respond(lambda request: httpx.Response(200, json=_ollama_reply(rag_service.NOT_FOUND_ANSWER)))
    decline = rag_service.generate_answer("Q", "C")
    assert decline.text == rag_service.NOT_FOUND_ANSWER and decline.check == "skipped"
    monkeypatch.setattr(settings, "ANSWER_MODEL", "")
    listing = rag_service.generate_answer("Q", "C")
    assert listing.writer is None and listing.check is None and not listing.writer_failed
    assert listing.text == rag_service.NO_KEY_HEADER + "\n\nC"
    assert len(ollama.bodies) == 1


@pytest.mark.parametrize("failure", [httpx.ReadTimeout("slow"), "maybe"])
def test_check_failure_keeps_answer_but_invalidates_forced_row(configured, monkeypatch, caplog, failure):
    reply = ("original", 42)
    check = (failure, 10) if isinstance(failure, str) else failure
    monkeypatch.setattr(rag_service, "_generate_answer_ollama", Mock(side_effect=[reply, check, reply, check]))
    with caplog.at_level(logging.WARNING):
        app = rag_service.generate_answer("Q", "C")
        forced = rag_service.generate_answer("Q", "C", writer="ollama")
    assert app.text == forced.text == "original"
    assert app.check == forced.check == "failed"
    assert forced.invalid_reason and "check" in forced.invalid_reason
    assert "check" in caplog.text


def test_both_checks_receive_history_and_use_five_tokens(configured, ollama, monkeypatch):
    calls = []
    client = SimpleNamespace(models=SimpleNamespace(generate_content=lambda **kw: (
        calls.append(kw) or SimpleNamespace(text="42" if len(calls) == 1 else "YES")
    )))
    monkeypatch.setattr(genai, "Client", lambda **kw: client)
    history = [rag_service.ChatTurn("assistant", "October bill")]
    for writer in ("ollama", "gemini"):
        rag_service.generate_answer("How much?", "Total 42", history, writer=writer)
    local, hosted = ollama.bodies[1], calls[1]
    assert local["options"]["num_predict"] == hosted["config"]["max_output_tokens"] == 5
    assert local["options"]["temperature"] == hosted["config"]["temperature"] == 0
    assert local["messages"][0]["content"] == hosted["config"]["system_instruction"] == rag_service.CHECK_SYSTEM_PROMPT
    assert local["messages"][1] == {"role": "assistant", "content": "October bill"}
    assert hosted["contents"][0] == {"role": "model", "parts": [{"text": "October bill"}]}
    for request, answer in ((local, "Local answer"), (hosted, "42")):
        assert all(value in json.dumps(request) for value in ("How much?", "Total 42", answer))


async def test_daily_quota_during_check_stops_development_pass(monkeypatch, tmp_path):
    monkeypatch.setenv("ALLOW_EVAL_SEED", "true")
    monkeypatch.setattr(settings, "ASSISTANT_MODEL", "")
    monkeypatch.setattr(eval_answers, "user_id", AsyncMock(return_value=uuid.uuid4()))
    monkeypatch.setattr(eval_answers.retrieval, "_document_codes", AsyncMock(return_value={uuid.uuid4(): "D01"}))
    monkeypatch.setattr(rag_service, "_generate_answer_gemini", Mock(side_effect=["42", RuntimeError("PerDay")]))

    async def turn(*args, **kwargs):
        answer = rag_service.generate_answer("Q", "C")
        action = SimpleNamespace(kind="answer", document_id=None)
        return SimpleNamespace(content=answer.text, sources=[], action=action)

    monkeypatch.setattr(eval_answers.turn, "run_turn", turn)
    path = tmp_path / "development.jsonl"
    with pytest.raises(RuntimeError, match="Daily quota"):
        await eval_answers.ask([dict(id="P01", question="Q", facts=[])], "gemini", path,
                               version="v3", app_commit="a" * 40)
    assert not path.read_bytes()
