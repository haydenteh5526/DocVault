"""Shared RAG (Retrieval-Augmented Generation) logic for AI question answering.

Used by both the /api/v1/ai/ask endpoint and the conversations endpoint.
"""
import time
import uuid
from dataclasses import dataclass
from typing import Literal

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.logging_config import get_logger
from app.services import chunking_service
from app.services import embedding_service as embedding_service  # re-exported: tests patch it here
from app.services.retrieval import Passage, retrieve
from app.services.retrieval import ocr_lines_of as ocr_lines_of  # re-exported for existing imports

logger = get_logger("rag")

ANSWER_SYSTEM_PROMPT = (
    "You answer questions about the user's own household documents, using only the context provided. "
    "Start with the direct answer, in one or two short sentences, with only the key fact (an amount, date, code or step) "
    "in **bold**, never the document name. "
    "Name the document in plain words, such as its supplier and month, not its full title. "
    "Most answers need nothing more. "
    "Use a numbered list only when the user asks how to do something, and bullet points only for extra details the user asked about. "
    "Never add filler such as \"see the manual for more details\". "
    "Do not open with phrases like \"Based on your documents\", and do not repeat the question. "
    "If the context does not contain the answer, reply with exactly: I couldn't find this in your documents. "
    "Write in plain, friendly language, in at most about 80 words."
)
# A document assistant should give the same answer to the same question (D6).
ANSWER_TEMPERATURE = 0.0
ANSWER_MAX_TOKENS = 500
OLLAMA_NUM_CTX = 8192

NOT_FOUND_ANSWER = "I couldn't find this in your documents."
LOCAL_MODEL_FAILED_HEADER = "The local model couldn't write an answer. These passages match your question:"
NO_KEY_HEADER = (
    "No answer could be written because no language model is set up. "
    "These passages match your question:"
)


class Source:
    def __init__(
        self,
        document_id: str,
        document_title: str,
        chunk_text: str,
        similarity: float,
        line_start: int | None = None,
        line_end: int | None = None,
    ):
        self.document_id = document_id
        self.document_title = document_title
        self.chunk_text = chunk_text
        self.similarity = similarity
        self.line_start = line_start
        self.line_end = line_end

    def to_dict(self) -> dict:
        return {
            "document_id": self.document_id,
            "document_title": self.document_title,
            "chunk_text": self.chunk_text,
            "similarity": self.similarity,
            "line_start": self.line_start,
            "line_end": self.line_end,
        }


AnswerCheck = Literal["passed", "rejected", "failed", "skipped"]


@dataclass
class RAGResult:
    answer: str
    sources: list[Source]
    outcome: Literal["passages", "not_found", "no_documents"] | None = None
    via: Literal["floor", "keyword_fallback", "scoped", "none"] | None = None
    writer_model: str | None = None
    writer_failed: bool = False
    check: AnswerCheck | None = None


def _passage_label(title: str, line_start: int | None, line_end: int | None) -> str:
    if line_start is None or line_end is None:
        return f"{title}:"
    if line_start == line_end:
        return f"{title}, line {line_start}:"
    return f"{title}, lines {line_start}\u2013{line_end}:"


class ChatTurn:
    def __init__(self, role: str, content: str):
        self.role = role
        self.content = content


def _passage_dict(passage: Passage) -> dict:
    return {
        "chunk_id": passage.chunk_id,
        "document_id": passage.document_id,
        "document_title": passage.document_title,
        "chunk_text": passage.chunk_text,
        "similarity": passage.similarity,
        "line_start": passage.line_start,
        "line_end": passage.line_end,
    }


WHOLE_DOCUMENT_CHARS = 3000
CONTEXT_CHARS = 12000


def _section_starts(raw_text: str) -> set[int]:
    # Titles can repeat. Replay the chunker's numbering up to each heading
    # rather than guessing from the length or text of two adjacent chunks.
    starts = set()
    index = 0
    for _, body in chunking_service._split_into_sections(raw_text)[:-1]:
        index += len(chunking_service.chunk_text(body))
        starts.add(index)
    return starts


def _merge_chunks(chunks: dict[int, str], raw_text: str = "") -> str:
    starts = _section_starts(raw_text)
    result = ""
    previous = None
    for index, piece in sorted(chunks.items()):
        if previous is None:
            result = piece
        elif index != previous + 1:
            result += "\n[...]\n" + piece
        elif index in starts:
            result += " " + piece
        else:
            # The chunker carries the last 50 characters, including mid-word splits.
            tail = chunks[previous][-50:]
            # Sentence packing strips leading spaces, but a hard split keeps them.
            if not piece.startswith(tail):
                tail = tail.lstrip()
            if piece.startswith(tail):
                result += piece[len(tail):]
            else:
                result += " " + piece
        previous = index
    return result


