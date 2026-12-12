# Dashboard Redesign, PR 4 of 6: The Overview Becomes `/app`, DocBot Moves to `/app/ask`

**Status:** approved by the owner on 22 November 2026, including adjustment 4 (action targets, the return path and the calm state). **Revision 1 (22 November):** the "Inside the Vault" visual direction, the agent header with a vault brief, the command bar at the top, "Needs your yes" approval strips, the weekly ledger, the right rail and the revised calm and empty states. **Revision 2 (1 December):** split into 4a and 4b, and `/app` stays the DocBot page until 4b. **Revision 3 (1 December):** DocBot's mascot comes back inside `/app`, replacing D8. **PR 4a** (Tasks 1–2 with Revisions 2 and 3) was built on `feature/dashboard-redesign-4-overview-home` and merged into `main` as `2cc3075` (PR #54) on 1 December 2026, with the four CI checks green on the reviewed head `c4fcbb1`. **PR 4b** (the rest of Task 3, Tasks 4 and 5) waited for PR 7 (`2026-12-01-dashboard-redesign-7-phone-layout.md`). **Revision 4 (11 December, approved by the owner on 11 December 2026 with S1–S4 as recommended):** PR 7a (#56), PR 7b (#59), #60 and #61 (`verify-docvault`) are on `main`. Revision 4 governs PR 4b: it records what 4a already landed, builds the phone layout from PR 7's parts, adds light-theme values for the vault materials, and splits 4b into three sequenced PRs (4b-1, 4b-2, 4b-3). See "Revision 4" below; it governs wherever it and the older text differ. **Revision 5 (11 December, approved by the owner):** drops the repeated prefix on brief line 1 when attention ≥ 1, switches light-mode `.vault-key` to solid obsidian `#18181B` with `#FFFFFF` text (dark mode keeps brushed platinum), softens the command bar to `rounded-2xl` with a circular `rounded-full` send button and places the loading skeletons inside the brief slot with a subtle opacity settle (see "Revision 5" below). **Revision 6 (11 December, approved by the owner):** moves calm-state spacing below the command bar only (`pb-6`), upgrades Needs your yes loading placeholders to two strip-shaped `.vault-well` skeletons, keeps `"Nothing needs your yes."` with the emerald LED in calm state, and replaces DocumentDetail's orange folder suggestion with a calm `.vault-well` DocBot filing strip (see "Revision 6" below). Shared diagnosis, decisions D1–D7 and global constraints: see `2026-11-22-dashboard-redesign-1-extraction.md`, section "Programme".

**Issue:** `Part of #48`.

**Start condition:** PR 3 has merged (`useOverview`, `attention.ts`), and PR 6 has merged (the empty-state drop zone hands files to its deduplicating `choose()`).

**Goal:** `/app` is an actionable Overview that feels like stepping through `/login`'s SafeDoor into a quiet private vault room. It shows what needs the owner's yes, what is coming up in 60 days, what DocBot just did and what is in the vault. DocBot is one chat surface at `/app/ask`, reached from the menu or from the Overview's command bar. The Documents "Ask" button goes. Desktop 1366×768 and mobile 390×844 are both deliberate layouts.

Frontend only. **Size seam:** if the build passes about 300 lines of application code, split at Task 2/Task 3 into PR 4a (routes, menu, hand-off, detail return path, copy) and PR 4b (the vault materials and the Overview page), each with this plan's tests for its tasks. No other split.

## Revision 4 (11 December): PR 4b on top of PR 7

Written against `main` at `38dba5d`; it governs 4b wherever it and the text below differ. Tasks 1–5 stay the specification for the Overview's content and copy. This section records what is done, how the phone layout uses PR 7's parts, and which PR carries what.

### Already on `main` (do not redo)

| Item | Where it is now | Status |
| --- | --- | --- |
| `/app/ask` route, `AskAI` restoring the session's last thread (`docbot-thread:{accountId}`), `home` prop removed | `App.tsx`, `AskAI.tsx` | done (4a) |
| Ask hand-off: `AskAI` reads `location.state.question` once, sends it, clears it with `replace` | `AskAI.tsx:45` | done (4a) |
| Documents: no "Ask" button; `?type={Kind}` sets the Type facet | `Dashboard.tsx:59–66` | done (4a) |
| File hand-off: `Upload` reads `location.state.files` once into `choose()` | `Upload.tsx:38` | done (4a) |
| Return path on desktop: `fromOverview` breadcrumb "Overview", back button "Back to Overview", focus on the three bill headings | `DocumentDetail.tsx:67–69, 181–189`; `BillReview.tsx:177` (`tabIndex={-1}`) | done (4a) |
| `StatusLed`, `vault.css` (dark values only), `ledState`, `ledLabel`, `markState`, `needYourYes`, `attentionStatusText` returning `ledLabel` | `components/vault/`, `lib/attention.ts` | done (4a) |
| `DocBotMark` with `StatusLed` in the menu, the DocBot header and the empty thread; `DocBotGlyph` deleted | `AppNav.tsx`, `TabBar.tsx`, `AskAI.tsx` | done (4a, Revision 3) |
| `.vault-room` on `<main>` | `App.tsx` | done (4a) |
| Phone shell: `TabBar` with sliding marker, `NavBar` with `backFor`, `Sheet`, `ActionSheet`, `GroupedList`, `phone.css`, motion tokens, `press`, `useEntrance`, toasts above the bottom menu | `components/phone/`, `index.css`, `lib/useEntrance.ts`, `Toast.tsx` | done (7a, 7b) |
| The `useOverview` query (`['overview', accountId]`, polls every 4 s while processing) and `overviewFixture` | `lib/useOverview.ts`, `lib/overviewFixture.ts` | done (PR 3) |

**Still to build (4b):** the Overview page and its parts (Task 3), the route and menu switch (the Task 1 items Revision 2 deferred), moving "Check now" (Task 4), light-theme vault values, the phone integration below, and the e2e and proof work (Tasks 4–5 as amended here).

### Pre-plan screenshots

Captured on 11 December from `main` at `38dba5d` with the `verify-docvault` keyless stack, headless Chromium, account 1 with two synthetic bills due 16 and 23 December. Saved under `evaluation/visual-proof/plan-dashboard-redesign-4b/` (Git-ignored): `/app`, `/app/ask`, `/app/documents`, `/app/documents/:id` (with and without `from: 'overview'`), `/app/upload` and the command palette at 1366×768; the same screens at 390×844 in dark and light; `/app` and `/app/documents` at 320×700. `measurements.json` holds the scroll widths, `h1`s, tab widths and bar title widths; `overview.json` holds the overview the stack returned.

**What they show, and what 4b must do about it:**

