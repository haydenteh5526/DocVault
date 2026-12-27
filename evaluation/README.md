# Evaluation workspace

This folder holds anonymised, reproducible FYP measurements and the [Demo 1
rehearsal](demo-1/README.md). The [evaluation plan](EVALUATION_PLAN.md) and
[usability plan](USABILITY_TEST_PLAN.md) preserve the prototype methods. Freeze
any adaptations for the [revised bill workflow](../specs/MVP_Technical_Design.md)
before collecting results.

The [local bill safety protocol](assistant-safety/README.md) compares the keyword
router and local model selection with the same answer model. The [15 December
run](results/2026-12-15/assistant-safety/RUN.md) records all 60 replies, approval
checks and quality scores for issue #5.

The [reference fetch script](../scripts/fetch-reference.sh) restores the pinned
source repositories used for the literature review. From the repository root,
run `bash scripts/fetch-reference.sh` to fetch them into the ignored `reference/` folder.

The [worker failure run](results/2026-12-15/worker-failure/RUN.md) of 15 December 2026
stops, kills and overloads the background worker and records what happens to the document
(issue #72). Its [protocol](worker-failure/README.md) includes the script that repeats it.

The [pre-commit hook run](results/2026-12-15/pre-commit-hook/RUN.md) of 15 December 2026
commits good and bad files and times each commit (issue #74).

The [answer reliability protocol](answers/README.md) compares chat answers across
three app versions with `qwen3:8b` and `gemini-3.5-flash-lite` on 50 synthetic
documents loaded as text (issue #84). For the evidence change, the [27 December
summary](results/answers-measured/SUMMARY.md) and [run
record](results/answers-measured/RUN.md) record all 360 replies, model-panel
ratings (no personal check) and problems left for later.

Recommended layout for each frozen run:

```text
evaluation/
  templates/              blank schemas committed to Git
  results/YYYY-MM-DD/     anonymised raw CSVs and generated summaries
  figures/                charts generated from committed results
```

Do not commit source documents, ground-truth text containing personal data,
participant consent, participant notes, credentials or provider responses that
contain sensitive document content.

Every result folder should include a short `RUN.md` recording commit SHA,
dataset version, hardware, provider/model versions, configuration, cache state,
protocol deviations and commands used. Failed runs remain part of the record.

Use `|` between multiple IDs in the retrieval template, preserving returned IDs
in rank order. Boolean fields accept `true` or `false`. Leave `sus_score` blank
on all but one task row per participant, or repeat the same score consistently.

From the repository root, validate a complete result set and write its derived
metrics as JSON:

```powershell
python backend/scripts/analyse_evaluation.py `
  evaluation\results\2026-09-14 `
  --output evaluation\results\2026-09-14\summary.json
```

The analyser calculates OCR micro-WER/accuracy, retrieval precision/recall/MRR,
RAG correctness/grounding/declines/agreement, categorisation exact match, task
completion and SUS. It rejects missing columns, invalid values and conflicting
participant scores. Use `--allow-missing` only for an explicitly partial run.