async def build_context(db: AsyncSession, top: list[dict]) -> str:
    """Expand only hits from the owner-scoped retrieval, preserving document rank."""
    if not top:
        return ""
    titles = {hit["document_id"]: hit["document_title"] for hit in top}
    result = await db.execute(
        text("""
            SELECT d.id AS document_id,
                   CASE WHEN length(d.raw_text) <= :limit THEN d.raw_text END AS raw_text,
                   CASE WHEN c.chunk_index IS NOT NULL AND row_number() OVER (PARTITION BY d.id) = 1
                        THEN d.raw_text END AS section_source,
                   c.chunk_index, c.chunk_text, w.id AS warranty_id, w.purchase_date, w.expiry_date
            FROM doc_chunks hit
            JOIN documents d ON d.id = hit.document_id
            LEFT JOIN warranties w ON w.document_id = d.id
            LEFT JOIN doc_chunks c ON c.document_id = hit.document_id
                AND (d.raw_text IS NULL OR length(d.raw_text) > :limit)
                AND c.chunk_index BETWEEN hit.chunk_index - 1 AND hit.chunk_index + 1
            WHERE hit.id = ANY(cast(:hits as uuid[])) AND d.id = ANY(cast(:docs as uuid[]))
        """),
        {"hits": [e["chunk_id"] for e in top], "docs": list(titles), "limit": WHOLE_DOCUMENT_CHARS},
    )
    documents = {}
    chunks = {}
    section_sources = {}
    for row in result.fetchall():
        documents[row.document_id] = row
        if row.raw_text is None:
            chunks.setdefault(row.document_id, {})[row.chunk_index] = row.chunk_text
            if row.section_source:
                section_sources[row.document_id] = row.section_source

    context = accepted = ""
    dates = []
    for doc_id, title in titles.items():
        doc = documents.get(doc_id)
        if doc is None:
            # A re-read can replace all the stored chunks after retrieval.
            body = "\n[...]\n".join(hit["chunk_text"] for hit in top if hit["document_id"] == doc_id)
        elif doc.raw_text is not None:
            body = "\n".join(line for line in doc.raw_text.splitlines() if line.strip())
        else:
            body = _merge_chunks(chunks[doc_id], section_sources.get(doc_id, ""))
        block = f"[From: {title}]\n{body}"
        candidate = context + "\n\n---\n\n" + block if context else block
        if doc is not None and doc.warranty_id:
            dates.append(f"\u2022 {title}: purchased {doc.purchase_date or 'unknown'}, expires {doc.expiry_date or 'unknown'}")
        warranty = "\n\n---\n\n[Warranty Information]\n" + "\n".join(dates) if dates else ""
        if context and len(candidate + warranty) > CONTEXT_CHARS:
            break
        context = candidate
        accepted = context + warranty
    return accepted


async def generate_rag_answer(
    question: str,
    user_id: uuid.UUID,
    db: AsyncSession,
    document_id: str | None = None,
    history: list[ChatTurn] | None = None,
) -> RAGResult:
    """Execute the full RAG pipeline: embed query, retrieve chunks, generate answer.

    Args:
        question: The user's question.
        user_id: The authenticated user's ID for data isolation.
        db: The async database session.
        document_id: Optional document ID to scope the search.
        history: Optional conversation history for follow-up context.

    Returns:
        RAGResult with the generated answer and source references.
    """
    # 1. Retrieve passages: hybrid search over this user's documents, with the relevance floor.
    retrieval = await retrieve(db, user_id, question, mode="hybrid", document_id=document_id)
    if retrieval.outcome != "passages":
        answer = "I don't have any documents to answer from." if retrieval.outcome == "no_documents" else NOT_FOUND_ANSWER
        return RAGResult(answer=answer, sources=[], outcome=retrieval.outcome, via=retrieval.via)
    top = [_passage_dict(p) for p in retrieval.passages]

    # 2. Build context from retrieved chunks
    context = await build_context(db, top)

    # 3. Generate answer via LLM (with conversation history)
    written = generate_answer(question, context, history, passages=top)

    # 4. Build sources from the fused top chunks
    sources = [
        Source(
            document_id=str(e["document_id"]),
            document_title=e["document_title"],
            chunk_text=e["chunk_text"][:200],
            similarity=round(e["similarity"], 4),
            line_start=e["line_start"],
            line_end=e["line_end"],
        )
        for e in top
    ]

    return RAGResult(
        answer=written.text, sources=sources, outcome=retrieval.outcome, via=retrieval.via,
        writer_model=written.model, writer_failed=written.writer_failed, check=written.check,
    )


