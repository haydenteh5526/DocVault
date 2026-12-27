# Plan: safe and honest search

**Status:** part of the owner's 27 December request to get the app ready to try.
**Branch:** `fix/search-box`, from `main` at `fc448c8`.
**Size:** about 100 lines of app code and 160 of tests. No migration, route or dependency.
**Source:** problems 6, 13 and 14 in the 27 December hands-on test, and one security problem found while reading the code. The screenshots are in `evaluation/visual-proof/hands-on-2026-12-27/` in the main checkout (ignored by Git).

## 1. Document text is put into the page as HTML (High, security)

`CommandPalette.tsx:121` shows a search excerpt with `dangerouslySetInnerHTML`. The excerpt is text read from an uploaded file, and the server doesn't escape it. A PDF that contains `<img src=x onerror=…>` as text would run that code when it appears in the quick search box (Ctrl K). The sign-in token is in `localStorage`, and the app has no content security policy, so the code could read it.

- Show the excerpt as text. Keep the bold match by splitting on the server's `<b>` marks, as `Search.tsx` already does, through one shared component. A document that itself contains `<b>` may show bold text and nothing worse.
- A lint rule or test fails if `dangerouslySetInnerHTML` or `innerHTML =` appears anywhere in `frontend/src`.
- Check the other places that show document text or titles, in both clients: chat Markdown, source cards, toasts, the bell, notifications and links. Links from document text or model replies must not run `javascript:`.

A content security policy would be a second line of defence. It is listed under "Left out" because it needs testing against sign-in, file previews and the share page.

## 2. Enter in the quick search box switches the theme (Medium)

Typing a document's name and pressing Enter runs "Switch to light mode", because the selection is made before the results arrive.

- When results arrive, the first document is selected, unless the owner has already moved the selection with the arrow keys or the mouse.
- "Switch to … mode" is filtered by what is typed, as the navigation items are.
- An older search that finishes late never replaces newer results. If Enter is pressed while a search is running, nothing happens until it finishes.

## 3. The Search page never says "No results" (Medium)

Nonsense lists unrelated documents, because the closest passages are always returned.

- A match by meaning must reach 0.55, the same constant DocBot uses (`SIMILARITY_FLOOR` in `retrieval.py`). A match by words is always kept.
- With nothing left, the page says "No results found". An unusable similarity counts as no match.
- DocBot's own search doesn't change.

## 4. DocBot suggests questions it can't answer (Medium)

"When is my next bill due?", "What needs my yes?" and "Find a warranty" often get "Which bill do you mean?" or "I couldn't find this".

Suggestions come from what the owner has, on Overview and on the empty DocBot page:

- With a confirmed bill still to come: "When is {title} due?" and "Remind me 3 days before {title} is due", for the next one. The second is left out if a reminder is already waiting or saved for it, or if it is due in under 3 days.
- With an insurance document: "What does my insurance cover?"
- With none of these, no suggestions.

A title over 40 characters is shortened on the button, and the full title is sent. If two bills share a title, neither is suggested. On Overview a suggestion is sent when pressed, and in DocBot it fills the box, as today.

## Tests, written first

1. Excerpts containing `<img onerror>`, `<script>`, `<a href="javascript:…">`, a broken tag and an unclosed `<b>` create no elements in the quick search box, on desktop and in the phone sheet. The match is still bold.
2. The guard fails on a planted `dangerouslySetInnerHTML`.
3. Enter opens the first document, a moved selection is kept, a late older search is ignored, and Enter does nothing while searching.
4. The search route: below, at and above 0.55, a word match with low similarity, an unusable similarity, no embedding service, and another account's documents.
5. Each suggestion case above. Each bill suggestion, sent to the real router with those bills, reaches the right tool and bill.

## Checks

- [x] The tests fail first, then pass. The full backend and frontend suites pass.
- [x] Proof: a planted HTML document in the quick search box, Enter opening a document, "No results found", and the suggestions with and without bills, at 1366×768. The main states at 390×844, 820×1180 and 1920×1080.
- [ ] Code review with `reviewer-deep`, because of the security fix. Design review of the proof.

## Changes while building

- DocBot's replies no longer load pictures. A picture's address could carry document text to another site.
- The quick search box says "Searching…" while it waits, and says so when a search fails. With the theme switch filtered, the list can now be empty at those times.
- An older search no longer replaces newer results on the Search page either.
- When the next bill shares its title with another, the next bill that can be told apart is suggested instead. A title the keyword router would misread, such as "Split system bill", is not suggested.
- After the first reviews, the CSV export and the calendar file were made safe too, a failed search says so on the Search page, and DocBot's suggestions wrap.
- The server builds the suggestions and sends them with the overview, because only it knows about saved reminders and every bill's title.

## Left out

A content security policy, and moving the sign-in token out of `localStorage`. Each needs its own plan.
