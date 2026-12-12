# Dashboard Redesign, PR 5 of 6: A Dense, Calm Documents List

**Status:** the original was approved by the owner on 22 November 2026. **Revision 1 (12 December) replaces it and awaits approval**, with owner decisions R1 to R4 below. Nothing is implemented. Shared diagnosis, decisions D1–D7 and global constraints: see `2026-11-22-dashboard-redesign-1-extraction.md`, section "Programme".

**Issue:** `Part of #48`.

**Start condition:** met. PR 4 merged on 12 December as `c881742` (PR #64).

**Goal:** the list is the page. At 390 × 844 at least nine whole documents are visible (one today), and at 1366 × 768 at least eight (three today). Search and filters fit on one row on a phone. The Overview owns attention, so Documents only points to it.

Frontend only. No new dependency. About 270 lines of application code. If the build passes 320, stop after Task 3, open that as PR 5a and continue with Tasks 4 and 5 as PR 5b.

## Why a revision

- PR 7 set the phone direction after this plan was written: phones keep the desktop design, and menus open in the shared `Sheet`.
- The Overview now lists every attention item with its action, and the bell and DocBot's menu item show the same count.
- The original attention line filtered by status. A document whose warranty is ending has the status "Ready", so "4 need you" would have opened a list of three.
- The 4b-3 reviews left two low findings and two design notes for this PR.

## What the page looks like today (`c881742`)

Twelve synthetic documents, four needing attention. Captures and `baseline.json` are in `evaluation/visual-proof/plan-dashboard-redesign-5-documents-density/`.

| Viewport | First row starts at | Row height | Whole rows visible |
| --- | ---: | ---: | ---: |
| 1366 × 768 | 557 px | 61–66 px, 114 px when failed | 3 of 12 |
| 820 × 1180 | 585 px | 69 px, 138 px when failed | 7 of 12 |
| 390 × 844 | 667 px | 104–108 px, 124 px when failed | 1 of 12 |
| 320 × 700 | 687 px, below the bottom menu | 104–108 px, 157 px when failed | 0 of 12 |

| # | Defect | Capture |
| --- | --- | --- |
| 1 | The attention panel takes half of a phone screen and repeats the Overview. It also stops at three items without saying there is a fourth. | `documents-dark-390.png`, `documents-dark-1366.png` |
| 2 | The phone's Upload button repeats the Upload tab and costs a row of its own. | `documents-dark-390.png` |
| 3 | Filters wrap to two rows on a phone. The Folders panel runs off the right edge, cutting off its delete button, and List options opens behind the bottom menu. | `folders-dark-390.png`, `list-options-dark-390.png` |
| 4 | Every row carries a status pill, so "Ready" weighs as much as "Needs confirming". On desktop the pills wrap to two and three lines and make rows uneven. | `documents-dark-1366.png`, `rows-selected-dark-1366.png` |
| 5 | Selecting on a phone puts the selection bar at the top of the list, out of sight once you have scrolled. | `rows-selected-dark-390.png` |
| 6 | The filter button says "Type 1", not which type (4b-3 design note). | `filtered-dark-1366.png` in the 4b-3 proof |
| 7 | Sort options read "date", "name", "size", "type", in lower case. | `list-options-dark-1366.png` |

## Owner decisions

- **R1. Attention becomes a link in the header.** Recommended: "12 documents · **4 need your yes**", where the second part links to `/app`. It uses the Overview's own words and count, and costs no height. Replaces the original line that filtered the list.
- **R2. Phones lose the header's Upload button.** Recommended: yes, because the bottom menu's Upload tab is always on screen. Desktop keeps it.
- **R3. "Delete selected" asks first.** Recommended: yes. It deletes at once and has no Undo, and denser rows make a wrong tap easier. It uses the app's existing confirmation.
- **R4. Desktop gets denser too.** Recommended: yes. The original left the desktop table alone, but it shows only three documents.

## Breakpoints

- **Stacked rows, the filter sheet and select mode:** below 768 px, the page's existing `wide` query.
- **Table and inline filters:** from 768 px.
- **No Upload button in the header:** below 1024 px (`usePhone`), where the bottom menu shows.

## Task 1: The header and attention (R1, R2)

**Files:** `frontend/src/pages/Dashboard.tsx`, its tests, `frontend/e2e/docbot.spec.ts`.

- Remove the "Needs attention" section, `attentionAction`, `MAX_ATTENTION_ROWS` and the imports only they use.
- The count line, at every width:
  - No filter or search: "{n} document(s) · {m} folder(s)". On phones the folder count is dropped.
  - Filtered or searching: "{shown} of {total} documents".
  - In a folder on a phone, the folder's name comes first: "Rented house · 3 documents". The `h1` already names it on desktop.
  - When `attention_count > 0`: " · " and a link to `/app` reading `needYourYes(n)`, in `text-attention` with a 6 px dot in `--vault-led-amber`. Its target is 44 px tall on phones. It is absent at 0, while loading and on error.
- Keep the search's own "{n} documents match" line off phones, since the count line now says it.
- Upload shows from 1024 px only. Page padding on phones becomes `pt-3`, and the gap under the header 8 px.
- The loading placeholder keeps the count's height, and the skeleton rows take the new row heights, so nothing moves when the list arrives.
- **Allowed e2e edit:** step 4 of the daily check in `docbot.spec.ts` finds the bill's row on Documents with "Reminder awaiting approval", then opens it from the Overview's "Approve reminder". Steps 5 and 6, the approval itself, stay as they are.
- [ ] **Tests first:** four items give a link "4 need your yes" to `/app`; none gives no link; a filter gives "2 of 12 documents"; "Upload" is absent at 390 px and present once at 1366 px.
- [ ] Commit: `Point to the Overview instead of repeating the attention list`

## Task 2: Quiet statuses and denser rows (R4)

**Files:** `Dashboard.tsx`, `frontend/src/components/DocumentStatus.tsx`, `frontend/src/components/FacetFilter.tsx`, `frontend/src/components/ui/dropdown-menu.tsx`, `frontend/src/pages/DocumentDetail.tsx`, tests.

- **Status:** only `attention`, `caution` and `danger` keep a pill, on one line (`whitespace-nowrap`). `neutral` and `positive` show as plain `text-sm text-muted-foreground`. The words do not change. "Try again" sits beside the pill.
- **Desktop rows:** `py-1.5`, 48 px tall. Titles are `text-[15px] font-medium`; type and date stay `text-sm` and muted, with `tabular-nums` on the date.
- **Filter buttons:** with one option chosen the button shows its name ("Type | Receipt"), and with more, the number. Accessible names: "Filter by type: Receipt" and "Filter by type, 2 selected". Menu rows are 44 px tall on touch screens (`pointer-coarse:min-h-11`).
- **Sort options** read "Date added", "Name", "Size" and "Type".
- **Left from 4b-3:** the type in a document page's breadcrumb links to `?type=${kindOf(type)}`. When `kindOf` returns null ("User Manual"), it is plain text.
- [ ] **Tests first:** "Ready" has no badge and "Needs confirming" has one; one chosen type is named on the button; "Sales Receipt" on a document page opens `?type=Receipt`, and "User Manual" is not a button.
- [ ] Commit: `Let only documents that need something stand out`

## Task 3: Two-line rows on phones

**Files:** `Dashboard.tsx`, its tests, new `frontend/e2e/documents-density.spec.ts`.

- Below 768 px each list row is two lines and 56 px tall, divided by hairlines:
  - **Line 1:** the star if starred, then the title on one line, truncated, `text-[15px] font-medium`.
  - **Line 2,** `text-[13px] text-muted-foreground`, on one line: the type, " · ", then one fact:
    - an `attention`, `caution` or `danger` status, or "Reading the text": a 6 px dot and the label, in that tone
    - otherwise a confirmed bill's "€72.16 due 21 Dec", `tabular-nums`, with the year only when it is not this year
    - otherwise the date added, "9 Dec 2026"
  - An unconfirmed amount never shows here: its row says "Needs confirming".
  - A matching excerpt adds a third line while searching.
- The title link is at least 44 px tall and covers both lines, and its accessible name stays the title alone. Line 2 sits over it with `pointer-events-none` and is tied to it with `aria-describedby`.
- "Try again" ends line 2 on failed rows, with its own 44 px target above the link.
- The "…" button stays at the right, vertically centred. Grid view is unchanged.
- [ ] **Tests first:** rows read "Bill · €72.16 due 21 Dec", "Bill · Needs confirming" and "Receipt · 5 Dec 2026"; the link's name is the title. In `documents-density.spec.ts`, with twelve documents, at least nine whole rows at 390 × 844, seven at 320 × 700 and eight at 1366 × 768, and no sideways scroll.
- [ ] Commit: `Show two-line document rows on phones`

## Task 4: One filter row on phones

**Files:** `Dashboard.tsx`, new `frontend/src/components/DocumentFilterSheet.tsx` and its test, `frontend/src/components/phone/Sheet.tsx`.

- Below 768 px the toolbar is one 44 px row: search, then a "Filters" button (`SlidersHorizontal`, "Filters", and a badge with the number of active filters). Its accessible name is "Filters" or "Filters, {n} active". Status, Type, Folders and List options are not shown inline.
- The active count is chosen statuses + chosen types + 1 for a folder + 1 for a file type.
- `DocumentFilterSheet` uses `Sheet` with `detent="large"` and `label="Filters"`, and stays mounted. Every choice applies at once to the same state the desktop controls use. Sections, top to bottom:
  - **Status** and **Type:** `phone-row` labels with checkboxes and counts, the same options as the desktop menus.
  - **Folder:** radio rows, "All Documents" then each folder, and a "New folder" row that closes the sheet and opens the page's existing form. Renaming and deleting folders stay on desktop.
  - **Sort by** (Date added, Name, Size, Type), **Order** (Ascending, Descending), **File type** (All files, PDF, Image) and **View** (List, Grid): radio groups drawn as wrapping 44 px chips.
- `Sheet` gains an optional `footer?: ReactNode`, below its scrolling body and clear of the body's fade and the bottom safe area. The footer holds "Clear all", disabled at 0 active, and a primary "Show {n} documents", which closes the sheet. "Clear all" resets exactly what the active count counts; search, sort and view stay.
- [ ] **Tests first:** at 390 px the two controls share one top edge; the sheet's Status and Type give the same rows as the desktop menus; "Show 2 documents" follows the filters; "Clear all" keeps the sort; Escape closes the sheet and returns focus to "Filters"; a `Sheet` without a footer is unchanged.
- [ ] Commit: `Fit the phone's search and filters on one row`

## Task 5: Select on demand on phones (R3)

**Files:** `Dashboard.tsx`, its tests.

- Below 768 px checkboxes are hidden until "Select" is pressed, a text button at the right of the header row, absent when the list is empty.
- While selecting, the header row is replaced, at the same height, by "{n} selected", "Delete selected" (disabled at 0) and "Done". It is `sticky top-0` on `bg-background`, so it stays in view. The page's heading stays for screen readers.
- The whole row is the checkbox's label: tapping anywhere toggles it and opens nothing. The "…" button and "Try again" are hidden. Checkboxes fade in over `--dur-fast`, with no motion under reduced motion.
- "Done", Escape and a finished delete leave select mode and clear the selection. Focus returns to "Select".
- From 768 px the checkbox column and selection bar stay as they are.
- **At every width:** the count and "Delete selected" cover only chosen documents that the current search, folder and filters still show. "Delete selected" asks through `useConfirm`: "Delete {n} document(s)? This cannot be undone." with "Delete". If the request fails, the list and selection stay, and a toast says "Could not delete the documents. Try again."
- [ ] **Tests first:** no checkbox at 390 px until "Select"; a row tap toggles and does not navigate; cancelling deletes nothing; a chosen document hidden by a filter is neither counted nor deleted; a failed delete keeps the rows.
- [ ] Commit: `Select documents on demand on phones and confirm before deleting`

## Task 6: Proof, records, reviews and PR

- [ ] Update `.claude/skills/verify-docvault/features/documents-list.md` and the documents journey for the new controls.
- [ ] Update `specs/Repo_Current_State.md`: this PR, and the 4b-3 entry's test count (804) and its missing sentence that Documents filters older labels by kind.
- [ ] Gates from `frontend/`: `npx tsc -b`, `npm run lint`, `npm test`, `npm run build`. Also the journeys' type check, the full Playwright suite and all journeys on a disposable `verify-docvault` stack.
- [ ] Visual proof per `AGENTS.md`, in `evaluation/visual-proof/<branch>/`, with the same twelve documents as the baseline so each pair compares:
  - **1366 × 768 and 390 × 844, dark and light:** populated, filtered by Type, searching, in a folder, loading, empty, no matches and error.
  - **390 × 844, dark and light:** the filter sheet at its top and its end, select mode with none and two chosen, and the delete confirmation.
  - **1366 × 768, dark and light:** the Type menu open and two documents selected.
  - **320 × 700 and 820 × 1180, dark:** populated.
  - **Recordings at 390 × 844 with frame strips:** the filter sheet opening, filtering and closing; entering and leaving select mode; the same under reduced motion.
  - Whole rows visible and row heights before and after, measured as in `baseline.json`.
- [ ] `design-reviewer`, then `reviewer`. Show the owner both reports in full.
- [ ] PR from `feature/dashboard-redesign-5-documents-density`, `Part of #48`.

## Acceptance checks

| # | Check | Verified by |
| --- | --- | --- |
| 1 | With twelve documents, at least nine whole rows at 390 × 844, seven at 320 × 700 and eight at 1366 × 768 | `documents-density.spec.ts`; proof |
| 2 | Phone search and filters fit on one row, and the sheet filters exactly as the desktop menus do | Task 4 tests |
| 3 | Documents shows the Overview's attention count as a link to it and repeats no items | Task 1 tests |
| 4 | Only statuses that need something carry colour or a pill, and no pill wraps | Task 2 tests; proof |
| 5 | Nothing is deleted in bulk without a confirmation, or while a filter hides it | Task 5 tests |
| 6 | Every phone target is at least 44 px, with no sideways scroll at 320 and 390 px, and axe is clean | `phone.spec.ts`; `accessibility.spec.ts`; `documents-density.spec.ts` |
| 7 | Desktop folders, drag to a folder, rename, star, delete and Undo are unchanged | `Dashboard.test.tsx`; `DocumentDeleteList.test.tsx` |
| 8 | Approving a reminder still happens only in the bill's Reminder panel | `docbot.spec.ts` steps 5 and 6 unedited; reviewer |

## Not in this PR

- Undo for rename and move, immediate updates, and the gap where Undo can come too late: interaction polish P4.
- The row-to-page title transition: interaction polish P5.
- Renaming or deleting folders, and moving a document to a folder, on phones.
