"""Scorer, calibration and rating-sheet tests for the retrieval benchmark (issue 33, Task 4).

The arithmetic is checked against fixtures worked out by hand, in the comments.
"""
from __future__ import annotations

import csv
import importlib.util
import json
import re
import uuid
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = ROOT / "backend" / "scripts" / "eval_retrieval.py"

_spec = importlib.util.spec_from_file_location("eval_retrieval", SCRIPT_PATH)
ev = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ev)


# --- helpers ---------------------------------------------------------------------------------

def _question(qid, split="test", category="exact", relevant=(), key=None):
    return {
        "id": qid, "split": split, "category": category, "question": f"Question {qid}?",
        "relevant": list(relevant), "answer_key": key,
        "expected_answer": "Not in the documents" if category == "unanswerable" else f"Answer {qid}",
    }


def _rows(qid, mode, candidates, profile="clean"):
    """candidates: (document_id, similarity[, contains_key]) in rank order."""
    out = []
    for rank, candidate in enumerate(candidates, start=1):
        document_id, similarity, *rest = candidate
        out.append({
            "profile": profile, "question_id": qid, "mode": mode, "rank": rank, "document_id": document_id,
            "similarity": similarity, "score": similarity, "chunk_sha1": f"{qid}-{mode}-{rank}",
            "contains_key": bool(rest and rest[0]),
        })
    return out


# --- ranking metrics -------------------------------------------------------------------------

def test_document_order_uses_first_chunk():
    # Chunks arrive D1, D1, D2, D3, D2: D2's second chunk does not move it up or add a document.
    candidates = [{"document_id": d} for d in ["D1", "D1", "D2", "D3", "D2"]]

    assert ev.document_order(candidates) == ["D1", "D2", "D3"]


def test_precision_recall_and_reciprocal_rank_by_hand():
    order = ["D1", "D2", "D3", "D4", "D5", "D6", "D7"]
    relevant = {"D2", "D6"}

    # First 5 documents hold D2 only: P@5 = 1/5, R@5 = 1/2. D2 is at rank 2: RR = 1/2.
    assert ev.precision_at_5(order, relevant) == pytest.approx(0.2)
    assert ev.recall_at_5(order, relevant) == pytest.approx(0.5)
    assert ev.reciprocal_rank(order, relevant) == pytest.approx(0.5)


def test_reciprocal_rank_looks_only_at_the_first_ten_documents():
    order = [f"D{i}" for i in range(1, 13)]

    assert ev.reciprocal_rank(order, {"D10"}) == pytest.approx(0.1)
    assert ev.reciprocal_rank(order, {"D11"}) == 0.0
    assert ev.reciprocal_rank([], {"D1"}) == 0.0


def test_passage_hit_tolerates_ocr_noise():
    key = "Total due: EUR 122.05"

    # An exact hit, ignoring case and spacing.
    assert ev.passage_hit(["Payment due date. total due:   eur 122.05 then more"], key)
    # One misread letter.
    assert ev.passage_hit(["Payment due date. Totai due: EUR 122.05 then more words follow"], key)
    # Misread digits, as poor scans give: I for 1 and O for 0.
    assert ev.passage_hit(["Payment due date. Total due: EUR I22.O5 then more words follow"], key)
    assert ev.passage_hit(["Total due: EUR l22.OS and so on"], key)
    # Another month's total is a different answer, not noise, though its ratio alone is about 0.81.
    assert not ev.passage_hit(["Total due: EUR 100.55 and nothing else relevant here"], key)
    assert not ev.passage_hit(["Previous balance: EUR 100.55 and nothing else relevant here"], key)
    assert not ev.passage_hit([], key)


def test_keys_with_letters_and_digits_match_their_own_text():
    assert ev.passage_hit(["Model O55-Q is listed here"], "O55-Q")
    assert ev.passage_hit(["Model 055-Q is listed here"], "O55-Q")  # the O read as a zero is OCR noise
    assert not ev.passage_hit(["Model X99-Q is listed here"], "O55-Q")


def test_a_chunk_counts_only_in_a_relevant_document():
    question = _question("Q9", "test", "exact", ["D02"], "Total due: EUR 122.05")

    assert ev.chunk_hit("D02", "Total due: EUR 122.05", question)
    assert ev.chunk_hit("D02", "Total due: EUR I22.O5", question)
    # The September chunk from the September document: wrong document and wrong digits.
    assert not ev.chunk_hit("D01", "Total due: EUR 100.55", question)
    # The right text in the wrong document.
    assert not ev.chunk_hit("D01", "Total due: EUR 122.05", question)
    # A chunk of the relevant document that does not hold the key.
    assert not ev.chunk_hit("D02", "Payment due date: 20 November 2026", question)
    # Right document, wrong digits.
    assert not ev.chunk_hit("D02", "Previous balance: EUR 100.55", question)
    assert not ev.chunk_hit("D02", "anything", _question("Q8", "test", "unanswerable"))


def test_passage_hit_looks_at_every_chunk_it_is_given():
    assert ev.passage_hit(["nothing here", "BM-SYN-71533 is the receipt number"], "BM-SYN-71533")


def test_word_error_rate_by_hand():
    # Reference a b c d, hypothesis a x c: one substitution (b to x) and one deletion (d): 2 / 4.
    assert ev.word_error_rate("a b c d", "a x c") == pytest.approx(0.5)
    assert ev.word_error_rate("a  b\nc", "a b c") == 0.0
    assert ev.word_error_rate("a b", "") == 1.0


# --- the floor sweep -------------------------------------------------------------------------

def test_the_floor_grid_has_26_values_from_030_to_080():
    grid = ev.floor_grid()

    assert len(grid) == 26
    assert grid[0] == 0.30 and grid[-1] == 0.80 and grid[10] == 0.50


def _calibration_fixture():
    """Two answerable and ten unanswerable calibration questions, worked out below.

    A1 (relevant D1): D1 at 0.70 then D2 at 0.50.   A2 (relevant D3): D2 at 0.60 then D3 at 0.40.
    U1 tops out at 0.58, U2 at 0.52, and U3 to U10 at 0.30. No question has a keyword hit.

    Answered unanswerable U(f): 10 up to 0.30, 2 up to 0.52, 1 up to 0.58, 0 above. Eligible: U <= 1, so f >= 0.54.
    A(f): A1 counts while 0.70 clears the floor (f <= 0.70). A2 counts only while D3's 0.40 clears it (f <= 0.40).
    On eligible floors A = 1 from 0.54 to 0.70, then 0. The tie goes to the highest floor, 0.70.
    """
    questions = [
        _question("A1", "calibration", "exact", ["D1"]),
        _question("A2", "calibration", "exact", ["D3"]),
    ] + [_question(f"U{i}", "calibration", "unanswerable") for i in range(1, 11)]
    rows = []
    rows += _rows("A1", "hybrid", [("D1", 0.70), ("D2", 0.50)])
    rows += _rows("A2", "hybrid", [("D2", 0.60), ("D3", 0.40)])
    rows += _rows("U1", "hybrid", [("D4", 0.58)])
    rows += _rows("U2", "hybrid", [("D4", 0.52)])
    for i in range(3, 11):
        rows += _rows(f"U{i}", "hybrid", [("D4", 0.30)])
    return questions, rows


