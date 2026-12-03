# Interaction Polish: Five High-Traffic Interactions

**Status:** approved by the owner on 3 December 2026, with PO1–PO4 as recommended and the composer-height exception. Nothing in it is implemented. It turns the polish brief agreed on 1 December into five small PRs, P1–P5. This file is the programme: shared rules, owner decisions, sequence and each PR's scope and checks. Each PR gets its own task-level plan (`2026-12-03-interaction-polish-<n>-<name>.md`, about 250 lines) written when it is next, so decisions made here and lessons from the PR before it carry forward.

**Issue:** #57, "Interaction polish: five high-traffic interactions". Each PR is `Part of #57`; P5 closes it.

**Goal:** DocVault feels premium through restraint: a few high-traffic interactions that respond at once, move from where things were, and never hold the owner up. The bar is the quality of Muse, Grok and T3 Code (immediate, calm, continuous), never their layouts or branding.

**Not in scope:** new features beyond what each PR names, backend streaming, new dependencies, landing-page motion, and the two pre-existing follow-ups (white first frame on a dark cold load; "View original bill" crowded against the tab strip), which get their own issues.

## What the code does today (main at `7bb7acd`)

| # | Finding | Where |
| --- | --- | --- |
| F1 | DocBot replies are not streamed. Both model calls send `"stream": False`, and `sendMessage` returns the user's and DocBot's messages in one JSON body, so no words "arrive" one by one. | `backend/app/services/assistant/model.py:101`, `backend/app/services/rag_service.py:309`, `frontend/src/lib/api.ts:967` |
| F2 | The thread scrolls to the bottom on every change to `messages` or `loading`, even while the owner has scrolled up to read. | `pages/AskAI.tsx:127-129` |
| F3 | The composer's height is set in an effect after each keystroke, so it jumps a line at a time. "+" is a link to Upload. There are no chips. The backend already accepts `document_id` on a message, with an owner check. | `AskAI.tsx:131-138`, `AskAI.tsx:423`, `backend/app/routers/conversations.py:268-272` |
| F4 | The command palette appears with no entrance. Document results are replaced by an empty list while each new search runs. | `components/CommandPalette.tsx` |
| F5 | Rename, star and move by drag wait for the server before the list changes. Delete is optimistic with Undo, but the Undo toast lives 6 s while the delete is sent at 5 s, so Undo between 5 and 6 s restores a row that is already gone. A failed delete gives no message, and Undo re-adds the row at the end of the list. | `pages/Dashboard.tsx:185-202`, `:270-307`, `components/Toast.tsx:50` |
| F6 | Page changes cross-fade the whole page (180 ms). There are no shared elements; only the phone's top bar and bottom menu have transition names. | `lib/useTransitionNavigate.ts`, `index.css`, `components/phone/phone.css:71-77` |
| F7 | From PR 7a's reviews: the bottom-menu tab press (0.98) is too faint to feel (design L7), and the document page's summary card sits too far below its tab strip. | `components/phone/TabBar.tsx`, `pages/DocumentDetail.tsx` |

## Shared rules (every PR)

- **Tokens only:** `--ease-out-soft`, `--ease-spring`, `--dur-fast` (120 ms), `--dur-base` (200 ms) and `--dur-slow` (340 ms) from `index.css`. No new easing or duration values without a plan change.
- **Transform and opacity only.** One exception, approved with this plan: the composer's height in P2 (one element, at most 160 px, 120 ms). The View Transition group in P5 keeps the browser's default size animation, which runs on snapshots and does not lay out the page.
- **Reduced motion:** every animation sits inside `@media (prefers-reduced-motion: no-preference)` or behind `useReducedMotion()`. Under reduced motion the end state appears at once and nothing is skipped or hidden.
- **Low-end Android:** no per-word or per-letter elements, at most about 20 elements animating at once, no animation on scroll, no `filter` or `backdrop-filter` animation.
- **No new dependency:** `package.json` and the lockfile do not change. CSS, the View Transitions API and the Web Animations API (built in) only.
- **Honest motion:** nothing pretends work is happening that is not, and nothing delays reading or acting. Text and controls are in the DOM, readable and usable from the first frame.
- **Proof:** recordings at 390 × 844 of every animated flow, with timestamped frame strips; screenshots at 1366 × 768 and 390 × 844 of each key state, plus one under reduced motion; the design reviewer's full report; all under `evaluation/visual-proof/<branch>/`. The `cssRules.test.ts` guard grows with each PR: new keyframes animate only `transform` and `opacity`, and every new animation is inside the reduced-motion query.

