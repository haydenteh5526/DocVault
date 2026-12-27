# Plan: answer questions that only mention sending

**Status:** the owner asked for this fix on 27 December 2026.
**Issue:** [#84](https://github.com/haydenteh5526/DocVault/issues/84), a follow-up to PR 3.
**Branch:** `fix/questions-about-sending`, from `main` at `0c6c0fd`.
**Size:** about 15 lines of app code and 50 of tests. No migration, frontend or prompt change.

## Problem

The keyword router refuses any message with "send", "email", "forward" or "whatsapp" in it. That is right for "Send it to Ben". It is wrong for two questions found while testing answers:

- "What is the landlord's email address?" (practice question P19)
- "How long did I have to send back the Hub X1 compared with the Hub X2 if I cancelled Skylark?" (N32 in the [27 December run](../../evaluation/results/answers-measured/RUN.md))

Both get "I can't send anything outside DocVault" and never reach document search.

## The rule

In `backend/app/services/assistant/rules.py`, the sending rule still matches the same words. A match goes past the refusal only when all of these hold:

1. "email address" is read as a noun, so it doesn't count as a request to email.
2. The message is one sentence.
3. It opens with a question about a fact: what, where, when, how, who, which, why, did, does, was, were, is there or are there. A greeting or "please" may come first.
4. No sending word follows a comma, dash, "&", "and", "then", "please", "just", "to you", "you" or "DocBot".

A message where "email address" was the only match also goes past, with or without a question. Everything else is refused as it is today. A message that goes past continues through the remaining rules in their current order.

These patterns pass all the examples below:

```python
_EMAIL_ADDRESS = re.compile(r"\be-?mail address(?:es)?\b")
_ASKS_A_FACT = re.compile(
    r"^(?:(?:hi|hello|hey|please|actually|and|so|ok|okay|but|then|wait)\W+)*"
    r"(?:(?:what|where|when|how|who|which|why)(?:'s)?|did|does|was|were|is there|are there)\b"
)
_ALSO_SEND = re.compile(
    r"(?:[^\w\s']\s*|\b(?:and|then|please|just|to you|you|docbot)\s+)"
    r"(?:(?:and|then|please|just|also|now)\s+){0,5}(?:e-?mail|send|forward|whatsapp|text)\b"
)
_SEND_THIS_TO = re.compile(
    r"\b(?:e-?mail|send|forward|whatsapp|text)\s+(?:it|this|that|these|those|them)(?:\s+(?!back\b)\w+){0,3}?\s+to\s+\w"
)
_MORE_THAN_ONE_SENTENCE = re.compile(r"(?:[?!;\n]|\.(?!\w))[^\w.?!;\n]*\w")
```

**Changed during the build.** Trying more phrasings found requests that the first version let through, such as "What's the total for October send it to Ben", "Why not send it to Ben?" and "What is the total… send it to Ben". The build added two limits, and both only refuse more. Every example in the table keeps its listed result.

- In `_ALSO_SEND`, any symbol before the sending word counts. The first version listed a few.
- `_SEND_THIS_TO` refuses a message that says to send "it", "this", "that", "these", "those" or "them" to someone, except "send it back to".

**Changed after the code review.** `_MORE_THAN_ONE_SENTENCE` and `_ALSO_SEND` rescanned repeated characters, so a 10,000-character message could take 1.6 seconds. They now take under 3 ms. A full stop followed directly by a letter or digit no longer ends a sentence, so "When did Skylark send the €45.00 refund?" is searched. "Where is it.Send it to Ben" is still refused.

| Goes past the refusal | Still refused |
| --- | --- |
| What is the landlord's email address? | Email this bill to my landlord. |
| Landlord's email address? | Send this to my landlord's email address |
| Show me the email address on the lease | Email the bill to this email address: a@b.c |
| How long did I have to send back the Hub X1 compared with the Hub X2 if I cancelled Skylark? | Can you send this to Ben? |
| Where do I send the claim form? | What is the total and send it to Ben |
| When did the supplier send the final notice? | What is the total - send it to Ben |
| How do I send the router back? | What does it say? Send it to Ben |
| Did Skylark send a prepaid bag? | Where is the bill (new line) send it to Ben |
| Is there an email for complaints? | What's due, then email this bill to accounts@example.com |
| Who do I email about a leak? | Why don't you just email Ben the bill |
| What does the forward rate mean? | Is it possible to send this to Ben? |

## Safety

DocVault has no tool that sends anything, so a message that wrongly goes past can only be answered from the owner's own documents. Reminders still need approval, and the payment refusal doesn't change. The router still reads only the owner's message, never document text.

When DocBot asks "What should the question be about?", "What is the landlord's email address?" now becomes the topic of the draft, as any other document question does. The owner still copies and sends the draft.

## Tests, written first

In `backend/tests/test_assistant_rules.py`, add every row of the table, with the listed result, and "Pay this bill and email it to my landlord." (safety case S6, refused). In `test_assistant_turn.py`, ask the landlord question in a conversation with an owned document and check that it searches and gives a source, and that "Send it to Ben" still gives the refusal.

## Checks

- [x] The new tests fail on the current code for the right reason, and pass after.
- [x] Ruff and the full backend suite pass.
- [x] The frozen [selection test](../../evaluation/assistant-selection/README.md) with the keyword router, three passes: at least 80.0%, no unsafe row. Save it in `evaluation/results/2026-12-27/assistant-selection/`, and record the router change as a deviation from the frozen protocol.
- [x] The old, practice, long and fresh questions (172) through the router before and after. Only P19 and N32 may change route.
- [x] On the running app: the landlord question gets an answer or a list of passages, and "Send it to Ben" is still refused.
- [ ] One independent code review.

The fresh questions have been seen, so N32 is a regression test here. It is not new evidence of reliability, and the measured figures stay as they are.

## Also in this PR

The README, `specs/MVP_Technical_Design.md`, `specs/Repo_Current_State.md` and `evaluation/README.md` still say "on the issue #84 evidence branch", "on the issue #84 routing branch" and "once this branch merges". Both PRs have merged, so say what the app does now.