def test_floor_sweep_by_hand():
    questions, rows = _calibration_fixture()

    sweep = ev.floor_sweep(rows, questions, "hybrid")
    by_floor = {point["floor"]: point for point in sweep}

    assert (by_floor[0.30]["A"], by_floor[0.30]["U"], by_floor[0.30]["eligible"]) == (2, 10, False)
    assert (by_floor[0.40]["A"], by_floor[0.40]["U"]) == (2, 2)
    assert (by_floor[0.54]["A"], by_floor[0.54]["U"], by_floor[0.54]["eligible"]) == (1, 1, True)
    assert (by_floor[0.58]["A"], by_floor[0.58]["U"]) == (1, 1)
    assert (by_floor[0.60]["A"], by_floor[0.60]["U"]) == (1, 0)
    assert (by_floor[0.70]["A"], by_floor[0.70]["U"], by_floor[0.70]["eligible"]) == (1, 0, True)
    assert (by_floor[0.72]["A"], by_floor[0.72]["U"]) == (0, 0)
    chosen = ev.choose_floor(sweep)
    assert chosen["floor"] == 0.70 and chosen["A"] == 1 and chosen["U"] == 0


def test_floor_choice_breaks_ties_with_the_highest_floor():
    sweep = [
        {"floor": 0.50, "A": 3, "U": 0, "eligible": True},
        {"floor": 0.60, "A": 3, "U": 1, "eligible": True},
        {"floor": 0.70, "A": 2, "U": 0, "eligible": True},
        {"floor": 0.80, "A": 5, "U": 2, "eligible": False},
    ]

    assert ev.choose_floor(sweep)["floor"] == 0.60
    assert ev.choose_floor([{"floor": 0.5, "A": 1, "U": 3, "eligible": False}]) is None


def test_floor_sweep_ignores_test_rows():
    questions, rows = _calibration_fixture()
    before = ev.floor_sweep(rows, questions, "hybrid")
    # Two held-out unanswerable questions that clear every floor up to 0.90 would make U(0.70) = 2 and
    # move the choice, if the sweep read them. Poor-profile rows of calibration questions are ignored too.
    questions += [_question("T1", "test", "unanswerable"), _question("T2", "test", "unanswerable"),
                  _question("T3", "test", "exact", ["D9"])]
    rows += _rows("T1", "hybrid", [("D4", 0.90)]) + _rows("T2", "hybrid", [("D4", 0.90)])
    rows += _rows("T3", "hybrid", [("D9", 0.95)])
    rows += _rows("U3", "hybrid", [("D4", 0.99)], profile="poor")

    after = ev.floor_sweep(rows, questions, "hybrid")

    assert after == before
    assert ev.choose_floor(after)["floor"] == 0.70


def test_a_keyword_hit_answers_in_hybrid_but_not_in_strict_mode():
    questions = [_question("U1", "calibration", "unanswerable")]
    rows = _rows("U1", "hybrid", [("D4", 0.30)]) + _rows("U1", "hybrid_strict", [("D4", 0.30)])
    rows += _rows("U1", "keyword", [("D4", 0.0)])

    hybrid = {p["floor"]: p["U"] for p in ev.floor_sweep(rows, questions, "hybrid")}
    strict = {p["floor"]: p["U"] for p in ev.floor_sweep(rows, questions, "hybrid_strict")}

    assert set(hybrid.values()) == {1}  # answered at every floor, as the keyword fallback does
    assert strict[0.30] == 1 and strict[0.32] == 0


def test_calibrate_exits_3_when_fallback_blocks_rule(tmp_path):
    questions = [_question("A1", "calibration", "exact", ["D1"])]
    questions += [_question(f"U{i}", "calibration", "unanswerable") for i in range(1, 11)]
    rows = _rows("A1", "hybrid", [("D1", 0.80)]) + _rows("A1", "hybrid_strict", [("D1", 0.80)])
    for i in range(1, 11):
        rows += _rows(f"U{i}", "hybrid", [("D4", 0.35)]) + _rows(f"U{i}", "hybrid_strict", [("D4", 0.35)])
    # Two unanswerable questions have a keyword match, so the fallback answers them at every floor.
    for qid in ("U1", "U2"):
        rows += _rows(qid, "keyword", [("D4", 0.0)])

    status = ev.calibrate(rows, questions, tmp_path)

    assert status == 3
    result = json.loads((tmp_path / "calibration.json").read_text(encoding="utf-8"))
    assert result["hybrid"]["chosen_floor"] is None
    assert result["hybrid_strict"]["chosen_floor"] == 0.80  # A is 1 on every eligible floor; ties go high
    assert result["message"] == "No floor meets the rule with the keyword fallback; see D8."
    assert (tmp_path / "calibration.csv").exists()


def test_calibrate_writes_the_chosen_floor(tmp_path):
    questions, rows = _calibration_fixture()

    status = ev.calibrate(rows, questions, tmp_path)

    assert status == 0
    result = json.loads((tmp_path / "calibration.json").read_text(encoding="utf-8"))
    assert result == {"mode": "hybrid", "chosen_floor": 0.70, "A": 1, "U": 0}
    with (tmp_path / "calibration.csv").open(encoding="utf-8", newline="") as handle:
        table = list(csv.DictReader(handle))
    assert len(table) == 26 and table[0]["mode"] == "hybrid"


# --- the paired comparison and agreement --------------------------------------------------------

def test_sign_test_p_values_by_hand():
    # 8 wins, 2 losses: n = 10, p = 2 * (C(10,0) + C(10,1) + C(10,2)) / 2**10 = 2 * 56 / 1024.
    assert ev.sign_test_p(8, 2) == pytest.approx(112 / 1024)
    assert ev.sign_test_p(9, 0) == pytest.approx(2 / 512)
    assert ev.sign_test_p(3, 3) == 1.0
    assert ev.sign_test_p(0, 0) == 1.0


def test_paired_wins_ties_and_losses_drop_ties_from_the_test():
    hybrid = {"Q1": 1.0, "Q2": 0.5, "Q3": 0.5, "Q4": 0.0}
    other = {"Q1": 0.5, "Q2": 0.5, "Q3": 1.0, "Q4": 0.0}

    result = ev.paired(hybrid, other)

    assert (result["wins"], result["ties"], result["losses"]) == (1, 2, 1)
    assert result["p"] == 1.0


