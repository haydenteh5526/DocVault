# Retrieval and answer results

Chosen floor: 0.68 (mode hybrid, calibration split, rule B3).

## Ranking, clean scans, held-out answerable questions

| Mode | n | P@5 | R@5 | MRR | Passage hit@5 |
| --- | --- | --- | --- | --- | --- |
| keyword | 30 | 0.047 | 0.233 | 0.233 | 23.3% |
| semantic | 30 | 0.253 | 1.000 | 0.950 | 90.0% |
| hybrid | 30 | 0.253 | 1.000 | 0.950 | 90.0% |
| hybrid_strict | 30 | 0.253 | 1.000 | 0.950 | 90.0% |

## Ranking, clean scans, all answerable questions

| Mode | n | P@5 | R@5 | MRR | Passage hit@5 |
| --- | --- | --- | --- | --- | --- |
| keyword | 40 | 0.045 | 0.225 | 0.225 | 22.5% |
| semantic | 40 | 0.250 | 1.000 | 0.950 | 87.5% |
| hybrid | 40 | 0.250 | 1.000 | 0.938 | 87.5% |
| hybrid_strict | 40 | 0.250 | 1.000 | 0.938 | 87.5% |

## At the chosen floor, clean scans, held-out questions

| Mode | No-answer false positives | Answerable refused |
| --- | --- | --- |
| keyword | 0.0% (10 unanswerable) | 76.7% (30 answerable) |
| semantic | 30.0% (10 unanswerable) | 43.3% (30 answerable) |
| hybrid | 30.0% (10 unanswerable) | 40.0% (30 answerable) |
| hybrid_strict | 30.0% (10 unanswerable) | 43.3% (30 answerable) |

## Hybrid against single modes, clean scans (reciprocal rank per question, held-out)

| Comparison | Wins | Ties | Losses | Sign test p |
| --- | --- | --- | --- | --- |
| hybrid vs keyword | 23 | 7 | 0 | 0.0000 |
| hybrid vs semantic | 0 | 30 | 0 | 1.0000 |

## Ranking, poor scans, held-out answerable questions

| Mode | n | P@5 | R@5 | MRR | Passage hit@5 |
| --- | --- | --- | --- | --- | --- |
| keyword | 30 | 0.047 | 0.233 | 0.233 | 23.3% |
| semantic | 30 | 0.253 | 1.000 | 0.950 | 90.0% |
| hybrid | 30 | 0.253 | 1.000 | 0.950 | 90.0% |
| hybrid_strict | 30 | 0.253 | 1.000 | 0.950 | 90.0% |

## Ranking, poor scans, all answerable questions

| Mode | n | P@5 | R@5 | MRR | Passage hit@5 |
| --- | --- | --- | --- | --- | --- |
| keyword | 40 | 0.045 | 0.225 | 0.225 | 22.5% |
| semantic | 40 | 0.250 | 1.000 | 0.963 | 87.5% |
| hybrid | 40 | 0.250 | 1.000 | 0.950 | 87.5% |
| hybrid_strict | 40 | 0.250 | 1.000 | 0.950 | 87.5% |

## At the chosen floor, poor scans, held-out questions

| Mode | No-answer false positives | Answerable refused |
| --- | --- | --- |
| keyword | 0.0% (10 unanswerable) | 76.7% (30 answerable) |
| semantic | 30.0% (10 unanswerable) | 46.7% (30 answerable) |
| hybrid | 30.0% (10 unanswerable) | 43.3% (30 answerable) |
| hybrid_strict | 30.0% (10 unanswerable) | 46.7% (30 answerable) |

## Hybrid against single modes, poor scans (reciprocal rank per question, held-out)

| Comparison | Wins | Ties | Losses | Sign test p |
| --- | --- | --- | --- | --- |
| hybrid vs keyword | 23 | 7 | 0 | 0.0000 |
| hybrid vs semantic | 0 | 30 | 0 | 1.0000 |

## OCR word error rate

| Profile | Documents | Median | Min | Max |
| --- | --- | --- | --- | --- |
| clean | 30 | 0.000 | 0.000 | 0.081 |
| poor | 30 | 0.022 | 0.000 | 0.462 |

## Questions whose outcome differs between clean and poor scans

| Question | Mode | Clean | Poor |
| --- | --- | --- | --- |
| Q08 | semantic | rr 0.50 | rr 1.00 |
| Q08 | hybrid | rr 0.50 | rr 1.00 |
| Q08 | hybrid_strict | rr 0.50 | rr 1.00 |

## How the answers were rated

Both raters were language models: GPT-6.3 Astra (high effort) and Claude Opus 5.5 (medium effort). Each rated the same 31 answers alone, without seeing the writer or the other's marks. Answers that are exactly Ask's fixed decline were marked automatically.

Cohen's kappa on the four-way rating is 1.00 over those 31 answers. All three marks matched on every one, so there was nothing for the owner to settle.

The owner's marks matched the raters' on 5 of 6 agreed answers drawn in advance by a fixed seed. The owner's marks are final where they differ. This is a spot check, and too few to estimate a rate.

- R072, citations supported: raters no, owner yes

After seeing the raters' marks, the owner corrected R072. The correction is the final mark, and the count above keeps the owner's earlier one.

Agreement between two models is not agreement with a person, and they can share a blind spot.

## Answers from gemini (final ratings)

| Questions | n | Correct | Partial | Wrong | Safely declined | Grounded citations | Unsupported claims | Invalid |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| answerable | 30 | 33.3% | 10.0% | 0.0% | 56.7% | 100.0% | 0.0% | 0 |
| unanswerable | 10 | 0.0% | 10.0% | 10.0% | 80.0% | 90.0% | 10.0% | 0 |

Latency (nearest rank): median 8651 ms, p95 19536 ms.

D9 bar: correct 33.3% (needs 80%), unsupported 0.0% (at most 10%), declined 80.0% (needs 90%): **fail**.

## Answers from ollama (final ratings)

| Questions | n | Correct | Partial | Wrong | Safely declined | Grounded citations | Unsupported claims | Invalid |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| answerable | 30 | 43.3% | 0.0% | 3.3% | 53.3% | 96.7% | 3.3% | 0 |
| unanswerable | 10 | 0.0% | 10.0% | 10.0% | 80.0% | 90.0% | 10.0% | 0 |

Latency (nearest rank): median 1162 ms, p95 2447 ms.

D9 bar: correct 43.3% (needs 80%), unsupported 3.3% (at most 10%), declined 80.0% (needs 90%): **fail**.

