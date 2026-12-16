"""Issue 84. Run from backend/ in dvbench. See evaluation/answers/README.md."""
import argparse
import asyncio
import json
import re
import sys
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from sqlalchemy import delete

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import settings  # noqa: E402
from app.dependencies import async_session  # noqa: E402
from app.models.base import DocChunk, Document  # noqa: E402
from app.services import chunking_service, embedding_service, rag_service  # noqa: E402
from app.services.assistant import tools, turn  # noqa: E402
from scripts import eval_retrieval as retrieval  # noqa: E402

ROOT = retrieval.RETRIEVAL_DIR.parent / "answers"
DEV = ROOT / "dev-library.json"
FRESH = ROOT / "fresh" / "library.json"
EMAIL = "answers-eval@example.invalid"


def load_library(sources: list[Path]) -> dict[str, dict]:
    library = {}
    for path in sources:
        corpus = retrieval.RETRIEVAL_DIR if path == DEV else path.parent
        docs = retrieval.load_corpus(corpus / "corpus")
        entries = json.loads(path.read_text(encoding="utf-8"))["documents"]
        if not docs or {e["id"] for e in entries} != docs.keys():
            raise ValueError(f"Library and corpus differ: {path}")
        for entry in entries:
            code = entry["id"]
            if code in library:
                raise ValueError(f"Duplicate document: {code}")
            library[code] = dict(docs[code], document_type=entry["document_type"])
    return library


def load_questions(fresh: bool) -> list[dict]:
    if fresh:
        return retrieval.load_questions(FRESH.with_name("questions.json"))
    facts = json.loads((ROOT / "dev-facts.json").read_text(encoding="utf-8"))
    questions = retrieval.load_questions()
    if facts.keys() != {q["id"] for q in questions if q["relevant"]}:
        raise ValueError("Expected facts for exactly the answerable December questions")
    return [dict(q, **facts.get(q["id"], {"facts": []})) for q in questions]


async def user_id(db, create=False):
    retrieval.require_seed_flag()
    return await retrieval._user_id(db, "answers", create, lambda _: EMAIL)


async def ingest(library: dict[str, dict]) -> int:
    retrieval.require_seed_flag()
    if not library:
        raise ValueError("Empty library")
    async with async_session() as db:
        owner = await user_id(db, create=True)
        await db.execute(delete(Document).where(Document.user_id == owner))
        for index, (code, doc) in enumerate(sorted(library.items())):
            record = Document(
                user_id=owner, title=doc["title"], raw_text=doc["text"], document_type=doc["document_type"],
                processing_status="complete", s3_key_original=f"eval/answers/{code}",
                created_at=datetime(2026, 12, 1) + timedelta(seconds=index),
            )
            db.add(record)
            await db.flush()
            chunks = chunking_service.chunk_text(doc["text"])
            vectors = embedding_service.get_embeddings([c["text"] for c in chunks])
            if not chunks or any(not any(v) for v in vectors):
                raise ValueError(f"Missing text or embedding for {code}")
            for n, (chunk, vector) in enumerate(zip(chunks, vectors, strict=True)):
                db.add(DocChunk(document_id=record.id, chunk_index=n, chunk_text=chunk["text"],
                                section_title=chunk["section_title"], embedding=vector))
        await db.commit()
    return len(library)


def score_facts(answer: str, kind: str, question: dict) -> str:
    if answer == rag_service.NOT_FOUND_ANSWER:
        return "declined"
    if (kind == "question" and answer.startswith("Which bill do you mean?")) or answer == tools.NO_BILLS:
        return "not_answered"

    def matches(value):
        # Bound whole words and prevent a shorter number matching part of a decimal.
        start = r"(?<!\d[.,])" if value[0].isdigit() else ""
        end = r"(?![.,]\d)" if value[-1].isdigit() else ""
        return re.search(start + r"(?<!\w)" + re.escape(value) + r"(?!\w)" + end, answer, re.I)

    facts = question["facts"]
    return "pass" if facts and all(any(matches(s) for s in group) for group in facts) else "fail"


