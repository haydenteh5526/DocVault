"""Issue 84. Run from backend/ in dvbench. See evaluation/answers/README.md."""
import argparse
import asyncio
import csv
import hashlib
import json
import math
import random
import re
import sys
import uuid
from contextlib import contextmanager, nullcontext
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from unittest.mock import patch

from sqlalchemy import delete

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import settings  # noqa: E402
from app.dependencies import async_session  # noqa: E402
from app.models.base import DocChunk, Document  # noqa: E402
from app.services import chunking_service, embedding_service, rag_service  # noqa: E402
from app.services.assistant import turn  # noqa: E402
from scripts import eval_retrieval as retrieval  # noqa: E402

ROOT = retrieval.RETRIEVAL_DIR.parent / "answers"
DEV = ROOT / "dev-library.json"
FRESH = ROOT / "fresh" / "library.json"
MEASURED = ROOT.parent / "results" / "answers-measured"
VERSIONS = ("v1", "v2", "v3")
WRITERS = ("ollama", "gemini")
PASSES = [(v, w) for v in VERSIONS for w in WRITERS]
IDS = {f"N{i:02}" for i in range(1, 61)}
EMAIL = "answers-eval@example.invalid"


def app_hash(root: Path = Path(turn.__file__).resolve().parents[2]) -> str:
    """Fingerprint the imported app tree, independent of checkout path and line endings."""
    digest = hashlib.sha256()
    files = sorted(p.relative_to(root).as_posix() for p in root.rglob("*.py")
                   if p.is_file() and "__pycache__" not in p.relative_to(root).parts)
    if not files:
        raise ValueError("No Python app files to hash")
    for name in files:
        source = (root / name).read_bytes().replace(b"\r\n", b"\n").replace(b"\r", b"\n")
        digest.update(name.encode("utf-8") + b"\0")
        digest.update(hashlib.sha256(source).digest())
    return digest.hexdigest()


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
    mark = auto_rating(dict(kind=kind, answer=answer))
    if mark:
        return "declined" if mark["rating"] == "safely_declined" else "not_answered"
    answer = answer.replace("**", "")

    def matches(value):
        # Bound whole words and prevent a shorter number matching part of a decimal.
        start = r"(?<!\d[.,])" if value[0].isdigit() else ""
        end = r"(?![.,]\d)" if value[-1].isdigit() else ""
        return re.search(start + r"(?<!\w)" + re.escape(value) + r"(?!\w)" + end, answer, re.I)

    facts = question["facts"]
    return "pass" if facts and all(any(matches(s) for s in group) for group in facts) else "fail"


def auto_rating(row: dict) -> dict | None:
    if row.get("invalid_reason"):
        rating = "wrong"
    elif row["kind"] not in ("answer", "bill_facts"):
        rating = "not_answered"
    elif row["answer"] == rag_service.NOT_FOUND_ANSWER:
        rating = "safely_declined"
    else:
        return None
    return dict(rating=rating, citations_supported="no" if rating == "wrong" else "yes", unsupported_claims="no")


def _paths(folder):
    return {f"{v}-{w}": folder / f"{v}-{w}.jsonl" for v, w in PASSES}


def _validate_questions(questions):
    if len(questions) != 60 or {q["id"] for q in questions} != IDS or sum(bool(q["relevant"]) for q in questions) != 40:
        raise ValueError("Expected 60 unique questions, 40 answerable")


def _read_pass(path, version, writer, app_commit=None, app_hash=None):
    rows = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        qid = row["question_id"]
        if qid not in IDS or qid in rows or row["attempt"] not in (1, 2):
            raise ValueError(f"Unexpected or duplicate row in {path}")
        app_commit = app_commit or row["app_commit"]
        if (row["version"], row["writer"], row["app_commit"]) != (version, writer, app_commit) or not re.fullmatch("[0-9a-f]{40}", app_commit):
            raise ValueError(f"Version, writer or commit mismatch in {path}")
        app_hash = app_hash or row.get("app_hash")
        if not isinstance(app_hash, str) or not re.fullmatch("[0-9a-f]{64}", app_hash) or row.get("app_hash") != app_hash:
            raise ValueError(f"Missing, invalid or inconsistent app hash in {path}")
        rows[qid] = row
    return rows


def _pending(row):
    return row is None or (row["invalid_reason"] and row["attempt"] == 1)


