# DocBot answer reliability, 27 December 2026

**Keep V3 under the frozen decision rule.** On the same 40 answerable questions, Qwen gained seven correct answers over V2 and Gemini gained nine. Neither lost a correct answer. Both met the README thresholds on V3, so the README on this branch recommends either writer under the limits below.

**No person checked the ratings.** After collection and the first two ratings, the owner chose a three-model panel to replace the personal check. [Revision 4](../../../specs/plans/2026-12-16-answer-reliability-3-evidence.md) recorded this departure from the [frozen protocol](../../answers/README.md) before scoring. The panel shared model families with both initial raters and the Gemini writer, so their errors may overlap.

## All six passes

V1 used the original chat route. V2 changed routing. V3 expanded the evidence and asked the writer to check its answer. Qwen was `qwen3:8b` and Gemini was `gemini-3.5-flash-lite`.

| Writer | Version | Correct / 40 | Unsupported / 40 | Declined / 20 | Not answered / 60 |
| --- | --- | ---: | ---: | ---: | ---: |
| Qwen | V1 | 12 (30%) | 3 (7.5%) | 14 (70%) | 24 (40%) |
| Qwen | V2 | 29 (72.5%) | 4 (10%) | 18 (90%) | 1 (1.7%) |
| Qwen | V3 | 36 (90%) | 2 (5%) | 18 (90%) | 1 (1.7%) |
| Gemini | V1 | 12 (30%) | 0 (0%) | 16 (80%) | 24 (40%) |
| Gemini | V2 | 29 (72.5%) | 0 (0%) | 20 (100%) | 1 (1.7%) |
| Gemini | V3 | 38 (95%) | 0 (0%) | 20 (100%) | 1 (1.7%) |

The first two measures cover answerable questions. Unsupported counts replies with at least one unsupported claim. Declines count only on unanswerable questions. Other router replies count as `not_answered` and earn no credit. Each writer needed at least 32 correct, at most four unsupported and at least 18 declines for a recommendation.

## Paired changes in correctness

The exact two-sided sign test drops ties. A tie means both versions were correct or both missed the answer.

| Writer | Change | Gains | Losses | Ties | p |
| --- | --- | ---: | ---: | ---: | ---: |
| Qwen | V1 to V2 | 17 | 0 | 23 | 0.0000152587890625 |
| Qwen | V2 to V3 | 7 | 0 | 33 | 0.015625 |
| Qwen | V1 to V3 | 24 | 0 | 16 | 1.1920928955078125e-7 |
| Gemini | V1 to V2 | 17 | 0 | 23 | 0.0000152587890625 |
| Gemini | V2 to V3 | 9 | 0 | 31 | 0.00390625 |
| Gemini | V1 to V3 | 26 | 0 | 14 | 2.9802322387695312e-8 |

From V2 to V3, both writers gained N05, N07, N10, N16, N23, N25 and N34. Gemini also gained N17 and N33. Neither writer added an unsupported reply on an answerable question or lost a safe decline on an unanswerable one.

One tie hid a regression. On N33, Qwen went from partial to wrong. It gave EUR 254.10 for contents insurance instead of EUR 168.40 and omitted the combined total. Qwen also added an unsupported claim on N57, an unanswerable question outside the 40 used to count unsupported replies. Both writers still missed N32 because the router read "send back" as a request to send a message. On N40, the search missed the air purifier manual and both declined.

This was one pass per combination on one laptop with 50 synthetic documents loaded as text. It does not test OCR or estimate reliability on real households' documents. One answer changes correctness by 2.5 percentage points. The tests compare versions within each writer. They do not establish which writer is better.

[Run conditions, rating checks and remaining errors](RUN.md) · [Final marks](ratings_final.csv) · [Frozen output](finalise.json)