## Owner decisions (approved 3 December as recommended)

- **PO1. DocBot's replies (F1).** Recommended (a): when the reply arrives, its blocks (paragraphs, list items, the sources row, any approval card) fade in and rise 4 px in order, 40 ms apart, capped so the whole reply is in place within 360 ms. The full text is in the DOM from the first frame and announced once. No backend change. (b) Real streaming over server-sent events through the assistant's tool loop: rejected, because it touches tool calls, the approval binding, citations and the grounding checks, adds backend and e2e risk, and the lecturer ranks answer reliability first. (c) Word-by-word fade: rejected, because it slows reading and puts hundreds of animated elements on a low-end phone.
- **PO2. Attachment chips (P2).** Recommended (a): one chip that scopes a question to one of the owner's documents, using the existing `document_id`. "+" opens a small menu: "Ask about a document" and "Upload a document". The chip reads "About {title}" with a remove button, and stays on the composer for this conversation until removed (not kept across a reload). This also serves retrieval accuracy: scoped questions search one document. (b) Uploading files into the chat: rejected (a new backend flow). (c) No chips: drop the item.
- **PO3. Undo for rename and move (P4).** Recommended: yes. Their success toasts get Undo, which sends the reverse request. Delete keeps its Undo, with the window equal to the toast's life (6 s), so F5's gap closes.
- **PO4. Sequence.** Recommended: PR 7b first, because P1–P3 share DocBot's page, the toasts, the bottom menu and the palette with it. Then P1, P2 and P3 run one at a time alongside 4b and PR 5, whose files do not overlap (Overview and Documents). P4 and P5 follow PR 5, because PR 5 rebuilds the document rows they animate. Given the break from 19 December, P4 and P5 most likely land in January, after the retrieval work the lecturer ranks first.

## P1: DocBot's replies and scroll

**Files:** `pages/AskAI.tsx`, new `lib/useFollowScroll.ts`, `components/vault/vault.css`, tests. About 180 lines.

- **Follow the latest, until the owner scrolls up.** The thread follows new content only while its bottom is within 80 px of view. Scrolling up stops following. While not following, new content shows a "Latest" pill (arrow-down icon) centred above the composer; it fades in (`--dur-fast`), and pressing it scrolls smoothly to the bottom and resumes following. Sending a message always resumes following.
- **Reply entrance (PO1).** Per PO1 (a). The writing dots from 7b fade out (`--dur-fast`) as the first block fades in.
- **Tests:** following stops after a scroll up and resumes on send or "Latest"; the pill appears only when not following and something new arrived; the reply's full text is present on the first render; no entrance classes under reduced motion.

## P2: The composer

**Files:** `pages/AskAI.tsx`, `components/CommandPalette.tsx` (a document-picking mode), `components/vault/vault.css`, tests. About 220 lines.

- **Growth:** the field grows with its content to 160 px, then scrolls. Height eases over `--dur-fast` (the one exception). Where `field-sizing: content` exists it sizes the field; elsewhere the current effect stays as the fallback.
- **Send:** the field clears at once; the Send icon lifts 3 px and fades, then returns (`--dur-fast`); the owner's message enters from the composer (rises 12 px, fades in, `--dur-base`, `--ease-out-soft`).
- **Chip (PO2):** "+" opens a menu with "Ask about a document" and "Upload a document". "Ask about a document" opens the palette in a picking mode titled "Ask about a document", with the placeholder "Search your documents", that returns a document instead of opening it. The chip "About {title}" sits above the field; its remove button is labelled "Stop asking about {title}". Each message sent while the chip is present carries its `document_id`.
- **Tests:** growth stops at 160 px; with the chip, `sendMessage` gets the document's id, and without it, none; the menu and picker work by keyboard; the chip enters and leaves with no motion under reduced motion.

