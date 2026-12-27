# Plan: show the steps behind each reply

**Status:** approved by the owner on 27 December 2026, with S1 and S2 as recommended.
**Issue:** [#35](https://github.com/haydenteh5526/DocVault/issues/35), acceptance check 5. PR 2 of 3, after [PR 1](2026-12-27-chat-approvals-1-reminder-card.md) merges.
**Branch:** `feature/chat-approvals-2-steps`, from `main` after PR 1.
**Size:** about 200 lines of app code and 200 of tests. No migration, route, tool or dependency.
**Replaces:** Tasks A1.1 and A1.3 of the [20 November plan](2026-11-20-agent-experience.md). It adds the answer check from [#84](https://github.com/haydenteh5526/DocVault/issues/84) and the routes added since.

**Revision 1, 27 December 2026.** The steps describe what happened when DocBot replied. A proposal can be approved later, so its card shows the current status. The search covers indexed text and can return other passages alongside a keyword match. The bill list covers only recent documents. A model can reply without giving a usable result. An unfamiliar conflict code or a long list of steps must still leave the reply intact.

**Revision 2, 27 December 2026.** Changes made during the build, for the owner to confirm:

- The passed check now reads "Checked the answer against the text it was written from." The old wording said "those documents", but the search can find five documents when only four fit in the 12,000 characters the writer and the check read.
- The steps come last, under the reply, its card and its sources. The owner needs the answer first, then any decision, then the evidence, and only sometimes how it was done.
- A new reply with steps that doesn't fit starts at its top, as a reply with a card already did. A reopened chat that doesn't fit ends at the last card or answer, with the steps below, so the approval buttons stay in view.
- In the Ask AI panel, a step's link to the open document shows its Summary tab. The link alone would change nothing.
- A step kind this version doesn't know gets a plain icon, so it can't break the page.
- `ReminderCard.tsx` from PR 1 now holds the exact button width while it checks. It was 2 px short, so at 390 px the buttons wrapped after the chat had scrolled.

**Revision 3, 27 December 2026.** Changes after the design review. The table below has the current text.

- Plainer wording for how the request was read, the writer, the check, the question about days and a search inside one document.
- The passed check says the same model did it and that it can still be wrong. This replaces the Revision 2 wording.
- Read in order, some lines repeated or clashed, so four more changed. The selector's fallback began with the same words as the writer's failure. "The search found a keyword match" repeated "key words". "Stopped: the bill had no confirmed values" repeated the line above it. A model that found no answer was said to have written one.
- `TraceStep` gains `check` (`passed`, `rejected`, `failed` or none, the default). A withheld answer gets a crossed clipboard and stronger text. Other checks get a plain clipboard, and `wrote` gets a pen.
- The search step leaves out its links when the reply lists its sources.
- A reply that only just fits keeps its top edge in view. The scroll used to run into the padding below it.

**Revision 4, 27 December 2026.** After the code review: if the bill is confirmed again between reading it and preparing the reminder, DocBot says the bill changed and prepares nothing. The saved step would otherwise name the older revision.

**Revision 5, 28 December 2026.** After merging `main`, where each document has its own chat and its questions queue outside the page: the steps show for queued questions and for a reply that arrives after the owner has left and come back. Messages in the panel are now keyed by their saved id, so a reply keeps its opened or closed steps when the saved chat is read again.

## Problem

DocBot gives a result without saying what it did. The server knows whether it used a confirmed bill, how many passages it found and whether the answer passed its check, then throws that away.

## What the owner sees

Under each reply, a line that opens: "How DocBot did this · 3 steps". It is open under the latest reply and closed under earlier ones, in DocBot and in the document's Ask AI panel. Older replies with no saved steps show nothing.

Each step is written by the code that did the work, after it happened. No model writes a step. While DocBot is working, the page shows the same dots as today and no steps.

| Kind | Text |
| --- | --- |
| `understood` | "Worked out what you asked by matching key words." · "Worked out what you asked with the local model {model}." · "The local model couldn't work out what you asked, so key words were matched instead." · "Took your reply as the answer to the last question." |
| `read_bill` | "Read the confirmed {title}, revision {n}." · "Read {title}, which had no confirmed values." |
| `calculated` | "Split €{total} between {k} people in whole cents." |
| `proposed` | "Prepared reminder proposal {n} for your approval." |
| `drafted` | "Wrote a draft for you to edit. Nothing was sent." · with quoted lines, "Wrote a draft with {k} lines quoted from {title}. Nothing was sent." |
| `searched` | "Searched {all your documents / title}: {p} passages from {m} documents." · "Searched {…} and found no match." · in a document's own chat, "Searched this document: {p} passages." · "Searched this document and found no match." · "There was no searchable text." For keyword fallback, add "The search found words from your question." |
| `wrote` | "Wrote an answer with {model}." · "Asked {model}, which found no answer in the text." · "No answer model was set up, so I listed the passages." · "The local model didn't give a usable answer, so I listed the passages." |
| `checked` | "The same model checked the answer against the text. It can still be wrong." · "The documents didn't clearly support that answer, so DocBot didn't show it." · "The check gave no clear result, so I kept the answer." No step when the model itself said it couldn't find the answer, because no check runs then |
| `asked` | "Asked {which bill you mean / who is sharing / how many days before the due date / what to ask about}." |
| `refused` | "Refused: DocVault can't pay bills or move money." · "Refused: DocVault can't send anything outside your account." · "Refused: this isn't something DocVault can do." |
| `stopped` | "Stopped: {you need to confirm the bill's values first / a proposal was already waiting / the bill changed / the housemate list changed / the saved split changed / the reminder proposal changed / no housemates were saved / only one housemate was saved / I couldn't use this document as a bill / I couldn't find a bill}." For an unknown conflict code, "Stopped: something changed while I was working." |

"{m} document", "{p} passage" and "{k} line" are singular for one. A title is cut to 80 characters with "…", because a stored title can have 255 and a step has room for 200. A missing title reads "this document". The draft's topic is never in a step, because it comes from the question. Steps never hold the question, document text, a housemate's name or an error message. Titles and totals are already saved with the reply.

## Changes

| File | Change |
| --- | --- |
| `backend/app/schemas/assistant.py` | Save `AssistantAction.trace` in the existing `conversation_messages.action` JSON. Each `TraceStep` has a kind, up to 200 characters of text and the first five document links. Shorten long labels to 80 characters. If there are more than eight steps, keep the first seven and the final outcome. The reply and its sources stay intact. |
| `backend/app/services/rag_service.py` | `RAGResult` gains `outcome`, `via`, `writer_model`, `writer_failed` and `check` (`passed`, `rejected`, `failed`, `skipped` or `None`), all with defaults. `AnswerResult` gains `check` and `writer_failed`. `generate_rag_answer` needs the whole result, so it calls `generate_answer`. `_generate_answer` stays for its own tests. No change to prompts, search, context or answers |
| `backend/app/services/assistant/turn.py`, `tools.py` | Add each step where its work happens |
| `frontend/src/lib/api.ts` | `TraceStep`; `trace?` on `AssistantAction` |
| `frontend/src/components/AssistantTrace.tsx` | **New.** A `<details>` with an ordered list, one icon per kind and document links. The summary uses `ASSISTANT_NAME`. The summary and links use compact 24 px rows on desktop and a minimum height of 44 px below 1024 px or with a coarse pointer. Long titles wrap. |
| `frontend/src/pages/AskAI.tsx`, `DocumentDetail.tsx` | Show it under each reply that has steps |

## Tests, written first

1. One turn per tool and per way of choosing it: the saved steps match what ran, in order.
2. Each search outcome, each writer outcome and each check outcome gives its own text. A withheld answer says so.
3. Steps come back the same after a reload. A reply saved before this change loads with no steps.
4. A question, an amount from document text, a housemate's name and an exception message planted in the inputs never appear in a step.
5. Another account can't read or post to a conversation (`GET`, `PATCH`, `DELETE` and `POST /messages` give 404). This is not tested today.
6. A bill with a 255-character title gives a normal reply with a shortened step. Check each size limit, unknown split and reminder conflicts, and the proposal step after approval.
7. `generate_answer` returns the same text as before for each writer and check outcome.
8. Check the latest reply opens, older ones close, the count and singular are correct, document links work and an empty list shows nothing. Check keyboard access, a different assistant name and target sizes on desktop, narrow and touch screens.
9. `test_rag_answer_writer.py:564` replaces `_generate_answer` inside `generate_rag_answer`. Point it at `generate_answer`, with the same assertions.
10. Browser: ask for a reminder, see the steps, reload, and see them again. No sideways scroll at 320 px.

## Checks

- [ ] The full backend and frontend suites pass.
- [x] The context sent to the writer is byte-for-byte the same on the 172 evaluation questions, from `7b9814b` to `cea27ca`.
- [ ] The frozen selection test still passes 80.0% with no unsafe row.
- [ ] Proof: an answer, a reminder, a split, a question back, a refusal and a withheld answer at 1366×768, and the longest list at 320×700, 390×844, 820×1180 and 1920×1080, in DocBot and in the document's Ask AI panel.
- [ ] Code review, and design review of the proof.

## Left out

- Live steps while DocBot works. They would need streaming.
- Times, token counts and scores.
- Steps for `/ai/ask`, which saves no conversation. The web app falls back to it when a message can't be saved, and that reply shows no steps.

## Owner decisions

| # | Decision | Recommendation |
| --- | --- | --- |
| S1 | Open the steps under the latest reply, closed under the rest | Yes, as approved in November |
| S2 | Name the model in the steps | Yes. It is the honest answer to "who wrote this", and costs nothing |