def test_cohens_kappa_by_hand():
    first = ["correct"] * 4 + ["wrong"] * 2 + ["partial"] * 2 + ["safely_declined"] * 2
    second = ["correct", "correct", "correct", "wrong", "wrong", "wrong", "partial", "correct",
              "safely_declined", "safely_declined"]

    # Agreement 8/10 = 0.8. Chance: (4*4 + 2*3 + 2*1 + 2*2) / 100 = 0.28. Kappa = 0.52 / 0.72.
    assert ev.cohens_kappa(list(zip(first, second))) == pytest.approx(0.52 / 0.72)
    assert ev.cohens_kappa([("correct", "correct")] * 3) is None  # chance agreement is 1: undefined


def test_nearest_rank_percentiles():
    values = [5, 1, 3, 2, 4, 6, 7, 8, 9, 10]

    assert ev.nearest_rank(values, 0.95) == 10
    assert ev.nearest_rank(values, 0.50) == 5
    assert ev.nearest_rank([7], 0.95) == 7


# --- ratings --------------------------------------------------------------------------------------

def _answers(writers=("ollama", "gemini")):
    counts = {"exact": 9, "paraphrase": 9, "confuser": 6, "cross_document": 6, "unanswerable": 10}
    questions, answers = [], []
    number = 21
    for category, count in counts.items():
        for _ in range(count):
            qid = f"Q{number:02d}"
            number += 1
            questions.append(_question(qid, "test", category, [] if category == "unanswerable" else ["D1"], None
                                       if category == "unanswerable" else "key"))
            for writer in writers:
                answers.append({
                    "question_id": qid, "writer": writer, "answer": f"{writer} says {qid}", "answered": True,
                    "sources": [{"document_id": "D1", "title": "Doc", "similarity": 0.7, "line_start": 1, "line_end": 2}],
                    "latency_ms": 1000, "prompt_tokens": 800, "invalid_reason": None,
                })
    return questions, answers


def test_rating_sheet_hides_writer():
    questions, answers = _answers()

    sheet, key, sample = ev.build_rating_files(answers, questions, seed=20261120)

    assert len(sheet) == 80 and [row["item_id"] for row in sheet] == [f"R{i:03d}" for i in range(1, 81)]
    assert all("writer" not in row for row in sheet)
    assert {row["item_id"] for row in key} == {row["item_id"] for row in sheet}
    assert {row["writer"] for row in key} == {"ollama", "gemini"}
    assert set(sheet[0]) == {"item_id", "question", "expected_answer", "answer", "sources"}
    first_key = next(row for row in key if row["item_id"] == "R001")
    first_sheet = sheet[0]
    assert first_sheet["answer"] == f"{first_key['writer']} says {first_key['question_id']}"
    # Shuffled: not simply grouped by question.
    assert [row["question_id"] for row in key][:6] != sorted(row["question_id"] for row in key)[:6]


def test_second_rater_sample_is_stratified_and_fixed():
    questions, answers = _answers()
    category = {q["id"]: q["category"] for q in questions}

    _, key, first = ev.build_rating_files(answers, questions, seed=20261120)
    _, _, again = ev.build_rating_files(answers, questions, seed=20261120)
    _, _, other = ev.build_rating_files(answers, questions, seed=20261121)

    assert first == again and first != other
    by_item = {row["item_id"]: category[row["question_id"]] for row in key}
    counts = {}
    for item in first:
        counts[by_item[item]] = counts.get(by_item[item], 0) + 1
    # 30% of each stratum of two writers' items, rounded half up: 18, 18, 12, 12, 20 items.
    assert counts == {"exact": 5, "paraphrase": 5, "confuser": 4, "cross_document": 4, "unanswerable": 6}
    assert len(first) == 24 and len(set(first)) == 24


# --- the summary ----------------------------------------------------------------------------------

def _ratings(key, rating_for):
    return [
        {"item_id": row["item_id"], "rating": rating_for(row), "citations_supported": "yes",
         "unsupported_claims": "no", "notes": ""}
        for row in key
    ]


def test_summary_counts_invalid_rows_as_failures():
    questions, answers = _answers(writers=("ollama",))
    for answer in answers[:3]:
        answer["invalid_reason"] = "context truncated"
    _, key, _ = ev.build_rating_files(answers, questions, seed=1)
    ratings = _ratings(key, lambda row: "correct" if row["question_id"] != "Q51" else "safely_declined")

    summary = ev.summarise_answers(answers, key, ratings, questions)

    answerable = summary["ollama"]["answerable"]
    assert answerable["n"] == 30
    # Three of the 30 rated "correct" answerable rows are invalid, so they count as wrong.
    assert answerable["correct"] == pytest.approx(27 / 30)
    assert answerable["wrong"] == pytest.approx(3 / 30)
    assert answerable["invalid"] == 3
    assert answerable["grounded_citation_rate"] == pytest.approx(27 / 30)
    assert summary["ollama"]["unanswerable"]["n"] == 10


def test_summary_applies_the_local_writer_bar():
    questions, answers = _answers(writers=("ollama",))
    _, key, _ = ev.build_rating_files(answers, questions, seed=1)
    category = {q["id"]: q["category"] for q in questions}

    good = _ratings(key, lambda row: "safely_declined" if category[row["question_id"]] == "unanswerable" else "correct")
    summary = ev.summarise_answers(answers, key, good, questions)
    assert summary["ollama"]["d9"]["pass"] is True

    # One unanswerable question answered instead of declined is 90% declined: still a pass. Two is 80%: a fail.
    def two_missed(row):
        if category[row["question_id"]] == "unanswerable":
            return "wrong" if row["question_id"] in {"Q51", "Q52"} else "safely_declined"
        return "correct"

    summary = ev.summarise_answers(answers, key, _ratings(key, two_missed), questions)
    assert summary["ollama"]["d9"]["pass"] is False
    assert summary["ollama"]["unanswerable"]["safely_declined"] == pytest.approx(0.8)


def test_summary_reports_agreement_and_lists_disagreements():
    questions, answers = _answers(writers=("ollama",))
    _, key, sample = ev.build_rating_files(answers, questions, seed=1)
    rater1 = _ratings(key, lambda row: "correct")
    rater2 = [dict(row) for row in rater1 if row["item_id"] in sample]
    rater2[0]["rating"] = "wrong"

    agreement = ev.agreement(rater1, rater2, sample)

    assert agreement["n"] == len(sample)
    assert agreement["disagreements"] == [{"item_id": rater2[0]["item_id"], "rater1": "correct", "rater2": "wrong"}]