def _no_key_answer(context: str, passages: list[dict] | None, header: str = NO_KEY_HEADER) -> str:
    if not passages:
        return f"{header}\n\n{context[:500]}"
    parts = [header]
    for passage in passages:
        label = _passage_label(passage["document_title"], passage.get("line_start"), passage.get("line_end"))
        parts.append(f"{label}\n{passage['chunk_text'][:200]}")
    answer = "\n\n".join(parts)
    warranty_at = context.find("[Warranty Information]")
    if warranty_at != -1:
        answer += "\n\n---\n\n" + context[warranty_at:]
    return answer


@dataclass(frozen=True)
class AnswerResult:
    text: str
    writer: str | None
    model: str | None
    latency_ms: int
    prompt_tokens: int | None
    invalid_reason: str | None
    # The error's own message for a failed forced writer (never written to the benchmark results).
    error_detail: str | None = None
    check: AnswerCheck | None = None
    writer_failed: bool = False


def _default_writer() -> Literal["ollama", "gemini"] | None:
    """D7: a local model if one is configured on purpose, then Gemini."""
    from app.config import settings

    if settings.ANSWER_MODEL:
        return "ollama"
    if settings.GEMINI_API_KEY:
        return "gemini"
    return None


def _model_name(writer: str) -> str:
    from app.config import settings

    return {"ollama": settings.ANSWER_MODEL, "gemini": settings.GEMINI_MODEL}[writer]


CHECK_SYSTEM_PROMPT = "You check answers against documents. Reply with one word, YES or NO."


def _answer_is_supported(question: str, context: str, answer: str, history: list[ChatTurn] | None, writer: str) -> bool:
    prompt = (
        f"{question}\n\nAnswer: {answer}\n\n"
        "Do the documents state what the question asks for, about the same thing and the same period? "
        "Say NO if the answer is about something similar, a different period, or only says where to look. "
        "A total or difference worked out from figures in the documents counts as YES."
    )
    if writer == "ollama":
        decision, tokens = _generate_answer_ollama(prompt, context, history, check=True)
        if tokens is not None and tokens >= OLLAMA_NUM_CTX:
            raise ValueError("Check context truncated")
    else:
        decision = _generate_answer_gemini(prompt, context, history, check=True)
    decision = decision.strip()
    if decision not in ("YES", "NO"):
        raise ValueError("Unclear answer check")
    return decision == "YES"


def generate_answer(
    question: str,
    context: str,
    history: list[ChatTurn] | None = None,
    passages: list[dict] | None = None,
    writer: Literal["ollama", "gemini"] | None = None,
) -> AnswerResult:
    """Write an answer from the retrieved context.

    With `writer=None` the product's choice applies (see _default_writer). A forced
    writer is for the benchmark: its failures come back as `invalid_reason`
    instead of falling back or raising.
    """
    from app.services.observability import trace_generation

    forced = writer is not None
    chosen = writer or _default_writer()
    if chosen is None:
        return AnswerResult(_no_key_answer(context, passages), None, None, 0, None, None)

    model = _model_name(chosen)
    started = time.perf_counter()
    prompt_tokens: int | None = None
    invalid_reason: str | None = None
    error_detail = None
    check: AnswerCheck = "skipped"
    try:
        with trace_generation(
            name="rag_answer",
            model=model,
            input_text=question,
            metadata={"context_chars": len(context)},
        ) as record_output:
            if chosen == "ollama":
                answer, prompt_tokens = _generate_answer_ollama(question, context, history)
                if prompt_tokens is not None and prompt_tokens >= OLLAMA_NUM_CTX:
                    invalid_reason = "context truncated"
            else:
                answer = _generate_answer_gemini(question, context, history)
            if answer.strip() != NOT_FOUND_ANSWER:
                try:
                    if _answer_is_supported(question, context, answer, history, chosen):
                        check = "passed"
                    else:
                        check = "rejected"
                        answer = NOT_FOUND_ANSWER
                except Exception as error:  # noqa: BLE001 - a failed check leaves the original answer intact
                    check = "failed"
                    logger.warning("answer_check_failed writer=%s error=%s", chosen, type(error).__name__)
                    if forced:
                        error_detail = str(error)
                        invalid_reason = invalid_reason or f"answer check failed: {type(error).__name__}"
            record_output(answer)
    except Exception as error:  # noqa: BLE001 - only the local writer or a forced writer may fail quietly
        if chosen != "ollama" and not forced:
            raise
        latency_ms = round((time.perf_counter() - started) * 1000)
        if forced:
            reason = str(error) if isinstance(error, RuntimeError) else type(error).__name__
            return AnswerResult("", chosen, model, latency_ms, None, f"error: {reason}", str(error)[:500], writer_failed=True)
        logger.warning("answer_writer_failed writer=ollama error=%s", type(error).__name__)
        return AnswerResult(
            _no_key_answer(context, passages, LOCAL_MODEL_FAILED_HEADER), None, None, latency_ms, None, None,
            writer_failed=True,
        )

    latency_ms = round((time.perf_counter() - started) * 1000)
    return AnswerResult(answer, chosen, model, latency_ms, prompt_tokens, invalid_reason, error_detail, check=check)


