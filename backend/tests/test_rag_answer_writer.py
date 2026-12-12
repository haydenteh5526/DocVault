"""The answer writers: one prompt, temperature 0, and a local model chosen by ANSWER_MODEL (issue 33, Task 2)."""
import json
import logging
from types import SimpleNamespace

import httpx
import openai
import pytest
from google import genai

from app import config
from app.config import settings
from app.services import rag_service, retry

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
    monkeypatch.setattr(settings, "GROQ_API_KEY", "")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "")


@pytest.fixture
def ollama(monkeypatch):
    """Route the writer's httpx client to a handler and record each request body."""
    real_client = httpx.Client
    bodies: list[dict] = []
    state = {"handler": lambda request: httpx.Response(200, json=_ollama_reply())}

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
    groq_calls, gemini_calls = [], []
    groq_client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=lambda **kw: (
        groq_calls.append(kw) or SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content="g"))])
    ))))
    gemini_client = SimpleNamespace(models=SimpleNamespace(generate_content=lambda **kw: (
        gemini_calls.append(kw) or SimpleNamespace(text="m")
    )))
    monkeypatch.setattr(openai, "OpenAI", lambda **kwargs: groq_client)
    monkeypatch.setattr(genai, "Client", lambda **kwargs: gemini_client)
    monkeypatch.setattr(retry, "with_retry", lambda fn, **kwargs: fn())

    rag_service._generate_answer_ollama("Q", "Context")
    rag_service._generate_answer_groq("Q", "Context")
    rag_service._generate_answer_gemini("Q", "Context")

    assert ollama.bodies[0]["messages"][0] == {"role": "system", "content": rag_service.ANSWER_SYSTEM_PROMPT}
    assert groq_calls[0]["messages"][0] == {"role": "system", "content": rag_service.ANSWER_SYSTEM_PROMPT}
    assert gemini_calls[0]["config"]["system_instruction"] == rag_service.ANSWER_SYSTEM_PROMPT


def test_answer_temperature_is_zero_for_every_writer(configured, ollama, monkeypatch):
    groq_calls, gemini_calls = [], []
    groq_client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=lambda **kw: (
        groq_calls.append(kw) or SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content="g"))])
    ))))
    gemini_client = SimpleNamespace(models=SimpleNamespace(generate_content=lambda **kw: (
        gemini_calls.append(kw) or SimpleNamespace(text="m")
    )))
    monkeypatch.setattr(openai, "OpenAI", lambda **kwargs: groq_client)
    monkeypatch.setattr(genai, "Client", lambda **kwargs: gemini_client)
    monkeypatch.setattr(retry, "with_retry", lambda fn, **kwargs: fn())

    rag_service._generate_answer_ollama("Q", "Context")
    rag_service._generate_answer_groq("Q", "Context")
    rag_service._generate_answer_gemini("Q", "Context")

    assert rag_service.ANSWER_TEMPERATURE == 0.0
    assert ollama.bodies[0]["options"]["temperature"] == 0
    assert groq_calls[0]["temperature"] == 0.0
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
    ("answer_model", "groq_key", "gemini_key", "expected"),
    [
        ("local", "groq", "gemini", "ollama"),
        ("", "groq", "gemini", "groq"),
        ("", "", "gemini", "gemini"),
        ("", "", "", None),
    ],
)
def test_writer_precedence(monkeypatch, answer_model, groq_key, gemini_key, expected):
    monkeypatch.setattr(settings, "ANSWER_MODEL", answer_model)
    monkeypatch.setattr(settings, "GROQ_API_KEY", groq_key)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", gemini_key)
    monkeypatch.setattr(rag_service, "_generate_answer_ollama", lambda *args: ("from ollama", 10))
    monkeypatch.setattr(rag_service, "_generate_answer_groq", lambda *args: "from groq")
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
    assert result.invalid_reason == "error: ReadTimeout"


def test_ollama_without_a_url_fails_cleanly(monkeypatch):
    monkeypatch.setattr(settings, "ANSWER_MODEL", "test-model")
    monkeypatch.setattr(settings, "OLLAMA_URL", "")

    result = rag_service.generate_answer("Q", "Context", writer="ollama")

    assert result.text == ""
    assert result.invalid_reason == "error: OLLAMA_URL is not set"


def test_a_forced_hosted_writer_is_traced_and_timed(monkeypatch):
    monkeypatch.setattr(rag_service, "_generate_answer_groq", lambda *args: "forced groq")

    result = rag_service.generate_answer("Q", "Context", writer="groq")

    assert (result.text, result.writer, result.model) == ("forced groq", "groq", "openai/gpt-oss-120b")
    assert result.invalid_reason is None and result.prompt_tokens is None