# --- Revision 1: one rater, declines marked automatically -----------------------------------------

def test_only_the_exact_decline_is_marked_automatically():
    from app.services.rag_service import NOT_FOUND_ANSWER

    assert ev.auto_rating(NOT_FOUND_ANSWER) == {
        "rating": "safely_declined", "citations_supported": "yes", "unsupported_claims": "no",
        "notes": "auto: fixed decline reply",
    }
    for near_miss in (
        NOT_FOUND_ANSWER + " ",
        NOT_FOUND_ANSWER.rstrip("."),
        NOT_FOUND_ANSWER.lower(),
        NOT_FOUND_ANSWER + " Try uploading the bill.",
        "I don't have information about that in your documents.",
        "",
    ):
        assert ev.auto_rating(near_miss) is None, near_miss


def _sheet_and_ratings():
    from app.services.rag_service import NOT_FOUND_ANSWER

    sheet = [
        {"item_id": "R001", "question": "Q?", "expected_answer": "A", "answer": NOT_FOUND_ANSWER, "sources": "none"},
        {"item_id": "R002", "question": "Q?", "expected_answer": "A", "answer": "It is **EUR 90.63**.", "sources": "Doc"},
    ]
    ratings = [
        {"item_id": "R001", **ev.auto_rating(NOT_FOUND_ANSWER)},
        {"item_id": "R002", "rating": "correct", "citations_supported": "yes", "unsupported_claims": "no", "notes": ""},
    ]
    return sheet, ratings


def test_auto_marks_must_match_the_rule_exactly():
    sheet, ratings = _sheet_and_ratings()
    ev.check_auto_marks(sheet, ratings)

    # The owner may override an automatic mark: it then stops being one.
    overridden = [dict(r) for r in ratings]
    overridden[0].update(rating="wrong", notes="")
    ev.check_auto_marks(sheet, overridden)

    on_a_real_answer = [dict(r) for r in ratings]
    on_a_real_answer[1].update(ev.auto_rating(sheet[0]["answer"]))
    with pytest.raises(ValueError, match="R002"):
        ev.check_auto_marks(sheet, on_a_real_answer)

    changed_values = [dict(r) for r in ratings]
    changed_values[0]["unsupported_claims"] = "yes"
    with pytest.raises(ValueError, match="R001"):
        ev.check_auto_marks(sheet, changed_values)


def test_summarise_runs_with_one_rater(tmp_path):
    import shutil

    run1 = ROOT / "evaluation" / "results" / "2026-11-20" / "retrieval"
    for name in ("calibration.json", "retrieval_rows.csv", "ingest.csv"):
        shutil.copy(run1 / name, tmp_path / name)
    questions = ev.load_questions()
    answers = [
        {"question_id": q["id"], "writer": "ollama", "answer": f"Answer {q['id']}", "answered": True, "sources": [],
         "latency_ms": 900, "prompt_tokens": 300, "invalid_reason": None}
        for q in questions if q["split"] == "test"
    ]
    (tmp_path / "answers_ollama.jsonl").write_text("".join(json.dumps(a) + "\n" for a in answers), encoding="utf-8")
    ev.write_rating_files(tmp_path, questions)
    key = ev._read_csv(tmp_path / "rating_key.csv")
    ev._write_csv(tmp_path / "ratings_rater1.csv", ev.RATING_COLUMNS, _ratings(key, lambda row: "correct"))
    assert not (tmp_path / "ratings_rater2.csv").exists()

    summary = ev.summarise(tmp_path, questions)

    assert summary["answers"]["ollama"]["answerable"]["n"] == 30
    assert summary["agreement"] == {"measured": False, "note": "not measured: one rater"}
    assert "Agreement between raters: not measured: one rater." in ev.render_markdown(summary)


# --- Revision 2: two model raters, with the owner's marks final ------------------------------------

def _mark(item_id, rating="correct", cited="yes", invented="no", notes=""):
    return {"item_id": item_id, "rating": rating, "citations_supported": cited, "unsupported_claims": invented, "notes": notes}


RATED = [_mark(f"R{i:03d}") for i in range(1, 11)]
DRAWN = ev.owner_check_items([row["item_id"] for row in RATED])


def _with(rows, *changes):
    """The rows, with each changed mark in place of the one for its item."""
    by_item = {row["item_id"]: row for row in changes}
    return [by_item.get(row["item_id"], row) for row in rows]


def _owner(*changes):
    """The owner's marks on the six drawn items, all agreeing unless changed."""
    return _with([_mark(item) for item in DRAWN], *changes)


def test_the_owners_six_are_drawn_by_the_frozen_rule():
    import random

    items = [f"R{i:03d}" for i in range(31, 0, -1)]
    assert ev.owner_check_items(items) == random.Random(20261212).sample(sorted(items), 6)
    assert sorted(ev.owner_check_items(["R003", "R001"])) == ["R001", "R003"]  # fewer than six: all of them
    # The committed draw (RUN.md, section 10), in any order.
    returned = ROOT / "evaluation" / "results" / "2026-11-20" / "retrieval" / "raters"
    rated = [row["item_id"] for row in ev._read_csv(returned / "rater1-returned.csv")]
    assert set(ev.owner_check_items(rated)) == {"R020", "R072", "R015", "R018", "R012", "R055"}


def test_final_ratings_keep_shared_marks_and_prefer_the_owner():
    split, checked = "R099", DRAWN[0]
    rater1, rater2 = RATED + [_mark(split)], RATED + [_mark(split, "partial")]

    final, check = ev.final_ratings(rater1, rater2, _owner(_mark(checked, cited="no")) + [_mark(split, "wrong")])

    marks = {row["item_id"]: row for row in final}
    untouched = next(row["item_id"] for row in RATED if row["item_id"] not in DRAWN)
    assert marks[untouched] == _mark(untouched, notes="both raters")
    assert marks[split] == _mark(split, "wrong", notes="owner")
    assert marks[checked] == _mark(checked, cited="no", notes="owner")
    assert check == {"settled": 1, "checked": 6, "matched": 5, "corrected": [], "differences": [
        {"item_id": checked, "mark": "citations_supported", "raters": "yes", "owner": "no"},
    ]}


def test_an_item_the_raters_mark_differently_needs_the_owner():
    # The same four-way rating is not enough: any of the three marks may differ.
    with pytest.raises(ValueError, match="R099"):
        ev.final_ratings(RATED + [_mark("R099")], RATED + [_mark("R099", invented="yes")], _owner())


