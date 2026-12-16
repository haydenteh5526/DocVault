"""Run the 40 practice questions through the frozen development scorer."""
import argparse
import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts import eval_answers as ev  # noqa: E402


def main():
    parser = argparse.ArgumentParser(allow_abbrev=False)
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

    questions = json.loads((ev.ROOT / "dev-extra.json").read_text(encoding="utf-8"))["questions"]
    if [q["id"] for q in questions] != [f"P{i:02}" for i in range(1, 41)]:
        parser.error("expected P01 to P40 in order")
    rows = asyncio.run(ev.ask(questions, args.writer, args.output, args.pace_seconds,
                              version=args.version, app_commit=args.app_commit))
    print(len(rows), "rows,", sum(bool(row["invalid_reason"]) for row in rows), "invalid")


if __name__ == "__main__":
    main()
