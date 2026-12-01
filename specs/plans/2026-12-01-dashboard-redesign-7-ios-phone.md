# Dashboard Redesign, PR 7: An iOS-Style Phone Layout for `/app`

**Status:** approved by the owner on 1 December 2026, with decisions M1–M6 as recommended. **Revision 1 (1 December):** light-mode tint, destructive and secondary colours that pass 4.5:1, and the tint on plain buttons only. Nothing in it is implemented. Shared diagnosis, decisions D1–D7 and global constraints: see `2026-11-22-dashboard-redesign-1-extraction.md`, section "Programme".

**Issue:** `Part of #48`.

**Why:** reviewing the PR 4a screenshots on 1 December, the owner asked that the phone layout "look and feel like an Apple/iOS app", following Apple's own mobile design guidelines (the Human Interface Guidelines, HIG). They then clarified that this iOS look must fit every phone, iPhone and Android alike.

**Sequence:** PR 4a → **PR 7** → PR 4b → PR 5. PR 4b's and PR 5's phone layouts were written before this direction. After PR 7 merges, the Architect writes a short revision to each so that they are built from PR 7's parts (see "What changes for 4b and 5").

**Start condition:** PR 4a has merged (DocBot's menu item with `DocBotMark` and `StatusLed`, `vault.css`, `/app/ask`).

**Goal:** below 1024 px (the width where `AppNav` already switches to its phone layout), every `/app` screen uses iOS structures: a translucent tab bar, large titles that collapse into the navigation bar as you scroll, back buttons on pushed screens, inset grouped lists, bottom sheets and action sheets instead of pop-over menus and centred dialogs, 44 pt touch targets, the system font, iOS colours in light and dark, and respect for the notch and home indicator. The same iOS design shows on every phone, iPhone or Android, with no platform detection: layout follows the screen width only, and it fits every width from 320 px to 430 px. The desktop layout (1024 px and wider) does not change.

Frontend only.

**Size seam:** if the build passes about 300 lines of application code, split at Task 3/Task 4 into PR 7a (tokens, tab bar, navigation bar, account sheet) and PR 7b (sheets and action sheets on the existing menus and dialogs, and large titles on the remaining pages). No other split.

## Scope

- **In:** the web app's signed-in area (`/app/*`) on phone widths, in iOS Safari and Android Chrome. The verification sizes are 390×844 (iPhone), 360×800 (a common Android size), 412×915 (Playwright's Pixel 7) and 1366×768 (desktop, to prove it is unchanged). No sideways scroll from 320 px up.
- **Out:** the Expo app in `mobile/` (it can get its own plan later). The landing and account pages (`/`, `/login`, `/register`, `/forgot-password`), which keep their SafeDoor and landing designs. Swipe actions on rows, long-press context menus, pull-to-refresh and haptics: all left out (the web on iOS cannot vibrate, and swipe gestures conflict with Safari's back swipe).

## Owner decisions (approve with the plan)

| # | Decision | Recommendation |
| --- | --- | --- |
| M1 | Platform | The web app only, as above. |
| M2 | Icons | Keep `lucide-react`, at 24 px with a 1.75 stroke in the tab bar and 17 px in rows, to sit close to SF Symbols. Apple licenses SF Symbols only for apps on Apple platforms, so they are not used on the web. |
| M3 | Type | On phones, `/app` uses the system font stack `-apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', system-ui, sans-serif` (San Francisco on an iPhone; the landing page already uses this stack). Desktop keeps Geist. |
| M4 | Tint colour (buttons, links, the selected tab) | iOS system blue: `#0A84FF` in dark mode, `#007AFF` in light. It is the clearest iOS cue for "tappable". The LED colours, the platinum key (once per screen) and `DocBotMark` stay as they are. **Alternative:** a monochrome tint (white in dark, black in light), which stays closer to the vault look but reads less like iOS. |
| M5 | Colours | iOS system colours on phones, in both themes (table below). In dark mode they replace `--vault-canvas` on phones; the vault materials (LEDs, the key, `.vault-well`) keep their values. |
| M6 | Every phone | One iOS design on iPhone and Android alike, chosen by width, never by user agent. On Android the font stack falls back to Inter (already loaded), which is close to San Francisco. Android's back button and back gesture go through browser history, so they behave like the bar's back button and close an open sheet first (each sheet pushes a history entry while open). |

## Materials

New `frontend/src/components/ios/ios.css`, imported by `App.tsx`. It applies under a class `.ios`, which `AppShell` sets on its root below 1024 px (from `useMediaQuery('(max-width: 1023.98px)')`).

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--ios-bg` | `#FFFFFF` | `#000000` | Plain screens (DocBot thread) |
| `--ios-grouped-bg` | `#F2F2F7` | `#000000` | Screens made of grouped lists |
| `--ios-cell` | `#FFFFFF` | `#1C1C1E` | Grouped cells, sheets |
| `--ios-cell-pressed` | `#D1D1D6` | `#3A3A3C` | Cell and button pressed state (`:active`) |
| `--ios-label` | `#000000` | `#FFFFFF` | Primary text |
| `--ios-secondary` | `rgba(60,60,67,.76)` (Revision 1) | `rgba(235,235,245,.6)` | Secondary text, unselected tab |
| `--ios-separator` | `rgba(60,60,67,.29)` | `rgba(84,84,88,.65)` | Hairlines (0.5 px on 2× and 3× screens, 1 px otherwise) |
| `--ios-tint` | `#0066CC` (Revision 1) | `#0A84FF` | M4 |
| `--ios-destructive` | `#D70015` (Revision 1) | `#FF453A` | Delete, Log out |
| `--ios-bar` | `rgba(249,249,249,.94)` | `rgba(22,22,24,.94)` | Tab bar and collapsed navigation bar, with `backdrop-filter: saturate(180%) blur(20px)` |

**Revision 1 (1 December): colours that pass contrast.** The builder found that the first light-mode values failed this plan's 4.5:1 rule: `#007AFF` measured 4.0 on white and 3.6 on `#F2F2F7`, `#FF3B30` 3.6 on white, and `rgba(60,60,67,.6)` 3.4 on white. White text on a filled blue button measured 3.65 on `#0A84FF` and 4.0 on `#007AFF`. The table above now holds the owner-approved light values:

- tint `#0066CC` (Apple's web link blue): 5.6 on white, 5.0 on `#F2F2F7`
- destructive `#D70015` (Apple's increased-contrast red): 5.4 on white
- secondary `rgba(60,60,67,.76)`: 5.3 on white, 5.0 on `#F2F2F7`

The dark values are unchanged and all pass. **Filled buttons** keep the app's current `--primary` (near-black or near-white). `--ios-tint` colours only text buttons, links, the back button and the selected tab, which is iOS's plain-button style. M4 otherwise stands.

**Type scale** (rem, so the browser's text-size setting scales it): Large Title 34/41 bold; Title 3 20/25 semibold; Headline 17/22 semibold; Body 17/22; Subheadline 15/20; Footnote 13/18; Tab label 10/12 medium. Body text inside `.ios` is 17 px.

**Behaviour rules inside `.ios`:**
- Every interactive element is at least 44×44 px.
- No hover styles. Pressed feedback is `--ios-cell-pressed` on `:active`, and `-webkit-tap-highlight-color: transparent`.
- `prefers-reduced-transparency`: bars become opaque (`--ios-cell`). `prefers-contrast: more`: separators at full opacity. `prefers-reduced-motion`: sheets and the title collapse appear without movement.
- No AA contrast regressions: every text colour on `--ios-bg`, `--ios-grouped-bg` and `--ios-cell` passes 4.5:1. Record the ratios in the PR.
- The existing `designGuard.test.ts` rules hold. Use `backdrop-filter` in CSS, not the banned blur utility classes.

**`index.html`:** add `viewport-fit=cover, interactive-widget=resizes-content` to the viewport meta (the second makes Android's on-screen keyboard shrink the layout, so a sheet's field is never hidden behind it), `<meta name="apple-mobile-web-app-capable" content="yes">` and `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`. Replace the single `theme-color` with one per colour scheme (`#FFFFFF` light, `#000000` dark) so Android's status bar matches `--ios-bg`. Bars pad with `env(safe-area-inset-top)` and `env(safe-area-inset-bottom)`, which covers the iPhone notch and home indicator and Android camera cutouts and gesture bars. Heights use `dvh`, not `vh`, so the browser's own toolbars never cover the tab bar.

## Task 1: Tokens and the tab bar

**Files:** new `components/ios/ios.css`, new `components/ios/TabBar.tsx` and `TabBar.test.tsx`, `components/AppNav.tsx`, `App.tsx`, `index.html`, tests.

- `AppShell` adds `.ios` below 1024 px and drops the `pb-14` on `<main>` in favour of the tab bar's real height (49 px plus the bottom safe area).
- `TabBar` replaces `AppNav`'s phone `<nav>`. It keeps `aria-label="Main navigation"` and `aria-current="page"`, because the e2e specs locate both.
  - It shows the same items as `AppNav`'s `primary` list (after 4a: DocBot, Documents, Upload; 4b adds Overview first).
  - Each item: icon above a 10 px label, the whole cell at least 49 px tall. Selected is `--ios-tint`; unselected is `--ios-secondary`. No pill or background on the selected item.
  - DocBot's item keeps `DocBotMark` (24 px, face from `markState`) with `StatusLed` as a corner badge, and its `aria-label` "DocBot, {status}".
  - Background `--ios-bar` with the blur, and a top hairline.
- [ ] **Tests first:** the tab bar renders the `primary` items in order, marks the current one with `aria-current` and the tint class, carries the DocBot status in its label, and is not rendered at 1024 px and wider.
- [ ] Commit: `Give the phone layout an iOS tab bar`

## Task 2: The navigation bar and large titles

**Files:** new `components/ios/NavBar.tsx`, new `lib/useLargeTitle.ts`, tests, `AppNav.tsx`, `pages/AskAI.tsx`, `pages/Dashboard.tsx`, `pages/Upload.tsx`, `pages/DocumentDetail.tsx`.

- `NavBar` replaces `AppNav`'s phone `<header>` (wordmark, search, bell, account). It is 44 px tall plus the top safe area.
  - **Trailing:** search (`aria-label` "Search commands"), the bell, and the account button (a 28 px round `UserRound`, `aria-label` unchanged). The wordmark is no longer shown on phones.
  - **Leading:** on a pushed screen, a back button: a chevron plus the parent's title ("Documents", or the `from` state's label once 4b adds "Overview"), in `--ios-tint`. It calls `navigate(-1)` when history has an in-app entry, otherwise it goes to the parent route.
  - **Centre:** an inline title (17 px semibold, `aria-hidden="true"`, because the page's `<h1>` is the accessible heading). It fades in and the bar gains `--ios-bar` and its hairline once the large title has scrolled out of view.
- `useLargeTitle()` watches the page's `h1[data-large-title]` with an `IntersectionObserver` and returns `{ title, collapsed }` for `NavBar`.
- **Root screens** (DocBot, Documents, Upload): each page's existing `<h1>` gets `data-large-title` and, below 1024 px, the Large Title style (34 px bold, 16 px side margin) as the first thing under the bar. "Upload Documents" reads "Upload" on phones; the desktop copy is unchanged.
  - DocBot's header row keeps its `StatusLed` and status text under the title.
- **Pushed screen** (document detail): no large title. The bar shows the back button and the document's title inline, always visible. The page's own heading stays for screen readers and desktop.
- [ ] **Tests first:** `useLargeTitle` reports `collapsed` when the observer says the title has left the viewport, and not before; the back button returns to the parent; the inline title is `aria-hidden`; each root screen has exactly one `h1`.
- [ ] Commit: `Collapse large titles into an iOS navigation bar`

## Task 3: Sheets, grouped lists and the account sheet

**Files:** new `components/ios/Sheet.tsx`, `components/ios/GroupedList.tsx`, tests, `AppNav.tsx`.

- `Sheet({ open, onClose, label, detent: 'medium' | 'large', children })`:
  - Bottom sheet on `--ios-cell`, 12 px top corners, a 36×5 px grabber, a 40% black dim behind.
  - Medium is about half the screen; large reaches 10 px below the top safe area.
  - Dismissed by tapping the dim, pressing Escape, dragging the grabber down more than 25% of the sheet's height, or the browser's back (Android back button or gesture, M6): opening a sheet pushes a history entry, and closing it any other way removes that entry.
  - `role="dialog"`, `aria-modal`, `aria-label`. Focus is trapped with the existing `useFocusTrap` and returns to the opener on close.
  - Enter and exit: 350 ms `cubic-bezier(.32,.72,0,1)`; none under reduced motion.
- `GroupedList`: `Section({ header?, footer?, children })` is an inset grouped block (16 px side margins, 10 px corners, footnote-size uppercase header in `--ios-secondary`). `Row({ icon?, title, detail?, accessory?: 'chevron' | ReactNode, destructive?, onSelect | to })` is at least 44 px tall, with a separator inset to the text and a 14 px `ChevronRight` in `--ios-secondary` for navigation rows.
- The phone account menu becomes a medium `Sheet` labelled "Account", holding:
  - the name and email at the top
  - a section with Profile, Search and Warranties (chevron rows)
  - a section with Settings and Theme
  - a separate section with a destructive "Log out"

  Desktop keeps its pop-over menu.
- [ ] **Tests first:** the sheet traps focus, closes on Escape, on a dim tap and on a long enough grabber drag (pointer events), returns focus to the opener, and shows no transition under reduced motion. The account sheet lists the rows above and "Log out" logs out.
- [ ] Commit: `Open the phone account menu as an iOS sheet`

## Task 4 (7b if split): Action sheets and sheets for the existing menus and dialogs

**Files:** new `components/ios/ActionSheet.tsx`, `components/DocumentRowMenu.tsx`, `components/DocumentPreviewModal.tsx`, `components/NotificationCenter.tsx`, `components/CommandPalette.tsx`, `App.tsx` (the Settings modal), tests.

- `ActionSheet({ open, onClose, title?, actions: { label, onSelect, destructive? }[] })`: a group of 57 px buttons (20 px, `--ios-tint`, or `--ios-destructive`), with a separate "Cancel" button below in semibold. Same dismissal and focus rules as `Sheet`.
- Below 1024 px only:
  - **The document row's "…" menu** opens an `ActionSheet` titled with the document's name, with the same actions in the same order. "Delete" is destructive, and its confirmation stays as today.
  - **Quick preview** opens in a large `Sheet` instead of a centred dialog.
  - **Notifications** open in a large `Sheet` labelled "Notifications", with the panel's sections as grouped lists. The bell badge is unchanged.
  - **The command palette** opens in a large `Sheet`, its field styled as an iOS search field (`--ios-cell-pressed` fill, 10 px corners, a magnifier, 36 px tall). The results are a grouped list.
  - **Settings** opens in a large `Sheet` instead of the 85vh centred dialog.
- Desktop keeps every current menu and dialog unchanged.
- [ ] **Tests first:** at phone width the row menu renders as an action sheet with the same actions, and Cancel closes it without acting; the preview, notifications, palette and Settings render inside `role="dialog"` sheets; at desktop width each renders as today.
- [ ] Commit: `Use iOS sheets for menus and dialogs on phones`

## Task 5 (7b if split): Large titles on the remaining screens

**Files:** `pages/Warranties.tsx`, `pages/Search.tsx`, `pages/SearchChats.tsx`, `pages/Profile.tsx`, tests.

- Each screen gets one `h1[data-large-title]` with its existing visible name ("Warranties", "Search", "Recent chats", "Profile"), so `NavBar` collapses it like the root screens. Reached from the account sheet, they are pushed screens: the bar's back button reads "Back".
- Their content lists use `GroupedList` where they are already lists of tappable rows. No other layout change.
- [ ] **Tests first:** each screen has exactly one `h1` with `data-large-title`; the back button is present on phones.
- [ ] Commit: `Give the remaining phone screens large titles`

## Task 6: Record, review and PR

- [ ] Gates: `npx tsc -b`, `npm run lint`, `npm test`, `npm run build`; Playwright `app.spec.ts`, `docbot.spec.ts`, `accessibility.spec.ts`, `redesign-screens.spec.ts`, and a new `e2e/phone.spec.ts` at 390×844 covering:
  - run at 390×844 and again with Playwright's `Pixel 7` device (Android user agent, 412×915)
  - the tab bar sits at the bottom with no sideways scroll at 320, 360 and 390 px
  - the browser's back closes an open sheet before it leaves the page
  - the Documents large title collapses into the bar after scrolling
  - the account sheet opens and "Log out" is reachable
  - (7b) a row's action sheet opens and Cancel closes it
  - the document page's back button returns to Documents

  Backend tests as a regression check.
- [ ] Visual proof (`AGENTS.md`), headless only, into `evaluation/visual-proof/<branch>/`:
  - **360×800 (Android), in dark:** Documents, DocBot and the account sheet, to prove the narrower Android width fits.
  - **390×844, in both light and dark:** DocBot (empty thread and with replies), Documents (top and scrolled with the title collapsed), Upload, document detail, the account sheet, and (7b) the row action sheet, preview, notifications, palette and Settings sheets.
  - **1366×768:** the same screens, to prove desktop is unchanged.

  Show the screenshots and the proof table to the owner before pushing.
- [ ] Reviewer: `reviewer`.
- [ ] PR `feature/dashboard-redesign-7-ios-phone` (or `-7a-` / `-7b-` if split), `Part of #48`. Record the phone layout in `Repo_Current_State.md`.

## What changes for 4b and 5 (revisions written after PR 7 merges)

- **4b, the Overview on phones:** a large title "Overview" with `NavBar`'s trailing buttons. Needs your yes, Coming up, Recent activity and the Vault index become `GroupedList` sections. The approval strips become grouped cells with their buttons at 44 px. The command bar takes the iOS search-field style. The LED pill and brief sit under the large title.
- **5, Documents on phones:** the filter sheet uses `Sheet`. Document rows become `GroupedList` rows that keep PR 5's two-line density. Select mode follows iOS ("Select" and "Done" in the bar).

## Acceptance checks

| # | Check | Verified by |
| --- | --- | --- |
| 1 | Below 1024 px, `/app` shows an iOS tab bar with tinted selection, a navigation bar with collapsing large titles, and back buttons on pushed screens | Tasks 1–2 tests; `phone.spec.ts`; screenshots |
| 2 | Phone menus and dialogs open as iOS sheets or action sheets with focus trapped and returned | Tasks 3–4 tests; `phone.spec.ts` |
| 3 | Every interactive element on phones is at least 44×44 px; no sideways scroll at 320, 360 and 390 px; axe clean | `phone.spec.ts`; `accessibility.spec.ts` |
| 4 | iOS colours in light and dark, with AA contrast recorded; reduced motion, reduced transparency and more-contrast are honoured | Reviewer; Task 3 test; PR record |
| 5 | Bars respect the notch, home indicator, Android cutouts and gesture bar; the keyboard never hides a sheet's field | `index.html` meta; reviewer; screenshots |
| 5a | The same iOS design on iPhone and Android, chosen by width only; Android's back closes an open sheet first | `phone.spec.ts` (390 and Pixel 7); Task 3 test |
| 6 | Desktop (1366×768) is unchanged | 1366 screenshots; existing specs pass unedited where they run on desktop |
| 7 | Kept copy and e2e locators (`Main navigation`, `aria-current`, the DocBot status label) unchanged | Reviewer; gates |