def test_the_owner_must_rate_every_drawn_item():
    with pytest.raises(ValueError, match="has not rated.*" + DRAWN[0]):
        ev.final_ratings(RATED, RATED, _owner()[1:])
    with pytest.raises(ValueError, match="has not rated"):
        ev.final_ratings(RATED, RATED, [])


def test_two_differences_in_the_owners_check_need_every_agreed_item():
    one = _owner(_mark(DRAWN[0], "wrong", "no", "yes"))
    assert ev.final_ratings(RATED, RATED, one)[1]["matched"] == 5

    two = _with(one, _mark(DRAWN[1], "partial"))
    rest = [row for row in RATED if row["item_id"] not in DRAWN]
    with pytest.raises(ValueError, match=", ".join(row["item_id"] for row in rest)):
        ev.final_ratings(RATED, RATED, two)
    assert ev.final_ratings(RATED, RATED, two + rest)[1]["checked"] == 10


def test_a_later_correction_changes_the_mark_but_not_the_blind_check():
    item = DRAWN[0]
    raters = _with(RATED, _mark(item, "wrong", "no", "yes"))
    owner = _owner(_mark(item, "wrong", "yes", "yes"))

    final, check = ev.final_ratings(raters, raters, owner, [_mark(item, "wrong", "no", "yes")])

    assert next(r for r in final if r["item_id"] == item) == _mark(
        item, "wrong", "no", "yes", notes="owner, corrected after seeing the raters' marks")
    assert (check["checked"], check["matched"], check["corrected"]) == (6, 5, [item])
    assert check["differences"] == [{"item_id": item, "mark": "citations_supported", "raters": "no", "owner": "yes"}]

    never_rated = next(row["item_id"] for row in RATED if row["item_id"] not in DRAWN)
    with pytest.raises(ValueError, match=never_rated):  # only an item the owner rated can be corrected
        ev.final_ratings(raters, raters, owner, [_mark(never_rated, "wrong")])


@pytest.mark.parametrize("who", ["rater1", "rater2", "owner", "corrections"])
def test_a_returned_file_may_not_repeat_an_item_or_leave_a_mark_blank(who):
    files = {"rater1": RATED, "rater2": RATED, "owner": _owner(), "corrections": [_mark(DRAWN[0])]}
    assert ev.final_ratings(**files)[1]["checked"] == 6

    with pytest.raises(ValueError, match="more than once"):
        ev.final_ratings(**{**files, who: files[who] + [files[who][0]]})
    for blank in ({"cited": ""}, {"invented": ""}):
        item = files[who][0]["item_id"]
        with pytest.raises(ValueError, match=item):
            ev.final_ratings(**{**files, who: _with(files[who], _mark(item, **blank))})


def test_raters_must_cover_the_same_items():
    with pytest.raises(ValueError, match="R002"):
        ev.final_ratings([_mark("R001"), _mark("R002")], [_mark("R001")], [])
    with pytest.raises(ValueError, match="R009"):
        ev.final_ratings([_mark("R001")], [_mark("R001")], [_mark("R009")])


def _rated_run(tmp_path):
    """A run with one automatic decline per unanswerable question and both raters' files as returned."""
    import shutil

    from app.services.rag_service import NOT_FOUND_ANSWER

    run1 = ROOT / "evaluation" / "results" / "2026-11-20" / "retrieval"
    for name in ("calibration.json", "retrieval_rows.csv", "ingest.csv"):
        shutil.copy(run1 / name, tmp_path / name)
    questions = ev.load_questions()
    answers = [
        {"question_id": q["id"], "writer": "ollama", "answered": True, "sources": [],
         "answer": NOT_FOUND_ANSWER if q["category"] == "unanswerable" else f"Answer {q['id']}",
         "latency_ms": 900, "prompt_tokens": 300, "invalid_reason": None}
        for q in questions if q["split"] == "test"
    ]
    (tmp_path / "answers_ollama.jsonl").write_text("".join(json.dumps(a) + "\n" for a in answers), encoding="utf-8")
    ev.write_rating_files(tmp_path, questions)
    by_hand = [r["item_id"] for r in ev._read_csv(tmp_path / "rating_sheet.csv") if r["answer"] != NOT_FOUND_ANSWER]
    (tmp_path / "raters").mkdir()
    # A partial mark keeps chance agreement below 1, so kappa is defined.
    marks = [_mark(by_hand[0], "partial")] + [_mark(item) for item in by_hand[1:]]
    for name in ("rater1", "rater2"):
        ev._write_csv(tmp_path / "raters" / f"{name}-returned.csv", ev.RATING_COLUMNS, marks)
    drawn = ev.owner_check_items(by_hand)
    changed = next(item for item in drawn if item != by_hand[0])
    owner = [_mark(item, "wrong") if item == changed else next(m for m in marks if m["item_id"] == item) for item in drawn]
    ev._write_csv(tmp_path / "raters" / "owner-returned.csv", ev.RATING_COLUMNS, owner)
    return questions, by_hand


def test_summary_scores_the_final_ratings_and_says_models_rated(tmp_path):
    questions, by_hand = _rated_run(tmp_path)

    ev.finalise(tmp_path)
    summary = ev.summarise(tmp_path, questions)

    assert len(by_hand) == 30
    for name in ("ratings_rater1.csv", "ratings_rater2.csv", "ratings_final.csv"):
        assert len(ev._read_csv(tmp_path / name)) == 40, name
    answerable = summary["answers"]["ollama"]["answerable"]
    assert answerable["wrong"] == pytest.approx(1 / 30)  # the owner's mark, not the raters'
    assert answerable["partial"] == pytest.approx(1 / 30)
    assert summary["answers"]["ollama"]["unanswerable"]["safely_declined"] == 1
    # The ten automatic marks would inflate agreement, so they are left out.
    assert summary["agreement"]["n"] == 30 and summary["agreement"]["kappa"] == pytest.approx(1.0)
    assert summary["owner_check"]["checked"] == 6 and summary["owner_check"]["matched"] == 5
    text = ev.render_markdown(summary)
    assert "(rater 1)" not in text
    assert "Both raters were language models: GPT-6.3 Astra (high effort) and Claude Opus 5.5 (medium effort)." in text
    assert "The owner's marks matched the raters' on 5 of 6" in text
    assert "the owner knew the raters agreed on these answers, but not what they gave" in text
    # R2-f: a reader must not take the chosen floor for the app's.
    assert "The app does not use this floor. Ask's floor is 0.55" in text
    assert "## Limits" not in text

    (tmp_path / "limits.md").write_text("One limit.\n", encoding="utf-8")
    assert "## Limits\n\nOne limit.\n" in ev.render_markdown(ev.summarise(tmp_path, questions))