1. **The vault materials are dark-only.** `vault.css` hard-codes `#0B0B0C`, `#0E0E10`, `#D4D4DA` and `#F4F4F5`. In the light theme the Overview would be a black island, and the amber (`#FFC23D`) and emerald (`#7EEDB0`) LEDs measure 1.6:1 and 1.4:1 on white, so the DocBot LED in the light top bar and tab bar is barely visible today. 4b-1 adds light values (below).
2. **The tab bar's DocBot test is `path === '/app'`** (`TabBar.tsx:35`, `AppNav.tsx:103`), and `isCurrent('/app')` also matches `/app/ask`. Moving DocBot to `/app/ask` without changing both would put the mascot on the Overview tab.
3. **The phone bar's back label is fixed.** `backFor()` returns "Documents" for every document, and `NavBar` reads no navigation state, so a document opened from the Overview would say "Back to Documents" on phones while desktop says "Overview" (`phone.spec.ts:308` pins the Documents label).
4. **Deleting a document goes to `/app`** (`DocumentDetail.tsx:156`). Once `/app` is the Overview, a delete started from Documents would land on the Overview.
5. **The command palette's "Documents" entry uses the `Home` icon** and there is no "Overview" entry.
6. **Every e2e sign-in waits for `heading 'DocBot'` on `/app`**, and so does `verify-docvault`'s `support.ts:35`. After the switch they must wait for the greeting; otherwise every journey and most specs fail at sign-in. The full list is in "e2e" below.
7. **Three tabs are 130 px at 390 and 107 px at 320.** Four tabs will be 97.5 px and 80 px. The 56 px marker and the longest label ("Documents", about 56 px at 11 px) still fit at 80 px; `phone.spec.ts` proves it.
8. **Documents on phones:** the header's Upload button floats alone above the count, and the Needs attention card is a filled, boxed card. Both stay until PR 5 (the panel loses only "Check now" in 4b-2).
9. **DocBot's desktop page already has a right rail** ("Needs you", "Coming up"). The Overview repeats both. That is intended (DocBot's page is unchanged by 4b); noted so the reviewer does not flag it.
10. **Pre-existing, not 4b's:** "Uploaded 11/12/2026" on the document page uses a different date format from Documents ("11 Dec 2026"), and the document page's tab still says "Ask AI". Both go on the follow-up list, not in 4b.

### The split (owner decision S1 below)

At this plan's density, the remaining work is about 650–750 lines of application code, more than twice the AGENTS.md limit of about 250. 4b becomes three sequenced PRs, each cut from `main` after the previous one merges, each with its own tests, `verify-docvault` proof, `design-reviewer` and `reviewer`.

| PR | Branch | Carries | App code |
| --- | --- | --- | --- |
| **4b-1** | `feature/dashboard-redesign-4b1-overview-home` | The route and menu switch (Task 1 leftovers); phone integration (tabs, bar title, palette); light-theme vault values; `vaultBrief.ts`; `Overview.tsx` with `AgentHeader` and `CommandBar`; the loading, error and interim empty states; the delete redirect; every e2e sign-in update; `overview.journey.ts` | ~270 |
| **4b-2** | `feature/dashboard-redesign-4b2-needs-your-yes` | `NeedsYourYes` with "Check now" moved from Documents; the return path on phones (`backFor` with `from: 'overview'`); `EmptyVault`; the calm state's spacing | ~230 |
| **4b-3** | `feature/dashboard-redesign-4b3-ledger-rail` | `ComingUp`, `RecentActivity`, `VaultIndex`, the 12-column grid and rail, the processing chips | ~240 |

**Between PRs, `main` stays coherent:** after 4b-1, `/app` is the Overview's header, brief and command bar, and approvals stay reachable from Documents' Needs attention panel, the bell and DocBot's rail. After 4b-2, approvals are on the Overview. After 4b-3, the page is complete. If any one PR passes about 300 lines, stop and send it back to the Architect; do not move work between PRs on your own.

### Light theme (4b-1)

`vault.css` gains tokens, with today's values for dark (`html.dark`) and these for light (`html:not(.dark)`). Every Overview colour reads a token; no Overview component hard-codes a hex value.

| Token | Dark (today) | Light | Light contrast |
| --- | --- | --- | --- |
| `--vault-canvas` | `#0B0B0C` + the top lift | `var(--background)`, no lift | surface, not text |
| `--vault-hairline` | `#2A2A2F` | `#E4E4E7` | surface, not text |
| `--vault-well` | `#0E0E10` | `#F7F7F8` | surface, not text |
| `--vault-well-edge` / `-focus` | `#232328` / `#3A3A40` | `#E4E4E7` / `#A1A1AA` | surface, not text |
| `--vault-ink` (titles, summaries) | `#F4F4F5` | `var(--foreground)` | 19:1 |
| `--vault-ink-2` (the brief) | `#C9C9CF` | `#52525B` | 7.7 white, 7.2 well |
| `--vault-ledger` | `#D4D4DA` | `#3F3F46` | 10.4 white, 9.8 well |
| `--vault-muted` (source lines) | `#8C8C93` | `#6B6B73` | 5.3 white, 4.9 well |
| `--vault-led-amber` / `-emerald` / `-blue` / `-idle` | `#FFC23D` / `#7EEDB0` / `#7DB8FF` / `#8C8C93` | `#B45309` / `#047857` / `#1D4ED8` / `#6B6B73` | 5.0 / 5.5 / 6.7 / 5.3 on white |
| `--vault-led-glyph` (tick and bar inside the LED) | `#0B0B0C` | `#FFFFFF` | 5.0+ on each light LED |
| `--vault-confirmed` ("Confirmed" tag) | `#7EEDB0` | `#047857` | 5.5 |

- The LED tokens sit on `:root` (the tab bar and the bell are outside `.vault-room`), so the light LEDs also apply to the menu, the tab bar and DocBot's bar (owner decision S3). `StatusLed` draws its tick and bar with `var(--vault-led-glyph)` instead of `#0B0B0C`.
- `.vault-key` keeps its gradient in both themes and gains `box-shadow: inset 0 0 0 1px rgba(0,0,0,.14)` in light, so its edge shows on white.
- `.vault-well:focus-within` changes its edge instantly. `box-shadow` is not animated (PR 7 motion rule: transform and opacity only).
- The landing and sign-in pages are always dark (`theme.ts:29`), so these light values never reach them. `SafeDoor` is unchanged.

### Phone layout, built from PR 7's parts

PR 7's Revision 2 governs: the phone keeps the desktop design and only its layout adapts. PR 7's earlier note ("What changes for 4b and 5": `GroupedList` sections, grouped cells, an iOS search field, a large title) was written before Revision 2 and is superseded. The Overview's sections are the same components on desktop and phone, stacked. `GroupedList` stays for lists inside sheets.

**Bottom menu (4b-1).** `primary` in `AppNav.tsx` becomes, in order:

```ts
export const primary = [
  { label: 'Overview', path: '/app', icon: House },
  { label: 'Documents', path: '/app/documents', icon: FileText },
  { label: 'Upload', path: '/app/upload', icon: Upload },
  { label: ASSISTANT_NAME, path: '/app/ask', icon: null },
]
export const DOCBOT_PATH = '/app/ask'
```

- `isCurrent(path)`: `/app` matches only `/app` and `/app/`; `/app/ask` matches `/app/ask` and `/app/ask/*`; others as today.
- `AppNav.navItems` and `TabBar` test `path === DOCBOT_PATH` for the mascot and the "DocBot, {status}" label. Nothing else in `TabBar` changes: the marker already reads `--tabs` from `items.length`, the press class and reduced-motion handling stay.
- At 320 px each tab is 80 px wide and at least 56 px tall. `DocBotMark` (24 px) with its corner `StatusLed` fits inside the 56 px marker.
- The desktop wordmark keeps going to `/app`, which is now the Overview.

**Top bar (4b-1).**

| Screen | Title | Subtitle | Trailing | `h1` |
| --- | --- | --- | --- | --- |
| Overview (`/app`) | "Overview" | none | Search, bell, account | The greeting, **visible** at 26 px (owner decision S2) |
| DocBot (`/app/ask*`) | "DocBot" + `StatusLed` | the status text, or "Working" | More, bell, account (PR 7 Revision 4) | "DocBot", `sr-only` below 1024 px, as today |
| Documents, Upload | as today | none | Search, bell, account | `max-lg:sr-only`, as today |

- `titles` in `AppNav.tsx` gains `[/^\/app\/?$/, 'Overview']`, and the DocBot pattern becomes `/^\/app\/ask(\/|$)/`. `docBotPage` becomes `isCurrent(DOCBOT_PATH)`.
- **Why the greeting stays visible:** Revision 3 of PR 7 hides a root screen's `h1` because it would repeat the bar's title. The greeting does not repeat "Overview"; it is the page's content. So the Overview keeps one `h1`, visible on every width, and no visible text in the page repeats "Overview". `phone.spec.ts`'s one-title test gets a row for `/app` that checks exactly this.
- Row 1 of the agent header (mark and LED pill) stays in the page on phones; the bar carries no LED on the Overview, so the status is shown once.

