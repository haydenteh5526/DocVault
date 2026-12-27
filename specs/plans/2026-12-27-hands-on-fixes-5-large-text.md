# Hands-on fixes 5: large text, recent searches and small fixes

Part A of the last batch from the hands-on test of 27 December 2026. Part B (the chat page) follows once the chat PRs are merged, so this plan leaves `AskAI.tsx`, `DocumentChat` and the reminder card alone, apart from the one import in Task 2.

Base: `fix/search-box` at `4738593` (PR #92). Merge `main` once that lands. No migration, route or dependency. Frontend only.

## Problems

1. **Recent searches are shared between accounts.** `Search.tsx` keeps them under one browser key, `docvault-recent-searches`, so the next person to sign in on the same browser sees the last person's searches.
2. **Pages go blank or fall below the sidebar with large browser text.** The scripts switch layout at `1024px`, while Tailwind's `lg:` is `64rem`, which grows with the browser's font size. At 150% on a 1366 px screen the scripts choose desktop and the styles choose phone.
3. **Labels overlap on phones at 200% text**, because the two phone bars have fixed heights.
4. **The bell's times are wrong.** Server times have no offset and are read as local time.
5. **The bell doesn't close on Escape.**
6. **"Expires in 1 days" and "in 0 days"** on Warranties.
7. **"Check now" says "nothing new"** while reminders wait right below it.
8. **Overview doesn't say that a waiting reminder's date has passed.** The bill page does.
9. **Activity's approval cards touch, and each has two links to the same bill.**
10. **A toast covers Overview's content.**
11. **Some phone controls are under 44 px.**

## Tasks

### 1. Recent searches belong to one account

- New `frontend/src/lib/recentSearches.ts`: `readRecentSearches(accountId: string | null): string[]`, `addRecentSearch(accountId, query): string[]` (trimmed, newest first, no repeats, five at most) and `clearRecentSearches(accountId)`. Key: `docvault-recent-searches:<accountId>`. Without an account nothing is read or saved. Bad or non-array JSON reads as an empty list, and only strings are kept. A storage failure never breaks the search.
- The old shared key is deleted when the app starts, and its contents are never shown, because they may belong to someone else.
- `logout()` in `auth.tsx` clears the list of the account signing out.
- `Search.tsx` shows the list of the account signed in now, including after another tab switches account. A search that finishes after a switch is not added to either list.

### 2. One breakpoint, in rem

- `useMediaQuery.ts` exports `DESKTOP = '(min-width: 64rem)'`, `PHONE = 'not all and (min-width: 64rem)'` and the wide query DocBot uses, `(min-width: 80rem)`. `App.tsx`, `AppNav.tsx`, `AgentHeader.tsx` and `AskAI.tsx` import them. `index.css` and `phone.css` use the same rem values (`64rem`, and `40rem` for `640px`).
- At the default font size nothing changes at any width. With larger text, a screen that is too narrow for the desktop layout gets the phone layout as a whole.
- Revision 1 includes the Documents search hint in the shared wide query. Guard 1023, 1024, 1279 and 1280 px in scripts and styles throughout `src`. Guard 639 and 640 px only in `phone.css` and `index.css`. Public sign-in and landing artwork has its own dimensions and no script switches the app layout there.

### 3. The phone bars at 200% text

At 320 and 390 px with a 32 px browser font: no label overlaps, is cut off or runs off the screen, and the page never scrolls sideways. Let the bars grow with the text (heights in rem with today's pixel heights as the minimum) and keep `--phone-navbar-height` and `--phone-tabbar-height` true, since the page padding and toasts use them. If the four tab labels still can't fit, limit the tab label's size to what fits, because its icon and accessible name carry it too. No visible change at the default size.

Revision 1 also covers wrapping the Settings tabs. At 200% the scope is the app layout switch and bars. On small phones the bill page can hide the detail tabs, the DocBot message box can wrap one letter per line and sign-in clips on the right. These need separate work.

### 4. The bell

- `dates.ts` gets `parseTimestamp(value: string): Date`, with the rule `formatTimestamp` already has: no offset means UTC. The bell's two lists and `formatTimestamp` use it. Search `src` for other server timestamps read with `new Date(...)` and move those too. Date-only values stay as they are.
- On desktop, Escape closes the bell's panel and returns focus to the bell button.

### 5. Wording

| Where | Now | New |
| --- | --- | --- |
| Warranties, last day | Expires in 0 days | Expires today |
| Warranties, one day left | Expires in 1 days | Expires in 1 day |
| Check now, nothing proposed | DocBot checked your bills: nothing new. | DocBot checked your bills: no new reminders. |
| Overview, waiting reminder whose date has passed | remind 9 Nov | remind 9 Nov · date has passed |

"Date has passed" uses the attention colour and the same comparison with today as `ReminderDetails.tsx`. A reminder for today has not passed.

### 6. Activity

- Cards in a section are 12 px apart.
- Each approval card has one link, "Review in bill", to the bill's Reminder section. "Open bill to see its status" goes.
- Links in Activity have a 44 px touch area on phones, without overlapping a neighbour's.

### 7. Toasts on Overview

First reproduce it at 1366×768 and 390×844 with enough on Overview to fill the screen. Revision 1 limits the fix to phones. Desktop already scrolls clear. Give the scrolling page enough space at its end for the toast's height, so everything can be scrolled clear of it. Don't move the toast or change how long it stays.

### 8. Touch targets on phones

Measure the area that responds to a finger, not only the visible box: `phone.css` already gives links an invisible 44 px area. Revision 1 covers chat links, warranty titles and the "Extracted Text" summary. Overview activity chips and search result titles already respond across 44 px. There is no "Household options" summary in this version. Neighbouring areas must not overlap. Don't make desktop rows taller.

## Tests first

- Recent searches: two accounts, sign-out, an account switch in another tab, a search finishing after a switch, the old shared key, broken JSON, storage that throws.
- Breakpoints: the guard; the shell and navigation agree on either side of the query.
- `parseTimestamp` with no offset, `Z` and `+01:00`; the bell's age for a file uploaded a minute ago with the clock at UTC+8 and in Irish summer time.
- Escape closes the bell and returns focus.
- Each row of the wording table, with yesterday, today and tomorrow for the reminder.
- One link per approval card, to the right place.

## Proof

Folder `evaluation/visual-proof/fix-large-text/`, from the `verify-docvault` stack:

- Default text: Overview (with a passed reminder and a toast), Search with recent searches, Warranties, DocBot with Activity, and the bell, at 1366×768, plus one of each at 390×844, 820×1180 and 1920×1080. Compare with the base commit: only the listed changes may differ.
- Large text, set as the browser's own default font size (a Chromium launch or profile setting) and not by CSS on the page, since CSS doesn't affect media queries: Overview, Documents, a bill, DocBot, Search and Settings at 1366×768 with 150%, at 1920×1080 with 200%, and at 390×844 and 320×700 with 200%.
- A small table of measured touch areas before and after.

## Revision 2

1. Use shared 48rem and 75rem queries for the Documents table and the bill preview. Update the mocks and guard 767/768 and 1199/1200 px under the same rules as the other app breakpoints.
2. Count warranty days by calendar date in Europe/Dublin for the list, status and label. Test the evening before expiry, 00:30 on the last day and the next day in July, and winter.
3. Compare pending reminder dates with the same Irish date on Overview, the bill and the reminder card. Test from Singapore.
4. Check Tailwind min and max pixel variants in the breakpoint guard too.
5. Offset Back by a fixed 8 px. Check the other phone bar controls at 200% text.
6. Cap Overview on wide phone layouts at the desktop maximum of 1152 px. Keep the default layout unchanged from 320 to 1920 px.
7. Capture the overdue reminder in light mode and compare Documents at 820×1180 and a bill at 1366×768 before and after the query fix at 200%. Inventory fixed text sizes for later work.

After PR #94 merges, keep the startup cleanup and clear the departing account's searches after ending the session and removing the token. Key Search by session ID and check the page session before dispatch and after success or failure. Test a late response after the same account signs out and back in.

### Revision 2 verification

On the branch at `f586000`, headless Chromium with a 32 px browser default showed stacked rows at 820×1180. At 1366×768 the bill review had 1238 px instead of 294 px. The full 44 px Back button fit at 320 and 390 px, and Overview stopped at 1152 px on the 1920 px phone layout. At 16 px, the five breakpoint pairs, Overview width and Back offset matched the original layout at all 1601 whole widths from 320 to 1920 px.

The before and after screenshots and the light-theme overdue reminder are in `evaluation/visual-proof/fix-large-text/round2/`. The reminder summary and source still use 15 px and 13 px text. The inventory in `evaluation/visual-proof/fix-large-text/fixed-text.txt` counts 73 declarations across 22 files, including two with pixel limits.

## Out of scope

The chat page (sources label, focus after a reply, the question dropped on the dev server, chat menu, draft box, upload button), length limits, the mobile app, a content security policy, and any redesign.
