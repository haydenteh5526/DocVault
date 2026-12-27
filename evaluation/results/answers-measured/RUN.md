# Answer reliability through chat, 27 December 2026

The [measured results](SUMMARY.md) support keeping V3 under the [decision rule](../../answers/README.md) for [issue #84](https://github.com/haydenteh5526/DocVault/issues/84). We collected 360 replies in one session on the same laptop. A model panel replaced the planned personal check. No person checked the ratings.

## Frozen versions

| Version | App commit | SHA-256 of the loaded Python app |
| --- | --- | --- |
| V1 | `8a1fb1a76ec86d08e6fd0fdae4325ad978efe11d` | `3f216e36122a20275ad503ea0447d2747fa2aa00cf3e30f8d7bd5b7e02e84cd0` |
| V2 | `877b81d9a554483e2000f1841534aaa2b72fc85e` | `ffe9091a45b9e1a730d20b2d2a61f4522ab1e2e0670b13e8136f81ca34f2a595` |
| V3 | `2064201fda59f05b8d984b7d3cd6ff2e975f292e` | `b9827f5db753a71687a57f37e0029a50cf27d849debdc46f641cca7fabc3a83d` |

Only the routing work changed the app between V1 and V2. The changes in `assistant/rules.py` and `assistant/tools.py` route questions beyond one bill to search, handle an open document outside the bill list, and keep payment questions and ordinal dates with the right bill. Between V2 and V3 only `rag_service.py` changed.

All three used the same read-only export of V1's scripts, protocol, original library and fresh set. Before the first pass, I checked the three app fingerprints against Git and verified the loaded files against V1. SHA-256 values below use LF line endings.

| File | SHA-256 |
| --- | --- |
| `eval_answers.py` | `e208324184806ac2a575b07731ee0c3a52eb414aeddd6b0b8781c24bc7ea5365` |
| `eval_retrieval.py` | `339ede288e7beb127a291ec38fa741ac33b4c5a324743c94ea3ee4f535e70f6a` |
| Protocol | `a0c5981241854363993193a5e2224950e74b32a9ffac5c9b8fed125cf568364d` |

## Run conditions

We used a separate Docker Compose project, `dvmeasure84-2712`, in place of the protocol's `dvbench`. It used the cached development API image `dvbench-api:latest` (image ID `sha256:c517d4d77b9338e3d83e04c4df24f4144fbfadbe9764d79dcfec3f47a4685588`), an empty PostgreSQL database at migration 021 and a read-only model cache. Windows stayed awake through a temporary execution request. The power plan stayed unchanged. After collection I released the wake request and removed the disposable stack and its volumes.

I checked that the shared results folder was empty. The frozen ingest loaded synthetic text directly. The account `answers-eval@example.invalid` held exactly D01 to D50, once each, before every pass. Each turn started with no history or selected document. The keyword router, hybrid search, 0.55 floor and local `nomic-embed-text` embeddings (`0a109f422b47`) stayed fixed. Both writers used temperature zero. The local writer was `qwen3:8b` (`500a1f067a9f`). The hosted writer was `gemini-3.5-flash-lite` on the free tier. Additional spend was EUR 0.

## Attempts

Times are UTC on 27 December, from [the frozen script's attempt log](attempts.jsonl). The [request counter](gemini-calls.jsonl) counted each outbound Gemini generation request before sending it, including any internal retries. It would stop before request 241. Only the Gemini processes received the API key, by environment variable name.

| App | Writer | Start | End | Rows | Invalid | Question retries | Gemini requests |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| V1 | Local | 02:45:16 | 02:46:45 | 60 | 0 | 0 | 0 |
| V2 | Local | 02:46:50 | 02:48:25 | 60 | 0 | 0 | 0 |
| V3 | Local | 02:48:30 | 02:50:04 | 60 | 0 | 0 | 0 |
| V1 | Gemini | 02:50:09 | 02:55:43 | 60 | 0 | 0 | 31 |
| V2 | Gemini | 02:55:58 | 03:01:42 | 60 | 0 | 0 | 54 |
| V3 | Gemini | 03:01:57 | 03:13:06 | 60 | 0 | 0 | 92 |
| Total | | | | 360 | 0 | 0 | 177 |

Each pass finished on its first attempt. No question needed a retry or a resume. We made no hosted test call. The counter records requests, including any transport retries through the client, without recording the key, questions or replies.

Across the 54 V3 questions that reached each writer (excluding the router refusal on N32 and five retrieval-floor declines), median writer time was 1,691.5 ms (1.69 s, nearest-rank p95 3,002 ms) for `qwen3:8b` and 1,582 ms (1.58 s, nearest-rank p95 1,953 ms) for `gemini-3.5-flash-lite`. This is writer time (generation and the support check), not full chat response time.

## Commands and handoff

I exported each commit's `backend/app` with `git archive`. Each version had its own backend working directory, with V1's `backend/scripts`, `evaluation/answers` and `evaluation/retrieval` mounted alongside it. All versions wrote to this one results folder. The API container used `ALLOW_EVAL_SEED=true`, `EMBEDDING_PROVIDER=ollama`, a local Ollama URL and an empty `ASSISTANT_MODEL`.

The commands below show the arguments passed to the unchanged script. The wrapper ran the script in the same Python process as the request counter. For each pass, VERSION and SHA came from the table above. The local passes set `ANSWER_MODEL=qwen3:8b`. Hosted passes set `GEMINI_MODEL=gemini-3.5-flash-lite`. As approved in [Stage 2](../../../specs/plans/2026-12-16-answer-reliability-3-evidence.md), PACE was five seconds for V1 and V2 and ten for V3 because the answer check can make a second call.

```text
python scripts/eval_answers.py ingest --fresh
python scripts/eval_answers.py ask --fresh --measured-run --version VERSION --app-commit SHA --writer ollama
python scripts/eval_answers.py ask --fresh --measured-run --version VERSION --app-commit SHA --writer gemini --pace-seconds PACE
python scripts/eval_answers.py sheet
```

The frozen sheet command ran only after all six passes had 60 unique rows and no outstanding retry. It grouped identical replies with the same question and sources, then shuffled the 201 items with seed 20261120. The private mapping has 360 rows.

## Rating procedure and protocol departure

**No person checked the ratings.** The [frozen protocol](../../answers/README.md) called for the owner to rate disagreements and a sample of agreements. After the first two raters finished, the owner chose a three-model panel instead. [Revision 4](../../../specs/plans/2026-12-16-answer-reliability-3-evidence.md) fixed the panel rule at `1bec4f75687172e6d23bcba11cf0cbd599fe1f8c`, after collection and before scoring by version.

The [sheet](rating_sheet.csv) and [mapping](rating_key.csv) stayed separate and outside Git while rating was in progress. They are now part of this record. The script assigned 133 fixed declines and 52 other router replies automatically. The remaining 175 replies formed 147 distinct items to rate.

Each rater worked in a fresh session outside the repository. Each brief contained the guide, questions, expected answers, replies, source references and full cited documents. The raters had instructions to read only their brief. No technical control enforced that restriction. The Architect checked all five activity logs and reported that each rater read only its brief apart from its own output and temporary drafts.

| Round | Rater and effort | Returned marks |
| --- | --- | --- |
| Initial | GPT-6.3 Astra, high | [147 items](ratings_rater1.csv) |
| Initial | Claude Opus 5.5, medium | [147 items](ratings_rater2.csv) |
| Panel | GPT-6.3 Astra, high | [18 items](panel_rater1.csv) |
| Panel | Claude Opus 5.6, medium | [18 items](panel_rater2.csv) |
| Panel | Gemini 4 Neon, extra high | [18 items](panel_rater3.csv) |

The original SHA-256 hashes are `c85f002f60464837693fcf3bac885e5e57448c57cdb40814c251f127a21f9520` for the [initial brief](initial-brief.md) and `bd9aaf35db7c376de8e26ebac85866f457fcef68772c8cc20499af516e54020f` for the [panel brief](panel-brief.md). The [local Git attributes](.gitattributes) preserve the original line endings in the evidence.

The first pair agreed on the rating, citation support and unsupported claims for 141 of 147 items. The [panel sheet](owner_sheet.csv) mixed the six disagreements with 12 agreements drawn using seed 20261212. The panel saw neither the earlier marks nor the reason for the sample. Each mark needed a majority. All six disagreements were resolved, with no three-way split. The panel matched all three marks on all 12 sampled agreements. The trigger for checking the other 129 was three differences, so the initial agreements stood.

The panel's majority marks are in [ratings_owner.csv](ratings_owner.csv) because the frozen script expects that filename. The file contains no personal ratings. The first pair and panel share the Astra and Opus model families. The panel also includes a Gemini model from the same family as the hosted writer. Correlated mistakes can survive a majority vote.

## Scoring and independent checks

From `backend/`, I ran the following commands in order with the unchanged V1 script. The second ran once, after the first reproduced the supplied 18-item sheet byte for byte (SHA-256 `b64bacd838d9e12e753549d62e009124bf00915e82b1eecacdaf60bb3eced468`).

```text
python scripts/eval_answers.py owner
python scripts/eval_answers.py finalise
```

I saved the [full JSON output](finalise.json) and checked every [final row](ratings_final.csv) against its automatic mark, initial agreement or panel majority. I independently recounted all six passes from the CSV using the question file's 40 answerable and 20 unanswerable IDs. For each pair of versions I counted changes in correctness by question, dropped ties and doubled the smaller exact binomial tail, capped at one. All six counts and sign tests matched the script. The [summary](SUMMARY.md) gives the full tables.

The independent decision was also **keep V3**. Qwen went from 29 to 36 correct, four to two unsupported replies and 18 to 18 declines. Gemini went from 29 to 38 correct, zero to zero unsupported replies and 20 to 20 declines. Neither lost a correct answer or a safe decline on an unanswerable question. Both met the V3 recommendation thresholds. The README on this branch now notes that either writer meets the bar under the limits above, without changing default settings.

### Fact check and remaining errors

I ran `score_facts` on all 360 replies. For this check, `pass` corresponds to `correct`, `fail` to `wrong` or `partial`, `declined` to `safely_declined`, and `not_answered` to itself. This checks the answer rating only. It cannot check citation support or detect every unsupported claim.

There was one disagreement, **Qwen V3, N17, R096**. The reply correctly said to leave the used cartridge at home, so it passed the phrase check. It also told the customer to leave out replacement cartridges and mesh sleeves. The guarantee excludes those consumables from cover but gives no such return instruction. All five raters marked the reply partial, with an unsupported claim and insufficient citation support. No marks changed.

Other cases explain what the aggregate counts miss.

- **N33** fell from partial to wrong for Qwen. V2 gave only the travel premium. V3 gave EUR 254.10 for contents cover instead of EUR 168.40. It still omitted the EUR 255.15 total. Both replies counted as misses.
- **N32 and N40** remained misses for both writers. On N32 the router matched "send" in a question about returning equipment and refused an external action. On N40 the retrieved documents omitted the air purifier manual, D32. Both writers declined.
- **N57 and N59** were unanswerable. Qwen failed to decline on both in V2 and V3. On N57, V3 added April to September bin lifts and reported 17 for January to March. The unsupported mark changed from no to yes. On N59, V3 described a network lead when asked about the mains lead. That statement was supported but answered the wrong question. The unsupported mark changed from yes to no. Neither item is in the 40-question unsupported-claim denominator.

## PR 3 review

The owner left one Low finding for after the test. Editing or restoring text through a direct API call leaves the stored chunks unchanged. If section breaks move, the writer can receive the same charge twice. The measured library used the original text and its matching chunks throughout.

## Known problems left for later

These five issues remain open for later work and were not changed for PR 3:

- On N32, the keyword router treated "send back" in a question about returning equipment as an external sending action, so both writers missed it.
- On N40, hybrid search missed the air purifier manual (D32), so both writers declined.
- Editing or restoring a document's text does not rebuild its stored chunks, so section starts can shift and send a charge twice on a long document. Only direct API calls reach this path, because neither the web app nor the mobile app exposes those actions, and re-reading the document clears it. The owner left this for later after the review of `2064201`.
- "What is the landlord's email address?" is refused by the keyword router as a request to send an email.
- Source cards still quote only the retrieved passage, so an answer can use a line below the one quoted on the card.