**Back from a document opened on the Overview (4b-2).**

- `backFor(pathname, state)` in `AppNav.tsx`: for `/app/documents/:id`, `state?.from === 'overview'` gives `{ label: 'Overview', parent: '/app' }`; otherwise `{ label: 'Documents', parent: '/app/documents' }` as today. `AppNav` passes `useLocation().state`.
- For `/app/chats` the parent becomes `/app/ask` (it is opened from DocBot's More sheet); Warranties, Search and Profile keep `/app`, which is now the Overview.
- `NavBar` is unchanged: it goes back through history when there is an in-app entry, and to `parent` otherwise.
- The bottom menu stays URL-based: a document opened from the Overview selects the Documents tab, as the desktop sidebar does (owner decision S4).
- `DocumentDetail`'s delete (4b-1) goes to `/app` when `fromOverview` and to `/app/documents` otherwise.

**Command palette (4b-1).** `NAV_ITEMS` becomes: "Overview" (`House`, `/app`), "Documents" (`FileText`, `/app/documents`), then the rest unchanged ("DocBot" already goes to `/app/ask`).

**Overview composition on phones (inside `main.vault-room.phone-main`).**

- The page is one scroller: `h-full overflow-y-auto`, `mx-auto max-w-[72rem]`, `px-4 pt-5 pb-4` below 1024 px, `lg:px-10 lg:pt-10 lg:pb-10`. `.phone-main` already pads the bottom by `--phone-tabbar-height`, so the scroll ends 16 px above the bottom menu. Do not add a second tab-bar padding.
- Side safe areas in landscape: a `.phone .overview-page` rule in `phone.css` sets `padding-inline: max(16px, env(safe-area-inset-left)) max(16px, env(safe-area-inset-right))`.
- Heights use `dvh` only through the shell (`h-dvh`). No `vh` in the Overview; the empty drop zone uses its fixed minimums (240 px desktop, 200 px phone).
- 24 px between sections on phones (`space-y-6`); 32 px on desktop (`lg:space-y-8`).
- Prompt chips and the strips' actions are buttons, so `phone.css` already makes them 44 px tall on phones; their desktop height stays 28 px (chips) and 44 px (actions). Chips wrap (`flex flex-wrap gap-2`) instead of scrolling sideways.
- **Motion:** buttons, chips, strip actions and ledger rows use `press`. Strips (4b-2) and ledger rows and chips (4b-3) use `useEntrance` on the first load only, never on a refetch. `StatusLed` keeps its colour fade and pulse. Everything stops under `prefers-reduced-motion`; no new keyframes except what `useEntrance` already provides.
- Toasts ("Check now", retry) use PR 7's placement, 12 px above the bottom menu, with no Overview code.

### `DocBotMark`, not `DocBotGlyph`

Task 3 and its commit names now say `DocBotMark` (the "head" variant at 28 px in the header and 16 px in the command bar, face from `markState(ledState)`, `aria-hidden`). The loading and error states use the `idle` face. The mark keeps its own colours in both themes; check it against `--vault-canvas` in light and dark in the proof.

### Files and signatures

**4b-1**
- `App.tsx`: `const Overview = lazy(() => import('./pages/Overview'))`; `<Route index element={<Overview />} />`.
- `components/AppNav.tsx`: `primary`, `DOCBOT_PATH`, `isCurrent`, `titles` as above.
- `components/phone/TabBar.tsx`: `const docBot = path === DOCBOT_PATH`.
- `components/CommandPalette.tsx`: `NAV_ITEMS` as above.
- `components/vault/vault.css`, `StatusLed.tsx`: the light tokens and `--vault-led-glyph`.
- `components/phone/phone.css`: the `.overview-page` safe-area rule.
- `pages/DocumentDetail.tsx`: the delete redirect.
- New `lib/vaultBrief.ts`: `export function vaultBrief(overview: Overview, today: Date): { line1: string; line2: string | null }` and `export function greeting(now: Date, name?: string | null): string`.
- New `pages/Overview.tsx` (default export), `components/overview/AgentHeader.tsx` (`AgentHeader({ overview, isPending, isError, onRetry }: …)`), `components/overview/CommandBar.tsx` (`CommandBar({ calm }: { calm?: boolean })`).
- `.claude/skills/verify-docvault/journeys/support.ts` (`signIn` waits for the greeting) and new `journeys/overview.journey.ts`, plus its page in `features/`.

**4b-2:** new `components/overview/NeedsYourYes.tsx` (`NeedsYourYes({ items }: { items: AttentionItem[] })`, owns `checkNow()` moved from `Dashboard.tsx`), new `components/overview/EmptyVault.tsx`; `pages/Dashboard.tsx` (remove "Check now" and its `checkNow`, keep the panel); `components/AppNav.tsx` (`backFor(pathname, state)`).

**4b-3:** new `components/overview/ComingUp.tsx`, `RecentActivity.tsx`, `VaultIndex.tsx`; `pages/Overview.tsx` (the grid and rail).

### Exact copy for 4b-1's interim empty vault

Until 4b-2 adds the drop zone, an empty vault shows the header (idle LED "Vault empty", the greeting), no brief, no command bar, then one line "Nothing in the vault yet." and a link "Upload your first document" to `/app/upload` (`.vault-key`, which is then the screen's one key, so the desktop header's Upload button is not shown in the empty state). 4b-2 replaces both with `EmptyVault`.

### Tests

**4b-1 unit tests (tests first):**
- `AppNav.test.tsx`: four items in order on desktop and phone; Overview current only on `/app` and `/app/`; DocBot current on `/app/ask/123` and carries the mascot and "DocBot, {status}"; the Overview tab has no mascot; the phone bar reads "Overview" on `/app` with Search, bell and account, and DocBot's bar (name, LED, status, More) only on `/app/ask*`. Update the tests that pinned the old home: "opens DocBot at the home route…" (line 111), "puts the three labelled destinations…" (174) and "…or to DocBot when opened directly" (292, now the Overview, and `/app/ask` for Recent chats).
- `TabBar.test.tsx`: the mascot sits on the `/app/ask` item; four items give `--tabs: 4`.
- `CommandPalette.test.tsx`: "Overview" goes to `/app`; "Documents" uses `FileText`.
- `StatusLed.test.tsx`: the tick and bar use `var(--vault-led-glyph)`.
- `DocumentDetail.test.tsx`: delete goes to `/app/documents`, or `/app` when opened with `from: 'overview'`.
- `vaultBrief.test.ts`: every row of the brief table, the 1-item and 3-item grammar, the "This week" vs "Next" rule across a Sunday/Monday boundary, the processing suffix, and the greeting at 04:59, 05:00, 11:59, 12:00, 17:59 and 18:00, with and without a display name.
- `Overview.test.tsx` (4b-1 scope): the pill per state; the greeting `h1` visible at 390 px; the brief; the command bar's placeholder, label and disabled send; typing and sending, and pressing each chip, calls `navigate('/app/ask', { state: { question } })` with the exact text; no Upload in the header at 390 px; loading shows "Checking…" with `aria-busy` skeletons; error shows "Status unavailable", "Could not load your overview." and a "Try again" that refetches; the interim empty state's copy and link; under reduced motion nothing animates.

**4b-1 e2e (grep before each edit):**
- After sign-in, expect `getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })` instead of `heading 'DocBot'`: `accessibility.spec.ts:57, 93, 117, 160`; `app.spec.ts:56, 68, 261, 295`; `docbot.spec.ts:32`; `password-reset.spec.ts:96`; `vault-door.spec.ts:190, 210`; `.claude/skills/verify-docvault/journeys/support.ts:35`. Any following step that uses DocBot goes to `/app/ask` first.
- `redesign-screens.spec.ts:123` shoots `home` on `/app` with the greeting and adds `docbot` on `/app/ask` with `heading 'DocBot'`.
- `phone.spec.ts`: the tab bar test also checks four tabs, each at least 44 px wide at 320 px with its label not clipped (`scrollWidth <= clientWidth`); the one-title test adds the `/app` row (bar "Overview", one `h1`, visible, that is the greeting); the marker test also runs on `/app/ask` (the fourth tab); axe and the 44 px target test add `/app`.
- New `e2e/overview.spec.ts`: a chip question lands on `/app/ask` as the first user message and not in the URL; axe passes on `/app` at 1366 and 390 px; no sideways scroll at 390 and 320 px; in the light theme the pill and brief pass axe's contrast rule.

**4b-2:** `Overview.test.tsx` adds the strip tests from Task 3 (live-run, pending reminder with no approve control, failed document retry, "Nothing needs your yes.") and the empty and calm states; `AppNav.test.tsx` adds "Back to Overview" with `from: 'overview'` and "Back to Documents" without; `Dashboard.test.tsx` checks "Check now" is gone and the panel stays. e2e: `docbot.spec.ts:157, 182` press "Check now" on `/app`; `phone.spec.ts` adds "a document opened from the Overview goes back to the Overview" beside the existing Documents test (`:308`, unchanged); `overview.spec.ts` adds Task 4's strip, focus, breadcrumb and strip-gone-after-confirm checks.

**4b-3:** `Overview.test.tsx` adds Coming up, Recent activity, Vault index and the processing state from Task 3; `overview.spec.ts` adds the ledger and rail at 1366 px (rail beside the left column) and 1024 px (rail under it), and Vault index absent at 390 px.

### Proof and review (replaces Task 5's screenshot step)

For each of 4b-1, 4b-2 and 4b-3:
1. Gates from `frontend/`: `npx tsc -b`, `npm run lint`, `npm test`, `npm run build`; `frontend/node_modules/.bin/tsc -p .claude/skills/verify-docvault`; the full Playwright suite against the `verify-docvault` stack (`stack.mjs env`); backend tests as a regression check.
2. Proof with `verify-docvault`: `stack.mjs up`, `doctor`, `drive.mjs overview` plus the existing journeys, then `down`. Screenshots go to `evaluation/visual-proof/<branch>/`, never committed. Cover each state the PR adds at 1366×768 and 390×844, in dark and light, plus 320×700 for the Overview and its tab bar, and short `recordVideo` clips at 390×844 with frame strips for the tab switch to and from Overview, and (4b-2, 4b-3) the strips' and ledger's first-load entrance.
3. Look at every image first and fix layout, overflow and contrast defects; then run `design-reviewer` with this plan, the proof table, the screenshots and the frame strips, and show the owner its full report.
4. Run `reviewer` (4b-2 also touches the reminder approval path's entry points, so give it the "the Overview never approves" check explicitly). Show the owner the full report and fix only what they approve.
5. PR `Part of #48`, description per AGENTS.md: what and why, one line per check, both review reports with each finding fixed or left, and the proof table. 4b-3 also records in `Repo_Current_State.md` that decision 5 of the DocBot redesign plan is superseded by D1 and that D8, as revised by Revision 3, keeps the mascot inside `/app`.

### Owner decisions (approve with Revision 4)

**S1. Size.**
- What: the rest of 4b is about 700 lines of app code, almost three times the 250-line limit.
- Pick: three PRs (4b-1 home switch, 4b-2 Needs your yes, 4b-3 ledger and rail), merged in order.
- Why: each stays reviewable with its own proof, and `main` stays usable between them.

**S2. Phone title on the Overview.**
- What: PR 7 hides each root screen's `h1` on phones because the bar repeats it, but the Overview's `h1` is a greeting.
- Pick: the bar says "Overview" and the greeting stays visible as the one `h1`.
- Why: it does not repeat the bar, and it keeps the greeting the plan was approved with.

**S3. Light theme.**
- What: the vault materials and LEDs were made for dark only; the LEDs are nearly invisible on white today.
- Pick: the light token values above, including deeper LED colours that also apply to the menu and tab bar in light.
- Why: every text and LED passes contrast in both themes, and dark does not change.

**S4. Which tab is selected on a document opened from the Overview.**
- What: the back button says "Overview", but the document's URL is under Documents.
- Pick: the Documents tab stays selected (URL-based, as the desktop sidebar does).
- Why: one rule for both layouts, and no hidden navigation state deciding the menu.

### Revision 5 (11 December, approved by the owner)

Governs wherever it differs from Revision 4 and Task 3:

- **Brief line 1 (`attention >= 1`):** Drop the repeated `"{n} need{s} your yes: "` prefix because the LED pill right above already carries that text. Line 1 starts directly with the first item's phrase, capitalised (for example, `"Linkline Broadband bill to confirm, and 1 more."` or `"Linkline Broadband bill to confirm."`). Join `"on"` and the date with a non-breaking space (`on\u00A0`) so `"on"` is never orphaned at narrow widths.
- **Light-mode `.vault-key` (S3 update):** In light mode (`html:not(.dark)`), `.vault-key` uses a solid obsidian fill (`#18181B`, subtle `#27272A` hover) with `#FFFFFF` text so the screen's primary Upload action reads clearly on white. Dark mode keeps the brushed-platinum gradient unchanged; `SafeDoor` is untouched.
- **Command bar & brief transition:** The command bar uses softer `rounded-2xl` corners with a circular (`rounded-full`) send button that transitions cleanly (`--dur-fast`, `--ease-out-soft`, `transform`/`opacity` only, off under `prefers-reduced-motion`) when text is typed. Loading skeletons sit inside the brief slot (matching its 2-line, 52 px height for 0 px shift at 1366 and 390, while a 4-line wrap at 320 px expanding below it is accepted by the owner's decision); brief text settles with a subtle opacity fade (`--dur-base`, `--ease-out-soft`, off under `prefers-reduced-motion`).

### Revision 6 (11 December, approved by the owner)

Governs wherever it differs from Revisions 3–5 and Task 3:

- **Calm-state spacing:** extra 24 px vertical space sits **below** `CommandBar` only (`pb-6`, not `py-6`), keeping loading → calm at 0 px command-bar shift and removing the excess gap above the bar.
- **Needs your yes loading placeholders:** two strip-shaped `.vault-well` skeletons (`aria-busy="true"`) matching loaded strip height replace the three thin bars, preventing layout jump when 4b-3 adds `ComingUp` below.
- **Calm empty line kept (owner decision):** `NeedsYourYes` keeps `"Nothing needs your yes."` with the emerald LED in the calm state.
- **DocumentDetail DocBot filing suggestion:** replaces the legacy orange `"AI suggests moving this to …"` banner with a calm `.vault-well` DocBot strip (`DocBotMark` head 22 px — added to Revision 3's approved places inside `/app`, `state="idle"` and `"working"` while filing; copy `"I can file this under {type} for you."`, actions `"File in {type}"` and `"Not now"`, smooth in-place `"Filed under {type}."` confirmation with emerald `StatusLed` and transform/opacity fade-out, off under reduced motion; dismissing never clears `doc.document_type`).

### Revision 7 (4b-2, owner-approved Round 2 fixes)

These corrections govern the filing suggestion, Check now feedback, upload hand-off and skeletons. Keep the existing approval boundary and the calm-state decision in Revision 6.

- In `frontend/src/lib/api.ts`, reject unsuccessful category reads, creates and moves. Handle failures in the existing callers. Show “Could not file this document. Try again.” and allow retry. Only show “Filed under {type}.” after a successful move.
- In `DocumentDetail.tsx`, merge only `category_id` into the current matching document cache after success. Never recreate a cleared entry or overwrite newer reminder, tag or favourite data. Disable both actions and guard handlers as soon as filing or dismissal starts. Test HTTP failures, concurrent updates, account changes and dismissal.
- Hold the suggestion's height through the one-second confirmation. Ease the tabs and content into place on dismissal and success using transform and opacity only. Preserve focus, scroll and pending bill edits. Under reduced motion keep the confirmation readable for the same second and skip movement.
- In `NeedsYourYes.tsx`, retain the existing check messages and use the error toast for failed checks, including 409 and 429. Refresh the individual document on retry. Reserve two lines plus the source for phone placeholders. The verification guide must specify calm spacing below the bar only.
- On Upload, announce what actually entered the queue and what was rejected or skipped. Test the hand-off from the empty vault. Never announce success before navigation.
- Verify at 1366×768 and 390×844, in both themes. Cover filing success, dismissal, error and reduced motion, the reminder and split destinations, lower strips, busy and failure feedback, the return after confirmation, Documents and Upload. Record phone filing and dismissal and update the timestamped motion strips. Re-check only these fixes and their regression risks.

**Revision 2 (1 December): what `/app` shows between 4a and 4b.** The owner chose the split. While only 4a is merged:

- `/app` keeps showing the DocBot page as it does today, using the same component as `/app/ask`. `/app/ask` itself ships in 4a.
- The menu stays at three items (DocBot, Documents, Upload), with `DocBotGlyph` and the status LED on DocBot.
- The "Overview" menu item, its command-palette entry and the Overview route move to 4b. 4b switches `/app` to the Overview in the same PR that lands the Overview page.
- The "Back to Overview" breadcrumb shows only on documents opened from the Overview, so it cannot appear in 4a and needs no change.
- "Check now" stays on Documents until 4b.
- The vault materials already built (`vault.css`, `StatusLed`, `DocBotGlyph`) stay in 4a, because the menu uses them. 4b holds the rest of Task 3, plus Tasks 4 and 5.

## Decision D8, revised (Revision 3, 1 December): DocBot's mascot inside `/app`

The owner overturned D8 after seeing the 4a screenshots: the icon inside `/app` should match the landing page's mascot. This section replaces D8 below. Wherever this plan (including Revision 2) names `DocBotGlyph`, read `DocBotMark`.

- **Where:** `DocBotMark` at the sizes `main` uses today.

  | Place | Mark | PR |
  | --- | --- | --- |
  | Menu item, desktop and phone | head, 22 px / 20 px | 4a |
  | DocBot page header | head, 28 px | 4a |
  | Empty thread | full figure, 72 px | 4a |
  | Reply avatar | head, 20 px | 4a |
  | Overview header, row 1 | head, 28 px | 4b |
  | Command bar | head, 16 px | 4b |
  | Document filing suggestion | head, 22 px | 4b-2 (Revision 6) |

  The bell keeps its bell icon. The landing page is unchanged.
- **State:** the mark's face and the `StatusLed` both carry the state, from the same source. `ledState` attention gives `needs-approval`, processing gives `working`, clear and empty give `idle`. While DocBot is replying on its page, the face is `working`. `done` stays landing-only. The mark stays decorative (`aria-hidden`); the LED and its text label stay beside it, so neither colour nor the face is the only cue.
- **The glyph:** `DocBotGlyph` and its test are deleted.
- **Test:** the Task 1 grep test is replaced by one that checks the menu, the DocBot header and the empty thread render `DocBotMark` with the face matching `ledState`, with `StatusLed` and its label beside it.

## Decision D8 (Revision 1, superseded by Revision 3): no mascot inside `/app`

Inside `/app` (menu, Overview, bell, DocBot page header and empty thread), the folder mascot `DocBotMark` is replaced by a minimal geometric mark, `DocBotGlyph`, always paired with a status LED. The landing page keeps `DocBotMark` unchanged (decision 2 of the DocBot redesign plan still holds there). `ASSISTANT_NAME` stays "DocBot".

## Visual direction: "Inside the Vault" (atmospheric, not skeuomorphic)

The material language of `SafeDoor` carries inside, with restraint. Documents, dates and amounts stay the clearest things on screen.

### Materials

New `frontend/src/components/vault/vault.css`, imported by `Overview.tsx` and `AppNav.tsx`. It defines custom properties on `.vault-room` (the `/app` shell's main area) and copies, without importing, the values `SafeDoor.css` uses. `SafeDoor.tsx` and `SafeDoor.css` are not changed (their tests must pass unedited).

| Token / class | Value and use |
| --- | --- |
| `--vault-canvas` | `#0B0B0C` matte obsidian page background; a single 2% noise-free radial lift at the top centre (`radial-gradient(ellipse 80% 30% at 50% 0%, rgba(255,255,255,.035), transparent 70%)`). No other gradient on any container. |
| `--vault-hairline` | `#2A2A2F`, 1 px. Separates sections and rows. No boxed cards and no card fills. |
| `.vault-well` | A recessed surface for active input only (the command bar, each approval strip, the empty drop zone): background `#0E0E10`, `box-shadow: inset 0 1px 0 rgba(0,0,0,.6), inset 0 0 0 1px #232328, 0 1px 0 rgba(255,255,255,.04)`, radius 10 px. Focus-within: 1 px ring `#3A3A40` plus the existing visible focus outline on the control. |
| `.vault-key` | The brushed-platinum key, the same gradient and text colour as `.safe-stage .safe-primary` (`repeating-linear-gradient(90deg, rgba(255,255,255,.22) 0 1px, rgba(0,0,0,.025) 1px 2px, transparent 2px 4px), linear-gradient(180deg, #F5F5F7 0%, #DCDCE1 46%, #C6C6CD 54%, #D6D6DB 100%)`). **Used once per screen**: the Overview's Upload button (and the empty state's "Choose files", which replaces it there). Every other action is a plain text or outline button. |
| `--vault-led-amber` `#FFC23D`, `--vault-led-emerald` `#7EEDB0`, `--vault-led-blue` `#7DB8FF`, `--vault-led-idle` `#8C8C93` | The LED colours, the same as SafeDoor's verifying, unlocked, sent and locked lights. |
| `.vault-ledger` | `font-mono tabular-nums` (`ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`), 13 px, `#D4D4DA`. Used for dates, euro amounts, warranty ends and verbatim source lines. |

**Guardrails:** no cartoon or mascot avatars other than `DocBotMark` at the places listed in Revision 3, no rivets, screws, hinges or padlocks, no metallic gradient on any container, no glow behind text. AA contrast for every text colour on `--vault-canvas` and `.vault-well`; record the ratios in the PR.

### The status LED (`components/vault/StatusLed.tsx`)

`<StatusLed state="attention" | "processing" | "clear" | "empty" />` draws a 10 px circle (SVG, `aria-hidden`) in the matching colour. It always sits beside a text label, so colour is never the only cue: `clear` also draws SafeDoor's tick, `attention` draws a small vertical bar.
- `processing` pulses opacity from 1 to .35 over 1.4 s.
- Nothing pulses under `prefers-reduced-motion`.

**State, from the overview (one function, `ledState(overview)` in `lib/attention.ts`):** `empty` when `counts.total == 0`; otherwise `attention` when `attention_count > 0`; otherwise `processing` when `processing > 0`; otherwise `clear`.

**Pill label** (`ledLabel(overview)`, rendered with CSS `uppercase tracking-[.24em] text-[11px] font-bold`, so screen readers hear sentence case):

| State | Label |
| --- | --- |
| `attention` | "1 needs your yes" / "{n} need your yes" |
| `processing` | "Reading 1 document" / "Reading {p} documents" |
| `clear` | "All caught up" |
| `empty` | "Vault empty" |

**One source of words:** PR 4 changes `attentionStatusText()` (PR 3) to return `ledLabel()`'s sentence-case text, so the menu's DocBot status line, the bell's `aria-label` ("Notifications, 2 need your yes") and the Overview pill say the same thing. Update the PR 3 tests that pinned "1 item needs you" (allowed edit).

### `DocBotGlyph` (`components/vault/DocBotGlyph.tsx`) (removed by Revision 3)

A 20 px (menu, bell) or 28 px (Overview header) SVG built from a rounded square outline (1.5 px stroke `#D4D4DA`, radius 6) with a single short horizontal slot two-thirds down, like a document slot in a vault door. No face, no limbs. `aria-hidden`; its label comes from the adjacent text.

## Task 1: Routes, the menu and the glyph

**Files:** `frontend/src/App.tsx`, `frontend/src/components/AppNav.tsx`, `frontend/src/pages/AskAI.tsx`, `frontend/src/components/CommandPalette.tsx`, new `components/vault/DocBotGlyph.tsx`, `components/vault/StatusLed.tsx`, `components/vault/vault.css`, `lib/attention.ts`, tests (`AppNav.test.tsx`, `AskAI.test.tsx`, new `StatusLed.test.tsx`, `attention.test.ts`).

- Routes: `index` → lazy `Overview` (new `pages/Overview.tsx`). `ask` → `<AskAI />`, which now restores this session's last thread (the behaviour `home` had: `sessionStorage['docbot-thread:' + accountId]`). `ask/:conversationId` is unchanged. The `home` prop is removed.
- Primary menu, in order: **Overview** (`/app`, `House` icon), **Documents**, **Upload**, **DocBot** (`/app/ask`, `DocBotGlyph` with a `StatusLed` dot at its corner; on desktop the status line under the label; `aria-label` "DocBot, {status}"). The phone's bottom bar shows the same four. "More" (Search, Warranties) is unchanged.
- `isCurrent`: Overview only for exactly `/app`; DocBot for `/app/ask` and `/app/ask/*`.
- `AskAI` header and empty thread use `DocBotGlyph` + `StatusLed` instead of `DocBotMark` (D8).
- The `/app` shell's main area gets class `vault-room`.
- Command palette: add "Overview" (`/app`) and rename the old home entry to "DocBot" (`/app/ask`).
- [ ] **Tests first:**
  - the menu has four primary items in order on desktop and phone; Overview is current on `/app` only, and DocBot is current on `/app/ask/123`
  - `/app/ask` restores the stored thread id
  - `ledState` and `ledLabel` for every state, including the precedence attention > processing > clear
  - `StatusLed` renders a tick for `clear` and no animation under reduced motion
  - (Revision 3) the menu, the DocBot header and the empty thread render `DocBotMark` with the face matching `ledState`, with `StatusLed` and its label beside it
- [ ] Commit: `Make the Overview the home and give DocBot its own page`

## Task 2: The Ask hand-off, Documents, the kind filter link and the return path

**Files:** `frontend/src/pages/AskAI.tsx`, `frontend/src/pages/Dashboard.tsx`, `frontend/src/pages/DocumentDetail.tsx`, `frontend/src/components/BillReview.tsx` (one attribute), `frontend/src/pages/Upload.tsx` (accept handed-over files), tests.

- **Ask hand-off:** the Overview's command bar and its prompt chips submit with `navigate('/app/ask', { state: { question } })`. `AskAI` reads `location.state.question` once and sends it as a new conversation, as if typed. It then clears it with `navigate(location.pathname, { replace: true, state: null })`, so a reload does not resend. The question never goes into the URL.
- **Documents:**
  - Remove the header "Ask" button. "Upload" stays (kept copy).
  - Read an optional `type` search parameter (one of the seven kinds) as the initial Type facet, so the Vault index can link to `/app/documents?type=Bill`. A kind is not personal data.
- **File hand-off:** `Upload` reads `location.state.files` (an array of `File`) once on mount, passes it to its existing `choose()` (so PR 6's dedupe and type filter apply), then clears the state with `replace`.
- **Return path (adjustment 4):**
  - Every Overview link to a document passes `state: { from: 'overview' }`.
  - `DocumentDetail`: when `location.state?.from === 'overview'`, the first breadcrumb reads "Overview" and goes to `/app`, and the back button's `aria-label` is "Back to Overview". Otherwise unchanged ("All Documents", "Go back").
  - The hash list that scrolls to and focuses a heading becomes `['#bill-review-heading', '#bill-reminder-heading', '#bill-split-heading']`. `BillReview`'s `h3#bill-review-heading` gains `tabIndex={-1}` (no other change to the component).
- [ ] **Tests first:**
  - a question typed on the Overview arrives as the first user message on `/app/ask`, is not in `location.search`, and a reload does not resend it
  - Documents has no "Ask" button; `/app/documents?type=Bill` opens with the Bill facet selected
  - files handed to `/app/upload` are queued once each
  - opening a bill with `from: 'overview'` and `#bill-review-heading` focuses the Bill review heading and shows the "Overview" breadcrumb
- [ ] Commit: `Hand questions and files on from the Overview and bring the owner back to it`

## Task 3: The Overview page

> **Revision 4:** built across 4b-1, 4b-2 and 4b-3 (see "The split"). Every hex colour below is the dark value of a Revision 4 token (`--vault-ink-2` for `#C9C9CF`, `--vault-muted` for `#8C8C93`, `--vault-confirmed` for `#7EEDB0`, and so on); components read the token, never the hex. Commits go in the PR that carries their part.

**Files:** new `frontend/src/pages/Overview.tsx`; new `frontend/src/components/overview/` with `AgentHeader.tsx`, `CommandBar.tsx`, `NeedsYourYes.tsx`, `ComingUp.tsx`, `RecentActivity.tsx`, `VaultIndex.tsx`, `EmptyVault.tsx`; new `frontend/src/lib/vaultBrief.ts`; new `Overview.test.tsx` and `vaultBrief.test.ts`.

### Composition

- **1366 × 768:** `vault-room` canvas; content `max-w-[72rem]`, `px-10 pt-10`.
  1. **Agent header** (full width).
  2. **Command bar** (full width, directly under the header; never pinned).
  3. From 1280 px, a 12-column grid. **Left 8:** Needs your yes, then Coming up. **Right 4 (rail):** Recent DocBot activity, then Vault index. Below 1280 px the rail drops under the left column in the same order.
- **390 × 844:** `px-4 pt-5`, one column in this order: agent header (Upload omitted; it is in the bottom bar) → command bar (scrolls with the page) → Needs your yes → Coming up → Recent DocBot activity. Vault index is not shown on phones (the Documents tab covers it). Nothing is sticky except the existing 4-tab bottom bar. The page scroll ends 16 px above the bar. No sideways scroll at 320 px.

### Agent header (Grok-style brief)

- Row 1: `DocBotMark` (head, 28 px, face from `markState`) and the **LED pill** (`StatusLed` + `ledLabel`, in a hairline-bordered pill 24 px tall). At the right on desktop, the **Upload** button with `.vault-key` (icon `Upload`, label "Upload", goes to `/app/upload`).
- Row 2: `h1` greeting: "Good morning" (05:00–11:59), "Good afternoon" (12:00–17:59), "Good evening" (otherwise), followed by ", {display_name}" when the profile has one. Never "Welcome back" (kept copy of the sign-in page). 30 px Geist 600, tight tracking; 26 px on phones.
- Row 3: the **vault brief**, at most two lines, 15 px `#C9C9CF`, built by `vaultBrief(overview, today)`. It is deterministic, has no model call, and works in local dates with weeks starting Monday:

  | Situation | Line 1 | Line 2 (only if it has content) |
  | --- | --- | --- |
  | attention ≥ 1 | "{n} need{s} your yes: {first item's phrase}{, and {k} more}." | "This week: {title} €{amount} due {Thu 20 Nov}{; {k} more}." from upcoming items dated this week, else "Next: {title} on {Thu 20 Nov}." from the first upcoming item |
  | attention 0, upcoming ≥ 1 | "Nothing needs your yes." | the same line 2 rule |
  | calm (attention 0, upcoming 0) | "Nothing needs you this week." | "Next: {title} on {d MMM yyyy}." from `next_after_window`, if it exists |
  | processing > 0 (any situation) | unchanged | appends " Reading {p} new document{s}." to line 2, or becomes line 2 |

  The item phrases are: `bill_unconfirmed` "{title} to confirm"; `reminder_pending` "a reminder for {title}"; `split_stale` "the split on {title}"; `processing_failed` "{title} could not be read"; `warranty_ending` "the warranty on {title} ends {d MMM}". Amounts and dates in the brief use `.vault-ledger`.

### Command bar

- A `.vault-well` form, 52 px tall: `DocBotMark` (head, 16 px) at the left; the input (placeholder "Ask DocBot…", `aria-label` "Ask DocBot"); a send button (`ArrowUp`, `aria-label` "Send to DocBot"), disabled while empty.
- Under it, three compact prompt chips (hairline border, 28 px, 13 px text): "When is my next bill due?", "Which warranties end this year?", "What does my insurance cover?". Pressing a chip hands its text over exactly like a typed question (Task 2).
- Hidden in the empty vault.

### Needs your yes (approval strips)

- `h2` "Needs your yes". At its right, the "Check now" text button, moved from Documents (same handler, toast, live-region copy and 409/429 messages as `Dashboard.tsx` `checkNow()`; it invalidates `['overview']`).
- One `.vault-well` strip per `overview.attention` item, all of them (no cap), 12 px apart. Each strip has three parts:
  1. **Extracted summary**, 15 px medium, with amounts and dates in `.vault-ledger`.
  2. **Verbatim source line**, when the item has `source`: `L{line}` then the text exactly as stored, in muted `.vault-ledger` (`#8C8C93`), truncated to one line with the full text in `title`.
  3. **One action**: an outline button with sharp 6 px corners, at the right on desktop and full-width under the text on phones, at least 44 px tall.

| Kind | Extracted summary | Action | Target |
| --- | --- | --- | --- |
| `bill_unconfirmed` | "{title} · €{amount} due {d MMM}" (parts that were not read are omitted) | "Confirm bill" | Link to `/app/documents/{id}?tab=info#bill-review-heading`, `state: { from: 'overview' }`. Lands on Bill review with its heading focused; the owner confirms there with the existing flow. |
| `reminder_pending` | "{title} · remind {d MMM} · €{amount} due {d MMM}" | "Approve reminder" | Link to `#bill-reminder-heading`. Lands on the Reminder panel showing the exact proposal; the owner approves there with "Approve and save". **The Overview never approves.** |
| `split_stale` | "{title} · €{amount} · the bill changed after the split" | "Update split" | Link to `#bill-split-heading`. Lands on Bill split. |
| `processing_failed` | "{title} · could not be read" | "Read details again" | Button in place. It calls `retryDocumentProcessing(id)` (a full re-read, because a failed document has no text to re-read details from), shows "Reading again…", and invalidates `['overview']`. The strip leaves when processing starts. On error, toast "Could not retry processing. Try again." |
| `warranty_ending` | "{title} · warranty ends {d MMM yyyy}" | "View document" | Link to `/app/documents/{id}`, `state: { from: 'overview' }`. |

- **How the owner returns:** the detail page's "Overview" breadcrumb or back button (Task 2), the browser back button, or the menu. `useOverview` refetches on mount, so the strip the owner just resolved is gone on return, and the LED, pill and brief update with it. The bill panels' save logic does not change.
- **No items:** one line, "Nothing needs your yes.", with an emerald LED dot.

### Coming up (60-day archival ledger)

- `h2` "Coming up". Groups: "This week" (today to Sunday), "Next week" (the following Monday to Sunday) and "Later" (the rest of the 60 days). Empty groups are hidden.
- A vertical ledger. A fixed 92 px `.vault-ledger` date column ("Thu 20 Nov") and a 1 px `--vault-hairline` timeline rule with a 5 px node per row. Then the title (15 px) and, on the right, the amount in `.vault-ledger`. The whole row links to the document with `state: { from: 'overview' }`.
- Each row carries a provenance tag, 11 px uppercase tracking, hairline pill:

| Kind | Detail | Tag |
| --- | --- | --- |
| `bill_due`, confirmed | "Due" + amount | "Confirmed" (emerald text `#7EEDB0`) |
| `bill_due`, not confirmed | "Due" + amount (if read), and the source line under it in muted `.vault-ledger` | "From document" (`#C9C9CF`) |
| `renewal` | "Renewal" and the source line | "From document" |
| `contract_end` | "Term ends" and the source line | "From document" |
| `warranty_end` | "Warranty ends" | "Saved" (`#C9C9CF`) |

- **None in 60 days:** "No due dates, renewals or warranty ends in the next 60 days." plus, when `next_after_window` exists, "Next: {title} on {d MMM yyyy}" as a link.

### Right rail (desktop ≥ 1280 px; below 1280 px it stacks under the left column, and Recent activity stays on phones)

- **Recent DocBot activity** (`h2` "Recent activity"): `overview.recent` as compact chips, one per line, each a link to its document (`state: { from: 'overview' }`).
  - A chip is a hairline pill, 32 px, holding an outcome dot, "{title}", a muted " · ", then `outcome_label`. The title truncates first.
  - Dot colour by `outcome`: `due_date_flagged` amber; `bill_confirmed`, `warranty_added`, `renewal_found`, `term_end_found` and `ready` emerald; `processing` blue, pulsing (static under reduced motion); `failed` `#FF9A9A`.
  - Example: "Linkline Broadband bill — November 2026 · Due date flagged".
  - Footer link "All documents".
- **Vault index** (`h2` "Vault index"; not shown on phones): one column. Each kind with `counts[kind] > 0`, in the fixed order Bill, Insurance, Warranty, Receipt, Contract, Manual, Other. Labels are plural: "Bills", "Insurance", "Warranties", "Receipts", "Contracts", "Manuals", "Other". Each row has the count right-aligned in `.vault-ledger` and links to `/app/documents?type={Kind}`. The last row reads "All documents" with `counts.total` and links to `/app/documents`.

### States

| State | What shows |
| --- | --- |
| Loading | Header with `DocBotMark` (idle face) and an idle LED reading "Checking…", the greeting and the command bar render at once. Each section shows three 12 px skeleton bars with `aria-busy="true"`. No spinner. |
| Error | The pill reads "Status unavailable" with an idle LED. Under the brief: "Could not load your overview." and a "Try again" button that refetches. The command bar stays usable. |
| **Empty vault** (`counts.total == 0`) | Header: `DocBotMark` (idle face), idle LED "Vault empty", greeting. Then a centred `.vault-well` drop zone (min 240 px tall desktop, 200 px phone) holding a status line in `.vault-ledger`: "DocBot reads due dates, renewals and warranty end dates automatically." Under it, the line "Drop a bill, receipt or policy here" and the `.vault-key` button "Choose files", which opens a hidden `input[type=file]` with the Upload page's `accept`. Dropped or chosen files go to `/app/upload` with `state: { files }` (Task 2), where they are queued. The zone highlights its hairline on drag-over and announces "Release to add files". There is no command bar and no other section. |
| **Calm** (documents exist, `attention == []`, `upcoming == []`) | Emerald LED "All caught up". The brief reads "Nothing needs you this week." plus "Next: {title} on {date}." when `next_after_window` exists. The command bar and its three chips are the focal point, with 24 px more space above and below than in other states. Needs your yes shows "Nothing needs your yes."; Coming up shows its none-in-60-days line. Recent activity and Vault index render as usual, so the page is never blank. |
| Processing | Blue pulsing LED "Reading {p} documents" when nothing needs a yes. The brief gains " Reading {p} new documents." Recent activity shows blue processing chips. The overview polls (PR 3). |

### Accessibility

- One `h1`. Every section is an `h2` with `aria-labelledby`. Strips, ledger rows and chips are list items in `ul`s.
- Navigation actions are links. "Read details again", "Check now", send and "Choose files" are buttons.
- The pill text is real text, not CSS content. The LED never carries meaning alone.
- The retry, check and drop results are announced in one polite live region.
- Visible focus everywhere. AA contrast. No motion under `prefers-reduced-motion`.

- [ ] **Tests first** (`Overview.test.tsx` with a mocked overview; `vaultBrief.test.ts`):
  - **Live-run scenario:** amber pill "2 need your yes". Brief line 1 is "2 need your yes: {first bill's title} to confirm, and 1 more." Two strips with "Confirm bill" links to `#bill-review-heading` carrying `from: 'overview'`. The broadband strip shows "€45.00 due {d MMM}" and the source line `L{n} Payment due date: {date}` exactly as in the mocked `source`. Coming up puts the broadband bill under "This week" with a "From document" tag and the renewal under "Later" with its source line. Recent activity shows "Due date flagged", "Warranty added" and "Renewal found" chips.
  - A pending reminder shows "Approve reminder" linking to `#bill-reminder-heading`, and no approve control exists on the page.
  - A failed document shows "Read details again", which calls `retryDocumentProcessing`.
  - Calm: emerald "All caught up", the brief with "Next:", the three chips.
  - Empty: idle "Vault empty", the drop zone, no command bar; dropping two files navigates to `/app/upload` with them.
  - Processing-only: blue "Reading 1 document".
  - Error and retry.
  - The brief's grammar for 1 and 3 items, and the "This week" vs "Next" rule across a Sunday/Monday boundary.
  - Phone (390 px): section order, no Vault index, no Upload in the header.
  - Vault index links to `/app/documents?type=Bill`.
- [ ] Commits: `Add light-theme values for the vault materials`, `Open the Overview with DocBot's brief and command bar`, `Show what needs the owner's yes as approval strips`, `Show the 60-day ledger and DocBot's recent activity`, `Show the empty and calm vault`

## Task 4: Move "Check now", update the e2e suite

> **Revision 4:** "Check now" moves in 4b-2. The e2e edits below are replaced by Revision 4's "Tests" list, which has the current line numbers, the extra specs and `verify-docvault`'s `support.ts`. `overview.spec.ts` starts in 4b-1 and grows in 4b-2 and 4b-3.

**Files:** `frontend/src/pages/Dashboard.tsx` (remove "Check now"; the Needs attention panel stays until PR 5), `frontend/e2e/*.spec.ts`.

- **Allowed e2e edits** (grep before each):
  - Sign-in assertions that expected `heading 'DocBot'` on `/app` (`accessibility.spec.ts:57,93,117`, `app.spec.ts:56,68`) expect `heading level 1` matching `/^Good (morning|afternoon|evening)/`.
  - `redesign-screens.spec.ts:123` shoots `home` on `/app` with the Overview heading, and adds `docbot` on `/app/ask` with `heading 'DocBot'`.
  - `docbot.spec.ts:157,182` press "Check now" on the Overview (`/app`) instead of Documents; the bill-row assertions after it are unchanged.
  - Any step that clicked the old "Ask" item opens "DocBot" instead.
  - Steps that locate the DocBot mascot inside `/app` keep locating it, or the status text (Revision 3).
- New `e2e/overview.spec.ts` (second account; synthetic documents drawn as in `fixtures/redesign/documents.ts`):
  - after the October bill is read, the Overview shows the amber pill and a "Confirm bill" strip with its source line
  - clicking the strip lands on Bill review with focus on its heading, and the "Overview" breadcrumb returns to `/app`
  - after confirming, the strip is gone and the pill count drops by one
  - a chip question lands on `/app/ask` as the first message
  - axe passes on `/app` at 1366 and 390 px, with no sideways scroll at 390 and 320 px
- [ ] Commit: `Check the Overview end to end`

## Task 5: Proof, review and PR (Revision 4)

Each of 4b-1, 4b-2 and 4b-3 follows Revision 4's "Proof and review": the repo gates, `verify-docvault` (`up`, `doctor`, `drive.mjs`, `down`) with screenshots and recordings under `evaluation/visual-proof/<branch>/` (Git-ignored, never committed), the builder's own look, `design-reviewer`, then `reviewer`, with both full reports shown to the owner before the PR opens. The old `evaluation/dashboard-redesign/` folder and its file names are retired. The states to cover, across the three PRs:

| State | PR | Viewports |
| --- | --- | --- |
| Populated (two unconfirmed bills), dark and light | 4b-1 header and command bar; 4b-2 strips; 4b-3 ledger and rail | 1366×768, 390×844, 320×700 (dark) |
| Loading and error | 4b-1 | 1366×768, 390×844 |
| Empty vault | 4b-1 interim; 4b-2 drop zone | 1366×768, 390×844 |
| Calm | 4b-2 | 1366×768, 390×844 |
| Processing | 4b-3 | 1366×768 |
| Tab bar with four tabs, DocBot's bar on `/app/ask`, the palette with "Overview" | 4b-1 | 390×844, 320×700 |
| A bill opened from a strip, back to the Overview | 4b-2 | 1366×768, 390×844 |

## Acceptance checks

| # | Check | Verified by |
| --- | --- | --- |
| 1 | `/app` shows the agent header with LED pill and brief, the top command bar, Needs your yes, Coming up, Recent activity and Vault index, all from one overview request | `Overview.test.tsx`; `overview.spec.ts` |
| 2 | Each strip shows the extracted summary, the verbatim source line when one exists, and the one action and target in the table; the Overview never approves a reminder or saves a bill | `Overview.test.tsx`; Reviewer |
| 3 | The LED and pill follow attention > processing > clear > empty, and the menu, bell and pill use the same words | Task 1 tests |
| 4 | From a bill opened on the Overview, the owner returns with the "Overview" breadcrumb and the resolved strip is gone | `overview.spec.ts` |
| 5 | Empty, calm, processing, loading and error states render as specified | `Overview.test.tsx`; screenshots |
| 6 | The brushed-platinum key appears once per screen; inside `/app`, DocBot's mascot appears only at the places listed in Revision 3, each with the status LED; no rivets, padlocks or container gradients | Reviewer; screenshots; Task 1 test |
| 7 | DocBot is one chat at `/app/ask`; a question or chip from the Overview arrives there without entering the URL; Documents has no "Ask" button | Task 2 tests |
| 8 | Four primary menu items on desktop and phone; axe clean; no sideways scroll at 390 and 320 px | `AppNav.test.tsx`; `overview.spec.ts` |
| 9 | Kept copy, `SafeDoor` tests and every reminder test unchanged | Reviewer; gates |
| 10 | (Revision 4) On phones: four tabs that fit at 320 px with DocBot's mascot on `/app/ask`; the bar reads "Overview" with the greeting as the one visible `h1`; a document opened from the Overview goes back to it; the page ends 16 px above the bottom menu | `AppNav.test.tsx`; `phone.spec.ts`; proof |
| 11 | (Revision 4) The Overview and the LEDs pass AA contrast in light and dark, with no hard-coded colour in Overview components | `overview.spec.ts` (axe, both themes); Reviewer; proof |