## P3: The palette, the tab press and the summary card

**Files:** `components/CommandPalette.tsx`, `components/phone/TabBar.tsx`, `components/phone/phone.css`, `pages/DocumentDetail.tsx`, tests. About 120 lines.

- **Palette (desktop; on phones it is 7b's sheet):** the dim fades in over `--dur-fast`; the panel scales from 0.96 and fades in on `--ease-spring` over `--dur-base`; closing is `--dur-fast` on `--ease-out-soft`, without spring. Page and action items filter on every keystroke as now. While a document search runs, the previous results stay, dimmed to 60%, until the new ones replace them, instead of an empty list.
- **Tab press (L7):** the pressed tab's icon and label scale to 0.92 and spring back on release. The marker slide is unchanged.
- **Summary card:** the gap under the document page's tab strip matches the page's section rhythm. The P3 plan pins the exact value from 7a's design report.
- **Tests:** stale results stay visible while a search runs; open and close classes are absent under reduced motion; the tab's pressed scale is 0.92.

## P4: Optimistic document actions

**Files:** `pages/Dashboard.tsx`, new `lib/optimisticDocuments.ts`, `pages/Dashboard.test.tsx`, an e2e case. About 220 lines.

- Rename, star and move apply to the list at once. On failure each rolls back to the old value and shows an error toast: "Could not rename the document. Try again.", "Could not star the document. Try again.", "Could not move the document. Try again."
- Rename and move success toasts carry Undo (PO3), which sends the reverse request and rolls back the same way if that fails.
- Delete: the row fades out and the list closes up; the delete is sent when the Undo toast ends (6 s), not before. Undo, or a failed delete, puts the row back where it was, not at the end. A failed delete shows "Could not delete "{title}". It's back in your list."
- Bulk delete and folder actions stay as they are.
- **Tests:** for each action a failed request rolls back; Undo sends the reverse request; Undo at 5.5 s means no delete is ever sent; a failed delete restores the row at its old position. One e2e case routes a failing rename and checks the rollback.

## P5: From a row into its document

**Files:** `lib/useTransitionNavigate.ts`, `pages/Dashboard.tsx` (row titles), `pages/DocumentDetail.tsx`, `index.css`, tests. About 150 lines.

- Opening a document from its row morphs the row's title into the page's title (and its file icon into the page's icon) inside the existing page transition. The hook gives the pressed row's title `view-transition-name: doc-title` just before the transition and removes it when the transition finishes; the document page's title holds the same name while mounted. Going back reverses it for the same document's row, if that row is in view.
- The morph runs over `--dur-slow` on `--ease-out-soft`; the rest of the page keeps the 180 ms cross-fade. Only one element holds each name at a time.
- Browsers without the API and reduced motion navigate as today.
- **Tests:** the name is set on the pressed row only and cleared after the transition; without `startViewTransition` navigation still works; the e2e suite passes unchanged.

## Acceptance checks (for the new issue)

1. DocBot's thread follows new replies until the owner scrolls up, offers "Latest", and each reply enters in place without delaying reading (P1).
2. The composer grows smoothly, animates sending, and can scope a question to one document with a removable chip (P2).
3. The palette opens with a spring and keeps results visible while searching; bottom-menu presses are clearly felt; the summary card sits under the document tabs (P3).
4. Rename, star, move and delete respond at once, offer Undo where agreed, and roll back with a clear message on failure (P4).
5. Opening a document from its row carries the title into the page (P5).
6. Every motion uses the shared tokens, animates only transform and opacity (except the composer's height), and stops under reduced motion; no dependency is added; each PR carries recordings, frame strips and a design-reviewer pass.