def test_summary_refuses_final_ratings_that_do_not_follow_the_rule(tmp_path):
    questions, by_hand = _rated_run(tmp_path)
    ev.finalise(tmp_path)
    final = ev._read_csv(tmp_path / "ratings_final.csv")
    next(r for r in final if r["item_id"] == by_hand[0])["rating"] = "correct"
    ev._write_csv(tmp_path / "ratings_final.csv", ev.RATING_COLUMNS, final)

    with pytest.raises(ValueError, match=by_hand[0]):
        ev.summarise(tmp_path, questions)


def test_answers_and_sheet_are_frozen_once_a_rater_has_returned(tmp_path, monkeypatch):
    import asyncio

    monkeypatch.setenv("ALLOW_EVAL_SEED", "true")
    questions, _ = _rated_run(tmp_path)
    assert not (tmp_path / "ratings_rater1.csv").exists()
    sheet = (tmp_path / "rating_sheet.csv").read_bytes()

    with pytest.raises(RuntimeError, match="Rating has started"):
        asyncio.run(ev.run_answers("ollama", 0.68, questions, tmp_path))
    (tmp_path / "answers_ollama.jsonl").write_text("", encoding="utf-8")
    ev.write_rating_files(tmp_path, questions)
    assert (tmp_path / "rating_sheet.csv").read_bytes() == sheet


def test_raters_may_not_return_an_automatic_item(tmp_path):
    _rated_run(tmp_path)
    sheet = ev._read_csv(tmp_path / "rating_sheet.csv")
    auto = next(r["item_id"] for r in sheet if ev.auto_rating(r["answer"]))
    for name in ("rater1", "rater2"):
        path = tmp_path / "raters" / f"{name}-returned.csv"
        ev._write_csv(path, ev.RATING_COLUMNS, ev._read_csv(path) + [_mark(auto)])

    with pytest.raises(ValueError, match=auto):
        ev.finalise(tmp_path)


def test_ratings_must_use_the_four_ratings():
    with pytest.raises(ValueError, match="R001"):
        ev.check_ratings([{"item_id": "R001", "rating": "great", "citations_supported": "yes", "unsupported_claims": "no"}])


# --- retrieval summary ------------------------------------------------------------------------------

def test_retrieval_summary_reports_the_held_out_questions_at_the_chosen_floor():
    questions = [
        _question("A1", "test", "exact", ["D1"], "key"),
        _question("A2", "test", "exact", ["D2"], "key"),
        _question("U1", "test", "unanswerable"),
        _question("U2", "test", "unanswerable"),
        _question("C1", "calibration", "exact", ["D3"], "key"),
    ]
    rows = []
    for profile in ("clean", "poor"):
        shift = 0.0 if profile == "clean" else -0.2
        rows += _rows("A1", "hybrid", [("D1", 0.8 + shift, True), ("D2", 0.3)], profile)
        rows += _rows("A2", "hybrid", [("D5", 0.7), ("D2", 0.6 + shift)], profile)
        rows += _rows("U1", "hybrid", [("D4", 0.4)], profile)
        rows += _rows("U2", "hybrid", [("D4", 0.7)], profile)
        for mode in ("semantic", "hybrid_strict"):
            rows += _rows("A1", mode, [("D1", 0.8 + shift, True)], profile)
            rows += _rows("A2", mode, [("D5", 0.7), ("D2", 0.6 + shift)], profile)
            rows += _rows("U1", mode, [("D4", 0.4)], profile)
            rows += _rows("U2", mode, [("D4", 0.7)], profile)
        rows += _rows("A1", "keyword", [("D1", 0.0)], profile) + _rows("A2", "keyword", [("D5", 0.0)], profile)
        rows += _rows("C1", "hybrid", [("D3", 0.9)], profile)

    summary = ev.summarise_retrieval(rows, questions, chosen_floor=0.5)

    clean = summary["clean"]
    held_out = clean["held_out"]["hybrid"]
    # A1: D1 first -> P@5 0.2, R@5 1, RR 1. A2: D2 second -> P@5 0.2, R@5 1, RR 0.5.
    assert held_out["n"] == 2
    assert held_out["p_at_5"] == pytest.approx(0.2) and held_out["r_at_5"] == pytest.approx(1.0)
    assert held_out["mrr"] == pytest.approx(0.75)
    assert held_out["passage_hit_at_5"] == pytest.approx(0.5)  # only A1's chunk carries the key
    # At floor 0.5 in hybrid: U2 (0.7) is answered, U1 (0.4) is not, nor is it saved by a keyword hit.
    assert clean["at_floor"]["hybrid"]["no_answer_false_positive_rate"] == pytest.approx(0.5)
    assert clean["at_floor"]["hybrid"]["answerable_refusal_rate"] == 0.0
    assert clean["at_floor"]["keyword"]["no_answer_false_positive_rate"] == 0.0
    # Keyword retrieval has no similarity, so it answers whenever it has a match: both answerable have one.
    assert clean["at_floor"]["keyword"]["answerable_refusal_rate"] == 0.0
    assert clean["all_answerable"]["hybrid"]["n"] == 3
    # Poor scans lower A1's and A2's similarity: A1 0.6, A2's D2 0.4. Nothing changes in rank, so RR is equal.
    assert summary["poor"]["held_out"]["hybrid"]["mrr"] == pytest.approx(0.75)
    assert summary["paired"]["clean"]["hybrid_vs_semantic"]["ties"] == 2
    assert "differences" in summary and isinstance(summary["differences"], list)


def test_a_question_whose_outcome_differs_between_profiles_is_listed():
    questions = [_question("A1", "test", "exact", ["D1"], "key"), _question("U1", "test", "unanswerable")]
    rows = []
    rows += _rows("A1", "hybrid", [("D1", 0.8), ("D2", 0.5)], "clean")
    rows += _rows("A1", "hybrid", [("D2", 0.8), ("D1", 0.5)], "poor")
    rows += _rows("U1", "hybrid", [("D4", 0.3)], "clean")
    rows += _rows("U1", "hybrid", [("D4", 0.7)], "poor")

    differences = ev.profile_differences(rows, questions, chosen_floor=0.55, modes=("hybrid",))

    assert {(d["question_id"], d["mode"]) for d in differences} == {("A1", "hybrid"), ("U1", "hybrid")}
    a1 = next(d for d in differences if d["question_id"] == "A1")
    assert (a1["clean"], a1["poor"]) == ("rr 1.00", "rr 0.50")
    u1 = next(d for d in differences if d["question_id"] == "U1")
    assert (u1["clean"], u1["poor"]) == ("declined", "answered")


# --- the commands that touch the database ------------------------------------------------------------

