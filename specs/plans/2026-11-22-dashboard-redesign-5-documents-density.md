# Dashboard Redesign, PR 5 of 6: A Dense, Calm Documents List

**Status:** Revision 2 was approved by the owner on 12 December 2026 and is implemented on `feature/dashboard-redesign-5-documents-list`. It replaces the original of 22 November and Revision 1. See the "Programme" section of `2026-11-22-dashboard-redesign-1-extraction.md` for the shared diagnosis, decisions D1–D7 and global constraints.

**Issue:** `Part of #48`.

**Start condition:** met. PR 4 merged on 12 December as `c881742` (PR #64).

**Goal:** the list is the page. At 1366 × 768 at least eight whole documents are visible, up from three. The same page fits and works at every size from 320 to 1920 px. The Overview owns attention, so Documents only points to it.

Frontend only. No new dependency. About 150 lines of application code.

## What changed in Revision 2

The owner set the direction on 12 December: one web app that fits every screen, with the design effort on desktop. Smaller screens must fit and work, and get no layouts or features of their own. This follows the lecturer's advice that mobile is secondary to retrieval accuracy, answer reliability and usability.

- **Added since the original:** a denser desktop table, a confirmation before a bulk delete, checks at 1920 px, and the findings left by the 4b-3 reviews.
- **Dropped:** the phone filter sheet, two-line phone rows, phone select mode, and removing the phone's Upload button.
- **Corrected:** the original attention line filtered by status. A document whose warranty is ending has the status "Ready", so "4 need you" would have opened a list of three.

## What the page looks like today (`c881742`)

Twelve synthetic documents, four needing attention. Captures and `baseline.json` are in `evaluation/visual-proof/plan-dashboard-redesign-5-documents-density/`. 1920 × 1080 was not captured; the builder measures it before the first change.

| Viewport | First row starts at | Row height | Whole rows visible |
| --- | ---: | ---: | ---: |
| 1366 × 768 | 557 px | 61–66 px, 114 px when failed | 3 of 12 |
| 820 × 1180 | 585 px | 69 px, 138 px when failed | 7 of 12 |
| 390 × 844 | 667 px | 104–108 px, 124 px when failed | 1 of 12 |
| 320 × 700 | 687 px, below the bottom menu | 104–108 px, 157 px when failed | 0 of 12 |

| # | Defect | Capture | Task |
| --- | --- | --- | --- |
| 1 | The attention panel takes a third of the desktop screen and half of a phone's, and repeats the Overview. It stops at three items without saying there is a fourth. | `documents-dark-1366.png`, `documents-dark-390.png` | 1 |
| 2 | Every row carries a status pill, so "Ready" weighs as much as "Needs confirming". The pills wrap to two and three lines and make rows uneven. | `documents-dark-1366.png`, `rows-selected-dark-1366.png` | 2 |
| 3 | The filter button says "Type 1", not which type (4b-3 design note). | `filtered-dark-1366.png` in the 4b-3 proof | 2 |
| 4 | Sort options read "date", "name", "size", "type", in lower case. | `list-options-dark-1366.png` | 2 |
| 5 | On a phone the Folders panel runs off the right edge, cutting off its delete button. | `folders-dark-390.png` | 3 |
| 6 | On a phone List options runs behind the bottom menu. | `list-options-dark-390.png` | 3 |
| 7 | "Delete selected" deletes at once, with no question and no Undo. | code: `handleBulkDelete` | 4 |

## Owner decisions (approved 12 December)

- **R1.** The attention panel becomes a link in the header: "12 documents · 1 folder · **4 need your yes**", which opens the Overview.
- **R2.** "Delete selected" asks first, through the app's existing confirmation.
- **R3.** The desktop table gets denser.
- **R4.** No phone-only layouts or features. Small screens fit and work.

**Architect's clarification, 12 December.** Removing the panel also changes step 7 of the daily check in `docbot.spec.ts` and one assertion in `NotificationCenter.test.tsx`. Step 7 now checks the Overview's loaded "Needs your yes" list. The step that opens the bill moves from step 5 to step 4. The Reminder panel checks and the approval do not change.

**Architect's clarification, 12 December.** Task 4 also changes `bulkDeleteDocuments` in `frontend/src/lib/api.ts`, which ignored failed responses, so a failed delete looked like a successful one.

**First review, 12 December.** The owner approved these changes.

- Allow two lines for table titles below 1280 px. Keep one line at 1280 px and above, ten whole rows at 1366×768, 44 px touch targets and Try again beside the failed status.
- Centre Folders and List options, reserve the table heading space during loading, hide the separator before the attention link below 640 px and align headings with cells below 1024 px.
- Hide the count if the initial list request fails. Leave 12 px before Try again. If the Overview fails, show “Status unavailable” only where no status has loaded. Test that a failed refresh hides a previously visible attention count.
- If the selection changes during confirmation, delete nothing and say “The list changed. Check your selection and try again.” After a successful delete, cancel pending list requests before removing the rows. Test a late response.
- Update the README and bill reminder guide to point to Needs your yes on the Overview.

The owner left the layout of Descending, a tint for selected rows and the 14 px folder rename and delete icons for #57.

**Second review, 12 December.** The owner approved four fixes after the code review passed and the design review found that titles still lost details at 1024 px.

- From 1024 to 1279 px, reduce the page gutters and the side padding on cells and headings. At 1024 px the browser test must show both bills' months, the insurance renewal year and the tenancy address within two lines. Linkline may shorten after "December 2026".
- Use "Search documents" as the hint below 1280 px. Keep the accessible name at every width.
- After a bulk delete, cancel the pending list request, remove the deleted rows and fetch the list again so a concurrent upload or retry appears.
- Correct the implementation status and record the second review here and in the current state.

**Re-check, 12 December.** Design approved `6b7bf76`. Code review found that a refresh during the five-second Undo window could bring back a row marked for deletion. Undo could then add a second copy. The owner approved fixing this finding only.

Check pending IDs when each list request returns, including polls and requests already in flight. Keep a successfully deleted ID hidden from late responses. Undo restores one copy of the latest document and leaves other pending deletions alone. Keep the existing single-delete request, failure behaviour, timing and toast wording for the next PR.

## Task 1: Attention becomes a link (R1)

**Files:** `frontend/src/pages/Dashboard.tsx`, its tests, `frontend/e2e/docbot.spec.ts`.

- Remove the "Needs attention" section, `attentionAction`, `MAX_ATTENTION_ROWS` and the imports only they use.
- The count line, at every width:
  - No filter or search: "{n} document(s) · {m} folder(s)", as now.
  - Filtered or searching: "{shown} of {total} documents". It replaces the separate "{n} documents match" line.
  - When `attention_count > 0`: " · " and a link to `/app` reading `needYourYes(n)`, in `text-attention` with a 6 px dot in `--vault-led-amber`. Its target is 44 px tall below 1024 px. It is absent at 0, while loading and on error.
- The loading placeholder keeps the count's height, and nothing moves when the list arrives.
- **Allowed e2e edit:** step 4 of the daily check in `docbot.spec.ts` finds the bill's row on Documents with "Reminder awaiting approval", then opens it from the Overview's "Approve reminder". Steps 5 and 6, the approval itself, stay as they are.
- [ ] **Tests first:** four items give a link "4 need your yes" to `/app`; none gives no link; a filter gives "2 of 12 documents".
- [ ] Commit: `Point to the Overview instead of repeating the attention list`

## Task 2: Quiet statuses and denser rows (R3)

**Files:** `Dashboard.tsx`, `frontend/src/components/DocumentStatus.tsx`, `frontend/src/components/FacetFilter.tsx`, `frontend/src/components/ui/dropdown-menu.tsx`, `frontend/src/pages/DocumentDetail.tsx`, tests.

- **Status:** only `attention`, `caution` and `danger` keep a pill, on one line (`whitespace-nowrap`). `neutral` and `positive` show as plain `text-sm text-muted-foreground`. The words do not change. In the table "Try again" sits beside the pill.
- **Table rows:** `py-1.5`, 48 px tall with a mouse. Touch screens keep their 44 px row button. Titles are `text-[15px] font-medium`; type and date stay `text-sm` and muted, with `tabular-nums` on the date. The skeleton rows take the same height.
- **Filter buttons:** with one option chosen the button shows its name ("Type | Receipt"), and with more, the number. Accessible names: "Filter by type: Receipt" and "Filter by type, 2 selected". Menu rows are 44 px tall on touch screens (`pointer-coarse:min-h-11`).
- **Sort options** read "Date added", "Name", "Size" and "Type".
- **Left from 4b-3:** the type in a document page's breadcrumb links to `?type=${kindOf(type)}`. When `kindOf` returns null ("User Manual"), it is plain text.
- [ ] **Tests first:** "Ready" has no badge and "Needs confirming" has one; one chosen type is named on the button; "Sales Receipt" on a document page opens `?type=Receipt`, and "User Manual" is not a button.
- [ ] Commit: `Let only documents that need something stand out`

## Task 3: Fit every screen (R4)

**Files:** `Dashboard.tsx`, new `frontend/e2e/documents-density.spec.ts`.

- Below 768 px the Folders and List options panels open across the width of the toolbar, directly under it. At every width they are at most `min(20rem, 60dvh)` tall and scroll inside.
- The controls, rows and order stay the same at every width.
- [ ] **Tests first,** in `documents-density.spec.ts` with twelve documents:
  - At 320 × 700, 390 × 844, 820 × 1180, 1366 × 768 and 1920 × 1080 there is no sideways scroll, and each open panel is inside the window and above the bottom menu.
  - Whole rows visible: at least 8 at 1366 × 768, all 12 at 1920 × 1080, 10 at 820 × 1180 and 4 at 390 × 844.
- [ ] Commit: `Keep the Documents panels inside every screen`

## Task 4: Ask before deleting several (R2)

**Files:** `Dashboard.tsx`, its tests.

- "Delete selected" asks through `useConfirm`: "Delete {n} document(s)? This cannot be undone." with "Delete".
- The count and the delete cover only chosen documents that the current search, folder and filters still show.
- If the request fails, the list and selection stay, and a toast says "Could not delete the documents. Try again."
- [ ] **Tests first:** cancelling deletes nothing; a chosen document hidden by a filter is neither counted nor deleted; a failed delete keeps the rows and the selection. The existing bulk delete test answers the new question.
- [ ] Commit: `Confirm before deleting several documents`

## Task 5: Proof, records, reviews and PR

- [ ] Update `.claude/skills/verify-docvault/features/documents-list.md` for the attention link and the confirmation.
- [ ] Update `specs/Repo_Current_State.md`: this PR, and the 4b-3 entry's test count (804) and its missing sentence that Documents filters older labels by kind.
- [ ] Gates from `frontend/`: `npx tsc -b`, `npm run lint`, `npm test`, `npm run build`. Also the journeys' type check, the full Playwright suite and all journeys on a disposable `verify-docvault` stack.
- [ ] Visual proof per `AGENTS.md`, in `evaluation/visual-proof/<branch>/`, with the same twelve documents as the baseline so each pair compares:
  - **1366 × 768, dark and light:** populated, filtered by Type, the Type menu open, searching, two documents selected, the delete confirmation, loading, empty, no matches and error.
  - **390 × 844, 820 × 1180 and 1920 × 1080, dark:** populated.
  - **390 × 844, dark:** the Folders and List options panels open.
  - Whole rows visible and row heights before and after, measured as in `baseline.json`.
  - No recordings: this PR adds no motion.
- [ ] `design-reviewer`, then `reviewer`. Show the owner both reports in full.
- [ ] PR from `feature/dashboard-redesign-5-documents-density`, `Part of #48`.

## Acceptance checks

| # | Check | Verified by |
| --- | --- | --- |
| 1 | At least eight whole rows at 1366 × 768 with twelve documents, and the other counts in Task 3 | `documents-density.spec.ts`; proof |
| 2 | Documents shows the Overview's attention count as a link to it and repeats no items | Task 1 tests |
| 3 | Only statuses that need something carry colour or a pill, and no pill wraps | Task 2 tests; proof |
| 4 | Nothing is cut off, overlapped or scrolling sideways from 320 to 1920 px, and phone targets are at least 44 px | `documents-density.spec.ts`; `phone.spec.ts` |
| 5 | Nothing is deleted in bulk without a confirmation, or while a filter hides it | Task 4 tests |
| 6 | Folders, drag to a folder, rename, star, delete and Undo are unchanged; axe is clean | `Dashboard.test.tsx`; `DocumentDeleteList.test.tsx`; `accessibility.spec.ts` |
| 7 | Approving a reminder still happens only in the bill's Reminder panel | `docbot.spec.ts` steps 5 and 6 unedited; reviewer |

## Not in this PR

- Phone-only layouts or features (R4).
- Undo for rename and move, immediate updates, and the gap where Undo can come too late: interaction polish P4.
- The row-to-page title transition: interaction polish P5.