def _generate_answer(
    question: str,
    context: str,
    history: list[ChatTurn] | None = None,
    passages: list[dict] | None = None,
) -> str:
    return generate_answer(question, context, history, passages=passages).text


def _generate_answer_ollama(
    question: str, context: str, history: list[ChatTurn] | None = None, *, check: bool = False
) -> tuple[str, int | None]:
    """Answer with the local model. Returns the text and Ollama's prompt token count."""
    from app.config import settings

    if not settings.OLLAMA_URL:
        raise RuntimeError("OLLAMA_URL is not set")
    messages: list[dict] = [{"role": "system", "content": CHECK_SYSTEM_PROMPT if check else ANSWER_SYSTEM_PROMPT}]
    if history:
        for turn in history[-6:]:
            if turn.role in ("user", "assistant"):
                messages.append({"role": turn.role, "content": turn.content})
    messages.append({
        "role": "user",
        "content": f"Context from my documents:\n\n{context}\n\n---\n\nQuestion: {question}",
    })
    request = {
        "model": settings.ANSWER_MODEL,
        "messages": messages,
        "stream": False,
        "think": False,
        "options": {
            "temperature": ANSWER_TEMPERATURE,
            "seed": 0,
            "num_ctx": OLLAMA_NUM_CTX,
            "num_predict": 5 if check else ANSWER_MAX_TOKENS,
        },
        "keep_alive": "30m",
    }
    url = f"{settings.OLLAMA_URL.rstrip('/')}/api/chat"
    with httpx.Client(timeout=60) as client:
        response = client.post(url, json=request)
        if response.status_code == 400 and "think" in response.text:
            # An older Ollama or a model without a thinking mode rejects the field.
            request.pop("think")
            response = client.post(url, json=request)
        response.raise_for_status()
        body = response.json()
    return body["message"]["content"], body.get("prompt_eval_count")


def gemini_thinking_config(model: str) -> dict:
    """Config that turns thinking off, for the models that allow a thinking budget.

    gemini-2.5 models think by default, and thinking tokens count against the output cap. gemini-3.x models
    reject `thinking_budget` (400 INVALID_ARGUMENT) and gemini-3.5-flash-lite does not think by default, so they get none.
    """
    return {"thinking_config": {"thinking_budget": 0}} if model.startswith("gemini-2.5") else {}


def _generate_answer_gemini(
    question: str, context: str, history: list[ChatTurn] | None = None, *, check: bool = False
) -> str:
    from google import genai

    from app.config import settings
    from app.services.retry import with_retry

    client = genai.Client(api_key=settings.GEMINI_API_KEY)

    contents: list[dict] = []
    if history:
        for turn in history[-6:]:
            if turn.role == "user":
                contents.append({"role": "user", "parts": [{"text": turn.content}]})
            elif turn.role == "assistant":
                contents.append({"role": "model", "parts": [{"text": turn.content}]})

    contents.append({
        "role": "user",
        "parts": [{"text": f"Context from my documents:\n\n{context}\n\n---\n\nQuestion: {question}"}],
    })

    response = with_retry(lambda: client.models.generate_content(
        model=settings.GEMINI_MODEL,
        contents=contents,
        config={
            "system_instruction": CHECK_SYSTEM_PROMPT if check else ANSWER_SYSTEM_PROMPT,
            "temperature": ANSWER_TEMPERATURE,
            "max_output_tokens": 5 if check else ANSWER_MAX_TOKENS,
            **gemini_thinking_config(settings.GEMINI_MODEL),
        },
    ), label="gemini.chat")

    if not (response.text or "").strip():
        raise RuntimeError("Gemini returned no text")
    return response.text