def test_commands_refuse_to_run_without_the_seed_flag(monkeypatch):
    monkeypatch.delenv("ALLOW_EVAL_SEED", raising=False)

    with pytest.raises(RuntimeError, match="ALLOW_EVAL_SEED"):
        ev.require_seed_flag()

    monkeypatch.setenv("ALLOW_EVAL_SEED", "true")
    ev.require_seed_flag()


async def test_commands_round_trip_through_the_database(monkeypatch, tmp_path):
    import hashlib

    from sqlalchemy import delete, func, select

    from app.config import settings
    from app.dependencies import async_session
    from app.models.base import Document, User
    from app.services import embedding_service, rag_service

    def embed(text):
        vector = [0.0] * 1536
        for word in text.lower().split():
            vector[int(hashlib.md5(word.encode()).hexdigest(), 16) % 1536] += 1.0
        norm = sum(v * v for v in vector) ** 0.5 or 1.0
        return [v / norm for v in vector]

    monkeypatch.setenv("ALLOW_EVAL_SEED", "true")
    monkeypatch.setattr(embedding_service, "get_embeddings", lambda texts: [embed(t) for t in texts])
    monkeypatch.setattr(embedding_service, "get_embedding", embed)
    monkeypatch.setattr(settings, "ANSWER_MODEL", "stub-model")
    monkeypatch.setattr(rag_service, "_generate_answer_ollama", lambda *args, **kw: ("YES" if kw.get("check") else "Stub answer", 300))
    token = uuid.uuid4().hex[:8]

    def email_for(profile):
        return f"retrieval-eval-{profile}-{token}@example.invalid"

    corpus = ev.RETRIEVAL_DIR / "corpus"
    texts = {path.name.split("-", 1)[0]: path.read_text(encoding="utf-8") for path in corpus.glob("D*.txt")}
    questions = ev.load_questions()

    def extract(path):
        return texts[path.stem]

    try:
        clean = await ev.ingest("clean", corpus, ev.RETRIEVAL_DIR / "build", ev.RETRIEVAL_DIR / "manifest.json", tmp_path, extract, email_for)
        await ev.ingest("poor", corpus, ev.RETRIEVAL_DIR / "build", ev.RETRIEVAL_DIR / "manifest.json", tmp_path, extract, email_for)
        assert len(clean) == 30 and all(row["wer"] == "0.0000" and row["chunks"] >= 1 for row in clean)
        table = ev._read_csv(tmp_path / "ingest.csv")
        assert sorted({row["profile"] for row in table}) == ["clean", "poor"] and len(table) == 60

        # Ingesting again replaces the library instead of doubling it.
        await ev.ingest("clean", corpus, ev.RETRIEVAL_DIR / "build", ev.RETRIEVAL_DIR / "manifest.json", tmp_path, extract, email_for)
        async with async_session() as db:
            user_id = await ev._user_id(db, "clean", create=False, email_for=email_for)
            count = (await db.execute(select(func.count()).select_from(Document).where(Document.user_id == user_id))).scalar_one()
        assert count == 30

        rows = await ev.run_retrieve("clean", questions, tmp_path, email_for)
        assert {row["mode"] for row in rows} == set(ev.MODES)
        assert all(row["document_id"] in texts and 1 <= row["rank"] <= 20 for row in rows)
        loaded = ev.load_rows(tmp_path / "retrieval_rows.csv")
        assert len(loaded) == len(rows) and loaded[0].keys() == rows[0].keys()
        status = ev.calibrate(loaded, questions, tmp_path)
        assert status in (0, 3) and (tmp_path / "calibration.json").exists()

        (tmp_path / "calibration.json").write_text(json.dumps({"mode": "hybrid", "chosen_floor": 0.5}), encoding="utf-8")
        with pytest.raises(RuntimeError, match="not the calibrated floor"):
            await ev.run_answers("ollama", 0.6, questions, tmp_path, email_for)
        sleeps = []

        async def record_sleep(seconds):
            sleeps.append(seconds)

        monkeypatch.setattr(ev.asyncio, "sleep", record_sleep)
        records = await ev.run_answers("ollama", 0.5, questions, tmp_path, email_for)
        assert sleeps == []  # the default does not pace
        paced = await ev.run_answers("ollama", 0.5, questions, tmp_path, email_for, pace_seconds=15)
        called = [r for r in paced if r["answered"]]
        assert sleeps == [15] * (len(called) - 1)  # between writer calls only, never before the first
        assert all(r["latency_ms"] < 5000 for r in called)  # the wait is outside the timed section
        assert len(records) == 40 and {r["question_id"] for r in records} == {q["id"] for q in questions if q["split"] == "test"}
        answered = [r for r in records if r["answered"]]
        assert answered and all(r["answer"] == "Stub answer" and r["sources"] for r in answered)
        assert all(r["answer"] for r in records)
        assert len(ev._read_csv(tmp_path / "rating_sheet.csv")) == 40
        assert len(ev._read_csv(tmp_path / "rating_key.csv")) == 40
    finally:
        async with async_session() as db:
            await db.execute(delete(User).where(User.email.in_([email_for("clean"), email_for("poor")])))
            await db.commit()


async def test_answers_are_frozen_once_rating_has_started(monkeypatch, tmp_path):
    monkeypatch.setenv("ALLOW_EVAL_SEED", "true")
    (tmp_path / "calibration.json").write_text(json.dumps({"mode": "hybrid", "chosen_floor": 0.5}), encoding="utf-8")
    (tmp_path / "answers_gemini.jsonl").write_text("original answers\n", encoding="utf-8")
    (tmp_path / "ratings_rater1.csv").write_text("item_id,rating\n", encoding="utf-8")

    with pytest.raises(RuntimeError, match=r"Rating has started; answers are frozen\. See RUN\.md for a deviation\."):
        await ev.run_answers("gemini", 0.5, ev.load_questions(), tmp_path)

    assert (tmp_path / "answers_gemini.jsonl").read_text(encoding="utf-8") == "original answers\n"


def test_cli_rejects_removed_groq_writer(capsys):
    with pytest.raises(SystemExit) as exc:
        ev.main(["answers", "--writer", "groq", "--floor", "0.68"])
    assert exc.value.code == 2
    assert "invalid choice: 'groq'" in capsys.readouterr().err


def test_summarise_reads_committed_retrieval_results():
    run1 = ROOT / "evaluation" / "results" / "2026-11-20" / "retrieval"
    expected = json.loads((run1 / "summary.json").read_text(encoding="utf-8"))
    actual = ev.summarise(run1, ev.load_questions())
    assert actual == expected


