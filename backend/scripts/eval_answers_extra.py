"""Load the extended practice library or ask one practice set with the frozen scorer."""
import argparse
import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts import eval_answers as ev  # noqa: E402


def extended_library():
    library = ev.load_library([ev.DEV])
    for code, kind in (("L01", "Manual"), ("L02", "Contract"), ("L03", "Insurance")):
        body = (ev.ROOT / "dev-long" / f"{code}.txt").read_text(encoding="ascii")
        title = body.splitlines()[0].removeprefix("Title: ")
        library[code] = dict(title=title, text=body, document_type=kind)
    return library


async def ask(args, questions):
    async with ev.async_session() as db:
        codes = await ev.retrieval._document_codes(db, await ev.user_id(db))
        expected = [f"D{i:02}" for i in range(1, 31)]
        if args.long:
            expected.extend(["L01", "L02", "L03"])
        if sorted(codes.values()) != expected:
            raise RuntimeError("Load the matching practice library before asking questions")
    return await ev.ask(questions, args.writer, args.output, args.pace_seconds,
                        version=args.version, app_commit=args.app_commit)


def main():
    parser = argparse.ArgumentParser(allow_abbrev=False)
    if sys.argv[1:] == ["ingest-long"]:
        print(asyncio.run(ev.ingest(extended_library())), "documents")
        return
    parser.add_argument("--long", action="store_true", help="ask P41 to P52 after ingest-long")
    parser.add_argument("--version", choices=("v2", "v3"), required=True)
    parser.add_argument("--app-commit", required=True)
    parser.add_argument("--writer", choices=ev.WRITERS, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--pace-seconds", type=float, default=0.0)
    args = parser.parse_args()
    if args.writer == "ollama" and ev.settings.ANSWER_MODEL != "qwen3:8b":
        parser.error("set ANSWER_MODEL=qwen3:8b")
    if args.writer == "gemini":
        if ev.settings.GEMINI_MODEL != "gemini-3.5-flash-lite" or not ev.settings.GEMINI_API_KEY:
            parser.error("Gemini requires gemini-3.5-flash-lite and a key")
        if not args.pace_seconds >= (5 if args.version == "v2" else 10):
            parser.error("pace Gemini at 5 seconds for v2 or 10 for v3")

    name, ids = ("dev-long.json", range(41, 53)) if args.long else ("dev-extra.json", range(1, 41))
    questions = json.loads((ev.ROOT / name).read_text(encoding="utf-8"))["questions"]
    if [q["id"] for q in questions] != [f"P{i:02}" for i in ids]:
        parser.error(f"unexpected question IDs or order in {name}")
    rows = asyncio.run(ask(args, questions))
    print(len(rows), "rows,", sum(bool(row["invalid_reason"]) for row in rows), "invalid")


if __name__ == "__main__":
    main()