async def ask(questions: list[dict], writer: str, output: Path, pace_seconds: float = 0.0) -> list[dict]:
    retrieval.require_seed_flag()
    if any(q["id"].startswith("N") for q in questions) and "--measured-run" not in sys.argv[1:]:
        raise RuntimeError("Fresh questions require --measured-run")
    if settings.ASSISTANT_MODEL:
        raise RuntimeError("Leave ASSISTANT_MODEL blank for keyword routing")
    output.parent.mkdir(parents=True, exist_ok=True)
    rows = []
    generate = rag_service.generate_answer

    def capture(*args, **kwargs):
        result = generate(*args, **kwargs, writer=writer)
        row.update(model=result.model, latency_ms=result.latency_ms, prompt_tokens=result.prompt_tokens,
                   invalid_reason=result.invalid_reason)
        return result

    with output.open("x", encoding="utf-8") as handle:
        async with async_session() as db:
            owner = await user_id(db)
            codes = await retrieval._document_codes(db, owner)
            if not codes:
                raise RuntimeError("Run ingest first")
            for q in questions:
                if rows and pace_seconds:
                    await asyncio.sleep(pace_seconds)
                row = dict(question_id=q["id"], writer=writer, model=None, latency_ms=0, prompt_tokens=None,
                           invalid_reason=None)
                try:
                    with patch.object(rag_service, "generate_answer", capture):
                        reply = await turn.run_turn(db, owner, q["question"], scope_id=None, earlier=[])
                finally:
                    await db.rollback()
                kind = reply.action.kind
                sources = [
                    dict(document_id=codes[uuid.UUID(s["document_id"])], title=s["document_title"],
                         line_start=s["line_start"], line_end=s["line_end"], similarity=s["similarity"])
                    for s in reply.sources
                ]
                if reply.action.document_id and not sources and kind == "bill_facts":
                    sources.append(dict(document_id=codes[reply.action.document_id], title=reply.action.document_title))
                row.update(answer=reply.content, kind=kind, searched=kind == "answer", sources=sources,
                           score="fail" if row["invalid_reason"] else score_facts(reply.content, kind, q))
                handle.write(json.dumps(row) + "\n")
                handle.flush()
                rows.append(row)
    return rows


def write_sheet(runs: dict[str, Path], questions: list[dict], output: Path, seed: int) -> None:
    """Each run label identifies a version and writer. Only the key contains labels."""
    answers = []
    for label, path in runs.items():
        rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
        if len(rows) != len(questions) or {r["question_id"] for r in rows} != {q["id"] for q in questions}:
            raise ValueError(f"Incomplete or duplicate rows in {label}")
        answers.extend(dict(row, writer=label) for row in rows)
    sheet, key, _ = retrieval.build_rating_files(answers, questions, seed)
    for row in key:
        row["run"] = row.pop("writer")
    retrieval._write_csv(output / "rating_sheet.csv", list(sheet[0]), sheet)
    retrieval._write_csv(output / "rating_key.csv", list(key[0]), key)


def compare(before: list[dict], after: list[dict]) -> dict:
    """Compare final ratings for the same answerable questions for one writer."""
    def marks(rows):
        return {r["question_id"]: int(r["rating"] == "correct" and not r.get("invalid_reason")) for r in rows}

    old, new = marks(before), marks(after)
    if old.keys() != new.keys() or len(old) != len(before) or len(new) != len(after):
        raise ValueError("Need one rating per question in both versions")
    return retrieval.paired(new, old)


def main():
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("command", choices=["ingest", "ask", "sheet"])
    parser.add_argument("--fresh", action="store_true")
    parser.add_argument("--measured-run", action="store_true")
    parser.add_argument("--writer", choices=["ollama", "gemini"], default="ollama")
    parser.add_argument("--pace-seconds", type=float, default=0.0)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--run", action="append", help="VERSION-WRITER=PATH for sheet")
    args = parser.parse_args()
    if args.command == "ingest":
        print(asyncio.run(ingest(load_library([DEV, FRESH] if args.fresh else [DEV]))))
        return
    if not args.output:
        parser.error("--output is required")
    if args.command == "sheet":
        if not args.run:
            parser.error("supply --run for each version and writer")
        runs = {label: Path(path) for label, path in (value.split("=", 1) for value in args.run)}
        write_sheet(runs, load_questions(args.fresh), args.output, retrieval.SEED)
        return
    if args.fresh and not args.measured_run:
        parser.error("fresh questions require --measured-run")
    if args.writer == "ollama" and settings.ANSWER_MODEL != "qwen3:8b":
        parser.error("set ANSWER_MODEL=qwen3:8b")
    if args.writer == "gemini" and (settings.GEMINI_MODEL != "gemini-3.5-flash-lite" or not settings.GEMINI_API_KEY):
        parser.error("Gemini requires gemini-3.5-flash-lite and a key")
    rows = asyncio.run(ask(load_questions(args.fresh), args.writer, args.output, args.pace_seconds))
    print(len(rows), "rows,", sum(bool(row["invalid_reason"]) for row in rows), "invalid")


if __name__ == "__main__":
    main()