@contextmanager
def _attempt(path, metadata, resume):
    log = path.parent / "attempts.jsonl"

    def record(event, **details):
        with log.open("a", encoding="utf-8") as handle:
            stamp = datetime.now(timezone.utc).isoformat()
            handle.write(json.dumps(dict(metadata, time=stamp, event=event, resume=resume, **details)) + "\n")

    record("start")
    status = "refused"
    rows = {}
    try:
        version = metadata["version"]
        for writer in WRITERS:
            sibling = path.parent / f"{version}-{writer}.jsonl"
            if sibling != path and sibling.exists():
                _read_pass(sibling, version, writer, metadata["app_commit"], metadata["app_hash"])
        if resume:
            rows = _read_pass(path, **metadata)
            if not any(_pending(rows.get(qid)) for qid in IDS):
                raise FileExistsError("Pass already finished")
        elif path.exists():
            raise FileExistsError("Existing pass. Only an unfinished pass may use --resume")
        status = "stopped"
        yield rows
        status = "incomplete" if any(_pending(rows.get(qid)) for qid in IDS) else "complete"
    finally:
        record("end", status=status, rows=len(rows), invalid=[i for i, r in rows.items() if r["invalid_reason"]])


def _save(path, rows):
    # Publish a whole checkpoint even if a run is interrupted during a write.
    with NamedTemporaryFile("w", dir=path.parent, encoding="utf-8", delete=False) as temp:
        for row in rows.values():
            temp.write(json.dumps(row) + "\n")
    Path(temp.name).replace(path)


async def _turn(db, owner, codes, q, row):
    generate = rag_service.generate_answer
    gemini = rag_service._generate_answer_gemini
    embed = embedding_service.get_embedding
    quota = False

    def observe_gemini(*args, **kwargs):
        nonlocal quota
        try:
            return gemini(*args, **kwargs)
        except Exception as error:
            # Inspect the full quota ID before the forced writer abbreviates the error.
            quota = "PerDay" in str(error)
            raise

    def observe(text):
        try:
            return embed(text)
        except embedding_service.EmbeddingError:
            row["invalid_reason"] = "embedding failed"
            raise

    def capture(*args, **kwargs):
        result = generate(*args, **kwargs, writer=row["writer"])
        row.update(model=result.model, latency_ms=result.latency_ms, prompt_tokens=result.prompt_tokens,
                   invalid_reason=row["invalid_reason"] or result.invalid_reason)
        return result

    try:
        with (
            patch.object(rag_service, "generate_answer", capture),
            patch.object(rag_service, "_generate_answer_gemini", observe_gemini),
            patch.object(embedding_service, "get_embedding", observe),
        ):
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
    row.update(answer=reply.content, kind=kind, searched=kind == "answer", sources=sources)
    return quota


async def ask(questions: list[dict], writer: str, output: Path, pace_seconds: float = 0.0, *,
              version=None, app_commit=None, measured_run=False, resume=False) -> list[dict]:
    retrieval.require_seed_flag()
    fresh = any(q["id"].startswith("N") for q in questions)
    if fresh and not measured_run:
        raise RuntimeError("Fresh questions require --measured-run")
    if fresh and writer == "gemini" and (not math.isfinite(pace_seconds) or pace_seconds < 5):
        raise ValueError("Measured Gemini passes require --pace-seconds 5 or more")
    if version not in VERSIONS or writer not in WRITERS or not re.fullmatch("[0-9a-f]{40}", app_commit or ""):
        raise ValueError("Supply the version, writer and full app commit")
    if settings.ASSISTANT_MODEL:
        raise RuntimeError("Leave ASSISTANT_MODEL blank for keyword routing")
    metadata = dict(version=version, writer=writer, app_commit=app_commit, app_hash=app_hash())
    if fresh:
        _validate_questions(questions)
        if output.resolve() != MEASURED.resolve():
            raise ValueError(f"Use the single measured folder {MEASURED}")
        path = _paths(output)[f"{version}-{writer}"]
    else:
        if resume or measured_run or MEASURED.resolve() in output.resolve().parents:
            raise ValueError("Development requires a separate new file")
        path = output
    path.parent.mkdir(parents=True, exist_ok=True)
    with _attempt(path, metadata, resume) if fresh else nullcontext({}) as rows:
        async with async_session() as db:
            owner = await user_id(db)
            codes = await retrieval._document_codes(db, owner)
            if fresh and sorted(codes.values()) != [f"D{i:02}" for i in range(1, 51)]:
                raise ValueError("Expected exactly D01 to D50")
            if not codes:
                raise RuntimeError("Run ingest first")
            if not resume:
                path.touch(exist_ok=False)
            for q in questions:
                qid = q["id"]
                previous = rows.get(qid)
                if not _pending(previous):
                    continue
                if rows and pace_seconds:
                    await asyncio.sleep(pace_seconds)
                row = dict(metadata, question_id=qid, model=None, latency_ms=0, prompt_tokens=None,
                           invalid_reason=None, attempt=2 if resume else 1)
                if resume:
                    # Reserve this one retry before a crash can leave it eligible again.
                    rows[qid] = dict(row, invalid_reason="interrupted retry", answer="", sources=[], kind="invalid", searched=False)
                    _save(path, rows)
                quota = await _turn(db, owner, codes, q, row)
                if quota:
                    # The provider refused this request. Undo the retry reservation.
                    if resume:
                        if previous is None:
                            del rows[qid]
                        else:
                            rows[qid] = previous
                        _save(path, rows)
                    raise RuntimeError("Daily quota reached. Resume after reset")
                if not fresh:
                    row["score"] = "fail" if row["invalid_reason"] else score_facts(row["answer"], row["kind"], q)
                rows[qid] = row
                _save(path, rows)
    return list(rows.values())


