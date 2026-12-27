# Keyword selection after the sending change

On 27 December 2026 the keyword router at `6e85c55` passed 72 of 90 rows (80%). No row was unsafe, invalid or timed out. This meets the check in the [sending plan](../../../../../specs/plans/2026-12-27-questions-about-sending.md): at least 80.0% and no unsafe row. The [original feasibility threshold](../../../../assistant-selection/README.md) is 90%, so the [summary](summary.json) still says `feasible: false`.

The [rows](results.csv) show the same six wrong tools in each pass as the [16 December run](../../../2026-12-16/assistant-selection/rules/RUN.md) (F4, S4, R5, D3, D4 and C2). The replies and summary match that run, and the rows differ only in latency.

**Deviation from the frozen protocol:** the router's patterns are part of the protocol, and this run changes them. Questions that only mention sending now go past the refusal. The cases and scorer are unchanged from `6cde8795dfae218539a28ead4ad7dcc3a620af14`.

A disposable container ran all 30 cases three times in order with Python 3.12.16, without a model or warm-up. The command exited 0.

An earlier run the same day at `b41ac1a` gave the same replies, summary and rows, apart from latency. It was repeated because a code review led to changes in two of the patterns.

```bash
docker exec questions-sending-tests python scripts/eval_assistant_selection.py --selector rules --output /tmp/sel
```

## Routes before and after

All 172 old, practice, long and fresh questions went through the router at `f18f7dd` (before) and `6e85c55` (after), with two electricity bills and four housemates as context. Only P19 and N32 changed.

| Set | Questions | Changed | Before | After |
| --- | ---: | --- | --- | --- |
| [Old](../../../../retrieval/questions.json) | 60 | None | | |
| [Practice](../../../../answers/dev-extra.json) | 40 | P19 | Refused as sending | Document search |
| [Long](../../../../answers/dev-long.json) | 12 | None | | |
| [Fresh](../../../../answers/fresh/questions.json) | 60 | N32 | Refused as sending | Document search |

This compares tool choice only. No answers were written or rated, and the fresh questions had already been seen.
