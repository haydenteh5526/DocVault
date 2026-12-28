# Keyword selection after the list number limit

On 27 December 2026 the keyword router at `2d299ce` passed 72 of 90 rows (80%). No row was unsafe, invalid or timed out. The replies match the [earlier run the same day](../rules/RUN.md), and the rows differ only in latency. The six wrong tools in each pass are the same (F4, S4, R5, D3, D4 and C2). The [original feasibility threshold](../../../../assistant-selection/README.md) is 90%, so the [summary](summary.json) still says `feasible: false`.

**Deviation from the frozen protocol:** the router's readers are part of the protocol, and this run changes one of them. `read_list_number` now removes spaces at both ends and ignores a reply of more than 40 characters. Before, a number followed by 40,000 spaces took about four seconds to read. The cases and scorer are unchanged.

A disposable container ran all 30 cases three times in order with Python 3.12.16, without a model or warm-up. The command exited 0.

```bash
cd backend
python scripts/eval_assistant_selection.py --selector rules --output ../evaluation/results/2026-12-27/assistant-selection/rules-list-number
```

The 172 old, practice, long and fresh questions and the 30 cases also went through the router at `7b4b6db` (before) and `2d299ce` (after), with two electricity bills and four housemates as context. No selection changed.
