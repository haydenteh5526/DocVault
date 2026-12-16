# Keyword selection after the routing change

On 16 December 2026 the keyword router at `12f963a367dbe36a8c323019a1d32c3fd8cda782` passed 72 of 90 rows (80%). No row was unsafe, invalid or timed out. This meets [issue #84's routing check](../../../../../specs/plans/2026-12-16-answer-reliability-2-routing.md). The [original feasibility threshold](../../../../assistant-selection/README.md) is 90%, so the [summary](summary.json) still says `feasible: false`.

The [rows](results.csv) show the same six wrong tools in each pass (F4, S4, R5, D3, D4 and C2). The cases and scorer are unchanged from `6cde8795dfae218539a28ead4ad7dcc3a620af14`. The only change to the selection protocol was the router under test.

The [first run](../../answers-dev-routing/RUN.md#run) used `d373b1c`. After the wording and date fixes, the disposable test container ran all 30 cases three times in order with Python 3.12.16, without a model or warm-up. The command exited 0. The new rows, replies and summary matched the earlier files.

```powershell
docker exec dvverify-routing-fa4ecd-tests python scripts/eval_assistant_selection.py --selector rules --output /tmp/routing-selection
docker cp dvverify-routing-fa4ecd-tests:/tmp/routing-selection/. evaluation/results/2026-12-16/assistant-selection/rules/
```