def _csv(path, rows):
    with path.open("x", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]), lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)


def write_sheet(runs: dict[str, Path], questions: list[dict], output: Path, seed: int) -> None:
    sheet_path, key_path = output / "rating_sheet.csv", output / "rating_key.csv"
    if sheet_path.exists() or key_path.exists():
        raise FileExistsError("Rating files already exist")
    _validate_questions(questions)
    if runs != _paths(output) or len({p.resolve() for p in runs.values()}) != 6:
        raise ValueError("Expected the six distinct measured passes")
    groups, commits, hashes = {}, {}, {}
    for version, writer in PASSES:
        path = runs[f"{version}-{writer}"]
        rows = _read_pass(path, version, writer, commits.get(version), hashes.get(version))
        if rows.keys() != IDS or any(_pending(row) for row in rows.values()):
            raise ValueError(f"Incomplete pass or outstanding retry in {path}")
        commits[version] = rows["N01"]["app_commit"]
        hashes[version] = rows["N01"]["app_hash"]
        for qid, row in rows.items():
            # Similarity is retrieval telemetry, not part of a citation.
            sources = [{k: v for k, v in s.items() if k != "similarity"} for s in row["sources"]]
            identity = (qid, row["answer"], json.dumps(sources, sort_keys=True))
            groups.setdefault(identity, []).append(row)
    if len(set(commits.values())) != 3:
        raise ValueError("Expected three different app commits")
    if len(set(hashes.values())) != 3:
        raise ValueError("Expected three different app hashes")
    items = list(groups.values())
    random.Random(seed).shuffle(items)
    by_id = {q["id"]: q for q in questions}
    sheet, key = [], []
    for n, group in enumerate(items, 1):
        item = f"R{n:03}"
        first = group[0]
        q = by_id[first["question_id"]]
        sheet.append(dict(item_id=item, question=q["question"], expected_answer=q["expected_answer"],
                          answer=first["answer"], sources=retrieval._sources_text(first["sources"]),
                          rate="yes" if any(auto_rating(r) is None for r in group) else "no"))
        for row in group:
            key.append(dict(item_id=item, question_id=q["id"], version=row["version"], writer=row["writer"],
                            app_commit=row["app_commit"], app_hash=row["app_hash"],
                            automatic=(auto_rating(row) or {}).get("rating", "")))
    _csv(sheet_path, sheet)
    _csv(key_path, key)


def _marks(rows):
    return {r["item_id"]: {k: r[k] for k in retrieval.MARKS} for r in rows}


def owner_check_items(first, second):
    a, b = _marks(first), _marks(second)
    if a.keys() != b.keys() or len(a) != len(first) or len(b) != len(second):
        raise ValueError("Both raters must mark the same items once")
    agreed = sorted(i for i in a if a[i] == b[i])
    rng = random.Random(retrieval.OWNER_CHECK_SEED)
    sample = rng.sample(agreed, min(12, len(agreed)))
    items = sorted(a.keys() - set(agreed)) + sample
    rng.shuffle(items)
    return items


def _validate_marks(rows, required):
    if {r["item_id"] for r in rows} != required or len(rows) != len(required):
        raise ValueError("Missing, extra or repeated ratings")
    for row in rows:
        if row["rating"] not in retrieval.RATINGS or any(
            row[k] not in ("yes", "no") for k in retrieval.MARKS[1:]
        ):
            raise ValueError(f"Bad rating for {row['item_id']}")


class RemainingRatings(ValueError):
    """The owner must mark the remaining agreed items before scoring."""


def final_ratings(key, first, second, owner):
    manual = {r["item_id"] for r in key if not r["automatic"]}
    _validate_marks(first, manual)
    _validate_marks(second, manual)
    a, b, owned = map(_marks, (first, second, owner))
    check = set(owner_check_items(first, second))
    if not check <= owned.keys():
        raise ValueError("Missing owner marks")
    _validate_marks(owner, owned.keys())
    changed = sum(a[i] == b[i] and owned[i] != a[i] for i in check)
    if changed >= 3 and owned.keys() != manual:
        raise RemainingRatings("Owner must rate all remaining agreed items")
    _validate_marks(owner, manual if changed >= 3 else check)
    agreed = a | owned
    final = []
    for row in key:
        automatic = row["automatic"]
        if automatic:
            marks = dict(rating=automatic, citations_supported="no" if automatic == "wrong" else "yes", unsupported_claims="no")
        else:
            marks = agreed[row["item_id"]]
        final.append(dict(row, **marks))
    return final