def test_the_bench_stack_publishes_only_its_three_ports():
    compose = (ROOT / "evaluation" / "retrieval" / "compose.bench.yml").read_text(encoding="utf-8")
    base = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")

    # Every service the base file publishes a port for is overridden here, with only these three kept.
    published = {
        match.group(1)
        for match in re.finditer(r"^  (\w+):\n(?:(?!^  \w+:\n).*\n)*?    ports:", base, flags=re.MULTILINE)
    }
    assert {"api", "web", "mailpit", "ollama", "redis", "db", "storage"} <= published
    for service in published:
        assert re.search(rf"^  {service}:\n(?:    .*\n)*?    ports: !override", compose, flags=re.MULTILINE), service
    assert re.findall(r'"127\.0\.0\.1:(\d+):\d+"', compose) == ["8140", "5440", "11440"]
    assert re.search(r"^  web:\n    ports: !override \[\]", compose, flags=re.MULTILINE)


@pytest.fixture
async def library(monkeypatch, tmp_path):
    """A clean benchmark library in the test database, with stubbed OCR and embeddings, and floor 0.0 so every question is answered."""
    import hashlib

    from sqlalchemy import delete

    from app.dependencies import async_session
    from app.models.base import User
    from app.services import embedding_service, rag_service

    def embed(text):
        vector = [0.0] * 1536
        for word in text.lower().split():
            vector[int(hashlib.md5(word.encode()).hexdigest(), 16) % 1536] += 1.0
        norm = sum(v * v for v in vector) ** 0.5 or 1.0
        return [v / norm for v in vector]

    token = uuid.uuid4().hex[:8]

    def email_for(profile):
        return f"retrieval-eval-{profile}-{token}@example.invalid"

    monkeypatch.setenv("ALLOW_EVAL_SEED", "true")
    monkeypatch.setattr(embedding_service, "get_embeddings", lambda texts: [embed(t) for t in texts])
    monkeypatch.setattr(embedding_service, "get_embedding", embed)
    corpus = ev.RETRIEVAL_DIR / "corpus"
    texts = {path.name.split("-", 1)[0]: path.read_text(encoding="utf-8") for path in corpus.glob("D*.txt")}
    await ev.ingest("clean", corpus, ev.RETRIEVAL_DIR / "build", ev.RETRIEVAL_DIR / "manifest.json", tmp_path,
                    lambda path: texts[path.stem], email_for)
    (tmp_path / "calibration.json").write_text(json.dumps({"mode": "hybrid", "chosen_floor": 0.0}), encoding="utf-8")
    sleeps = []

    async def record_sleep(seconds):
        sleeps.append(seconds)

    monkeypatch.setattr(ev.asyncio, "sleep", record_sleep)

    class Library:
        pass

    lib = Library()
    lib.questions, lib.output, lib.email_for, lib.sleeps, lib.rag_service = ev.load_questions(), tmp_path, email_for, sleeps, rag_service
    try:
        yield lib
    finally:
        async with async_session() as db:
            await db.execute(delete(User).where(User.email == email_for("clean")))
            await db.commit()


def _gemini_stub(monkeypatch, rag_service, fail_for=(), per_day_at=None):
    """Replace the Gemini writer. Calls are numbered from 1; `fail_for` lists calls that hit a per-minute 429."""
    calls = []

    def stub(question, context, history=None, *, check=False):
        if check:
            return "YES"
        calls.append(question)
        number = len(calls)
        if number == per_day_at:
            raise Exception("429 RESOURCE_EXHAUSTED quotaId 'GenerateRequestsPerDayPerProjectPerModel-FreeTier'")
        if number in fail_for:
            raise Exception("429 RESOURCE_EXHAUSTED quotaId 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier'")
        return f"Answer {number}"

    monkeypatch.setattr(rag_service, "_generate_answer_gemini", stub)
    return calls


def _saved_rows(output):
    return [json.loads(line) for line in (output / "answers_gemini.jsonl").read_text(encoding="utf-8").splitlines()]


async def test_resume_asks_only_the_failed_rows(library, monkeypatch):
    calls = _gemini_stub(monkeypatch, library.rag_service, fail_for={2, 5, 9})
    first = await ev.run_answers("gemini", 0.0, library.questions, library.output, library.email_for)
    invalid = {r["question_id"] for r in first if r["invalid_reason"]}
    assert len(invalid) == 3 and len(first) == 40
    kept = {r["question_id"]: r for r in first if r["question_id"] not in invalid}

    calls = _gemini_stub(monkeypatch, library.rag_service)  # the rate limit has passed
    library.sleeps.clear()
    resumed = await ev.run_answers("gemini", 0.0, library.questions, library.output, library.email_for,
                                   pace_seconds=15, resume=True)

    assert len(calls) == 3 and len(resumed) == 40
    assert library.sleeps == [15, 15]  # between the three re-asked calls only
    assert not any(r["invalid_reason"] for r in resumed)
    assert [r["question_id"] for r in resumed] == [q["id"] for q in library.questions if q["split"] == "test"]
    for row in resumed:
        if row["question_id"] in kept:
            assert row == kept[row["question_id"]]  # the kept rows come back unchanged
    assert _saved_rows(library.output) == resumed


async def test_resume_needs_an_earlier_run(library, monkeypatch):
    _gemini_stub(monkeypatch, library.rag_service)

    with pytest.raises(RuntimeError, match="nothing to resume"):
        await ev.run_answers("gemini", 0.0, library.questions, library.output, library.email_for, resume=True)


async def test_a_daily_quota_error_stops_the_run_and_keeps_the_completed_rows(library, monkeypatch):
    calls = _gemini_stub(monkeypatch, library.rag_service, per_day_at=4)

    with pytest.raises(RuntimeError, match="Daily quota"):
        await ev.run_answers("gemini", 0.0, library.questions, library.output, library.email_for)

    assert len(calls) == 4  # it stopped at the fourth call, not after the remaining questions
    saved = _saved_rows(library.output)
    assert len(saved) == 3 and not any(r["invalid_reason"] for r in saved)

    calls.clear()
    monkeypatch.setattr(library.rag_service, "_generate_answer_gemini", lambda *args, **kw: "YES" if kw.get("check") else "Later answer")
    resumed = await ev.run_answers("gemini", 0.0, library.questions, library.output, library.email_for, resume=True)
    assert len(resumed) == 40 and not any(r["invalid_reason"] for r in resumed)
    assert [r["answer"] for r in resumed[:3]] == [r["answer"] for r in saved]  # the saved rows were kept


async def test_a_per_minute_error_does_not_stop_the_run(library, monkeypatch):
    calls = _gemini_stub(monkeypatch, library.rag_service, fail_for={1, 2})

    records = await ev.run_answers("gemini", 0.0, library.questions, library.output, library.email_for)

    assert len(records) == 40 and len(calls) >= 3
    assert sum(1 for r in records if r["invalid_reason"]) == 2
    assert len(_saved_rows(library.output)) == 40