async def test_build_context_labels_passages_and_appends_warranty_rows():
    class Rows:
        def fetchall(self):
            return [SimpleNamespace(document_title="Kettle card", purchase_date="2025-06-20", expiry_date=None)]

    class Database:
        async def execute(self, statement, params):
            return Rows()

    passages = [{"document_id": "doc-1", "document_title": "Kettle card", "chunk_text": "Two year promise"}]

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
    monkeypatch.setattr(settings, "GROQ_API_KEY", "")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "key")

    assert settings.__class__.model_fields["GEMINI_MODEL"].default == "gemini-3.5-flash-lite"
    rag_service._generate_answer_gemini("Q", "Context")
    result = rag_service.generate_answer("Q", "Context")

    assert [call["model"] for call in calls] == ["test-gemini-model", "test-gemini-model"]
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


def test_groq_model_constant_is_shared_and_reasoning_is_excluded(monkeypatch):
    from app.services import categorisation_service

    calls = []
    message = SimpleNamespace(content="The bill is **EUR 45.00**.", reasoning="Internal chain of thought")
    groq_client = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=lambda **kw: (
        calls.append(kw) or SimpleNamespace(choices=[SimpleNamespace(message=message)])
    ))))
    monkeypatch.setattr(openai, "OpenAI", lambda **kwargs: groq_client)
    monkeypatch.setattr(retry, "with_retry", lambda fn, **kwargs: fn())
    monkeypatch.setattr(settings, "ANSWER_MODEL", "")
    monkeypatch.setattr(settings, "GROQ_API_KEY", "key")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "")

    assert getattr(config, "GROQ_MODEL", None) == "openai/gpt-oss-120b"
    assert rag_service.GROQ_MODEL == "openai/gpt-oss-120b"
    assert getattr(categorisation_service, "GROQ_MODEL", None) == "openai/gpt-oss-120b"

    result = rag_service.generate_answer("How much?", "Context")

    assert calls[0]["model"] == "openai/gpt-oss-120b"
    assert (result.writer, result.model, result.text) == ("groq", "openai/gpt-oss-120b", "The bill is **EUR 45.00**.")
    assert "Internal chain of thought" not in result.text


def test_default_gemini_model_omits_thinking_config(monkeypatch):
    calls = []
    client = SimpleNamespace(models=SimpleNamespace(generate_content=lambda **kw: (
        calls.append(kw) or SimpleNamespace(text="Gemini answer")
    )))
    monkeypatch.setattr(genai, "Client", lambda **kwargs: client)
    monkeypatch.setattr(retry, "with_retry", lambda fn, **kwargs: fn())
    monkeypatch.setattr(settings, "GEMINI_MODEL", settings.__class__.model_fields["GEMINI_MODEL"].default)
    monkeypatch.setattr(settings, "ANSWER_MODEL", "")
    monkeypatch.setattr(settings, "GROQ_API_KEY", "")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "key")

    result = rag_service.generate_answer("Q", "Context")

    assert calls[0]["model"] == "gemini-3.5-flash-lite"
    assert "thinking_config" not in calls[0]["config"]
    assert (result.writer, result.model, result.text) == ("gemini", "gemini-3.5-flash-lite", "Gemini answer")


@pytest.mark.parametrize(
    ("answer_model", "groq_key", "gemini_key", "expected_writer", "expected_model"),
    [
        ("local", "groq", "gemini", "ollama", "local"),
        ("", "groq", "gemini", "groq", "openai/gpt-oss-120b"),
        ("", "", "gemini", "gemini", "gemini-2.5-flash"),
        ("", "", "", None, None),
    ],
)
def test_setting_gemini_model_does_not_change_writer_precedence(
    monkeypatch, answer_model, groq_key, gemini_key, expected_writer, expected_model
):
    monkeypatch.setattr(settings, "GEMINI_MODEL", "gemini-2.5-flash")
    monkeypatch.setattr(settings, "ANSWER_MODEL", answer_model)
    monkeypatch.setattr(settings, "GROQ_API_KEY", groq_key)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", gemini_key)
    monkeypatch.setattr(rag_service, "_generate_answer_ollama", lambda *args: ("from ollama", 10))
    monkeypatch.setattr(rag_service, "_generate_answer_groq", lambda *args: "from groq")
    monkeypatch.setattr(rag_service, "_generate_answer_gemini", lambda *args: "from gemini")

    result = rag_service.generate_answer("Q", "Context")

    assert (result.writer, result.model) == (expected_writer, expected_model)
    if expected_writer is None:
        assert result.text.startswith(rag_service.NO_KEY_HEADER)