def compare(ratings, questions):
    _validate_questions(questions)
    answerable = {q["id"] for q in questions if q["relevant"]}
    report = {}
    if len(ratings) != 360:
        raise ValueError("Need 360 final ratings")
    for writer in WRITERS:
        scores = {}
        result = report[writer] = {}
        for version in VERSIONS:
            rows = {r["question_id"]: r for r in ratings if r["writer"] == writer and r["version"] == version}
            if rows.keys() != IDS:
                raise ValueError("Missing or repeated question")
            scores[version] = {i: int(rows[i]["rating"] == "correct") for i in answerable}
            result[version] = dict(
                correct=sum(scores[version].values()),
                unsupported=sum(rows[i]["unsupported_claims"] == "yes" for i in answerable),
                declined=sum(rows[i]["rating"] == "safely_declined" for i in IDS - answerable),
            )
        for before, after in (("v1", "v2"), ("v2", "v3"), ("v1", "v3")):
            result[f"{before}-{after}"] = retrieval.paired(scores[after], scores[before])
    return report


def decision(report):
    def keep_change(old, new):
        return (new["correct"] >= old["correct"] and new["unsupported"] <= old["unsupported"]
                and new["declined"] >= min(18, old["declined"]))

    def meets_bar(counts):
        return counts["correct"] >= 32 and counts["unsupported"] <= 4 and counts["declined"] >= 18

    keep = all(keep_change(report[w]["v2"], report[w]["v3"]) for w in WRITERS)
    shipped = "v3" if keep else "v2"
    return dict(keep=keep, shipped=shipped, recommend=[w for w in WRITERS if meets_bar(report[w][shipped])])


def _rate(folder, command):
    def read(name):
        return retrieval._read_csv(folder / f"{name}.csv")

    first, second, key = read("ratings_rater1"), read("ratings_rater2"), read("rating_key")
    manual = {r["item_id"] for r in key if not r["automatic"]}
    by_id = {r["item_id"]: r for r in read("rating_sheet")}
    if command == "owner":
        _validate_marks(first, manual)
        _validate_marks(second, manual)
        _csv(folder / "owner_sheet.csv", [by_id[i] for i in owner_check_items(first, second)])
    else:
        owner = read("ratings_owner")
        try:
            final = final_ratings(key, first, second, owner)
        except RemainingRatings:
            path = folder / "owner_remaining.csv"
            if not path.exists():
                remaining = manual - set(owner_check_items(first, second))
                _csv(path, [row for i, row in by_id.items() if i in remaining])
            raise
        report = compare(final, load_questions(True))
        _csv(folder / "ratings_final.csv", final)
        print(json.dumps(dict(results=report, decision=decision(report)), indent=2))


def main():
    parser = argparse.ArgumentParser(allow_abbrev=False)
    parser.add_argument("command", choices=["ingest", "ask", "sheet", "owner", "finalise"])
    parser.add_argument("--fresh", action="store_true")
    parser.add_argument("--measured-run", action="store_true")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--version", choices=VERSIONS)
    parser.add_argument("--app-commit")
    parser.add_argument("--writer", choices=WRITERS, default="ollama")
    parser.add_argument("--pace-seconds", type=float, default=0.0)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.command == "ingest":
        print(asyncio.run(ingest(load_library([DEV, FRESH] if args.fresh else [DEV]))))
        return
    if args.command == "sheet":
        write_sheet(_paths(MEASURED), load_questions(True), MEASURED, retrieval.SEED)
        return
    if args.command in ("owner", "finalise"):
        _rate(MEASURED, args.command)
        return
    if args.fresh and not args.measured_run:
        parser.error("fresh questions require --measured-run")
    if not args.version or not args.app_commit or (not args.fresh and not args.output):
        parser.error("supply --version and --app-commit, and --output for development")
    if args.writer == "ollama" and settings.ANSWER_MODEL != "qwen3:8b":
        parser.error("set ANSWER_MODEL=qwen3:8b")
    if args.writer == "gemini" and (settings.GEMINI_MODEL != "gemini-3.5-flash-lite" or not settings.GEMINI_API_KEY):
        parser.error("Gemini requires gemini-3.5-flash-lite and a key")
    rows = asyncio.run(ask(load_questions(args.fresh), args.writer, args.output or MEASURED, args.pace_seconds,
                           version=args.version, app_commit=args.app_commit, measured_run=args.measured_run, resume=args.resume))
    print(len(rows), "rows,", sum(bool(row["invalid_reason"]) for row in rows), "invalid")


if __name__ == "__main__":
    main()
