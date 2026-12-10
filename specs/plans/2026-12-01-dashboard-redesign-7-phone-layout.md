# Dashboard Redesign, PR 7: A Phone Layout That Keeps the Desktop Design

**Status:** approved by the owner on 1 December 2026, with decisions M1–M6 as recommended. **Revision 1 (1 December):** light-mode tint, destructive and secondary colours that pass 4.5:1, and the tint on plain buttons only. **Revision 2 (1 December, owner-approved):** the phone keeps the desktop design and only its layout adapts, to a premium look, feel and motion standard. It replaces M3–M5, Revision 1 and every iOS-specific look in this plan; see "Revision 2" below, which governs where it and the original text differ. Split into PR 7a (Tasks 1–3) and PR 7b (Tasks 4–5) on 1 December. **Revision 3 (2 December, owner-approved):** the default status bar, and one visible title per phone screen; see "Revision 3" below. **Revision 4 (2 December, owner-approved):** one More button on DocBot's phone bar; see "Revision 4" below. **Revision 5 (2 December, owner-approved):** a confirmation before deleting a conversation, on phone and desktop, and sheets that fit their content; see "Revision 5" below. **Revision 6 (3 December, owner-approved):** where toasts sit on phones and beside DocBot's composer; see "Revision 6" below. **Revision 7 (5 December, owner-approved):** Settings and Profile fitted to phones, toasts above DocBot's phone composer, the focus fade built as a ring that fades in, and the document page's delete on the app's confirmation; see "Revision 7" below. PR 7a merged on 3 December as `7bb7acd` (PR #56, reviewed head `6cf6dc9`); PR 7b (Tasks 4–5, the 7b motion and Revisions 5–7) is being built. Shared diagnosis, decisions D1–D7 and global constraints: see `2026-11-22-dashboard-redesign-1-extraction.md`, section "Programme".

**Issue:** `Part of #48`.

**Why:** reviewing the PR 4a screenshots on 1 December, the owner asked that the phone layout "look and feel like an Apple/iOS app", following Apple's own mobile design guidelines (the Human Interface Guidelines, HIG). They then clarified that this iOS look must fit every phone, iPhone and Android alike.

**Sequence:** PR 4a → **PR 7** → PR 4b → PR 5. PR 4b's and PR 5's phone layouts were written before this direction. After PR 7 merges, the Architect writes a short revision to each so that they are built from PR 7's parts (see "What changes for 4b and 5").

**Start condition:** PR 4a has merged (DocBot's menu item with `DocBotMark` and `StatusLed`, `vault.css`, `/app/ask`).

**Goal (original; Revision 2 replaces the look):** below 1024 px (the width where `AppNav` already switches to its phone layout), every `/app` screen uses iOS structures: a translucent tab bar, large titles that collapse into the navigation bar as you scroll, back buttons on pushed screens, inset grouped lists, bottom sheets and action sheets instead of pop-over menus and centred dialogs, 44 pt touch targets, the system font, iOS colours in light and dark, and respect for the notch and home indicator. The same iOS design shows on every phone, iPhone or Android, with no platform detection: layout follows the screen width only, and it fits every width from 320 px to 430 px. The desktop layout (1024 px and wider) does not change.

Frontend only.

**Size seam:** if the build passes about 300 lines of application code, split at Task 3/Task 4 into PR 7a (tokens, tab bar, navigation bar, account sheet) and PR 7b (sheets and action sheets on the existing menus and dialogs, and large titles on the remaining pages). No other split.

## Revision 2 (1 December): the desktop design, adjusted for phones, to a premium standard

**Why:** the owner clarified that "look and feel like an iOS app" meant the components should fit every phone, not that DocVault should copy Apple's design. The phone view keeps the desktop design and only its layout adapts. They then set the bar: the app should look, feel and animate premium, in the way Meta's Muse, Grok and T3 Code do. This plan takes qualities from those products only: no names, logos, branding or copied layouts.

**What the phone looks like:** exactly the desktop.
- The Geist font, the app's own colour tokens in light and dark (with their existing contrast), `vault.css` (the LEDs, the platinum key once per screen, `.vault-well`) and `DocBotMark` with `StatusLed`.
- The desktop's buttons, borders, surfaces, popover and card styles.
- **Removed:** the `--ios-*` colour tokens, the system font stack, iOS blue, translucent blurred bars, collapsing large titles, iOS inset grouped list styling and iOS action-sheet styling. `ios.css` is deleted. M3, M4, M5 and Revision 1 no longer apply; M1, M2 and M6 stand.

**What adapts for phones (below 1024 px):**

| Part | On phones |
| --- | --- |
| Bottom menu (`TabBar`) | The phone's existing bottom menu, styled like the desktop menu (selected item in `--foreground`, others `--muted-foreground`), each item at least 44 px with the bottom safe area below. A selected marker slides between items. |
| Top bar (`NavBar`) | Compact, on `bg-background` with a bottom border: the page title, a back button on pushed screens (document detail; the account sheet's pages), and search, bell and account. No large title and no collapse: `useLargeTitle` is deleted, and each page keeps its own `<h1>`, sized for phones (`text-2xl`). |
| Menus and dialogs | Open as bottom sheets (`Sheet`) styled with the desktop's popover and card tokens: the account menu (7a), and the row "…" menu, notifications, command palette, Settings and quick preview (7b). The row menu's sheet lists the same actions as rows in the desktop menu style, with Delete in the app's destructive colour and a Cancel row. |
| Lists inside sheets | `GroupedList` keeps its structure (sections, 44 px rows, chevrons for navigation) with the desktop look: rows separated by `--border` hairlines on the card surface, section labels in `--muted-foreground`. |
| Fit | No sideways scroll from 320 to 430 px; every target at least 44 px; safe areas, `dvh`, the keyboard (`interactive-widget`), Android's back closing a sheet first, and the `index.html` meta, all as already planned. The `theme-color` values follow the app's own background tokens. |

**Premium feel (all `/app` screens on phones):**
- **Chat first:** on DocBot's page, the composer is pinned above the bottom menu, rounded, with suggestion chips above it when the thread is empty. The thread runs edge to edge under a minimal header.
- **Restraint:** dark, mostly monochrome surfaces, hairlines rather than boxes, one platinum key per screen, and colour only in the status lights and destructive actions.
- **Approvals in plain sight:** anything that needs the owner's yes is a clear card with its buttons on it, never only inside a menu.
- **Type and spacing:** Geist with tighter heading tracking; `tabular-nums` for amounts and dates; 16 px screen edges; 24 px between sections.
- **Polish:** no layout shift while loading, skeletons rather than spinners, nothing under a notch, home bar or keyboard.

**Motion standard (CSS only, no new dependency):**

Motion tokens go in `index.css`:
- `--ease-out-soft: cubic-bezier(.2,0,0,1)`
- `--ease-spring`: a CSS `linear()` spring with a slight settle, falling back to `cubic-bezier(.32,.72,0,1)` where `linear()` is unsupported
- `--dur-fast: 120ms`, `--dur-base: 200ms`, `--dur-slow: 340ms`

| Where | Motion | PR |
| --- | --- | --- |
| Page changes | The existing 180 ms view-transition cross-fade with an 8 px rise; phone tab switches use the same | already in place |
| Sheets | Rise on `--ease-spring` over `--dur-slow`, dim fades over `--dur-base`. Dragging follows the finger 1:1 and resists past the top. A downward flick faster than 0.5 px/ms, or a drag past 25%, dismisses. | 7a |
| Bottom menu | The selected marker slides to the tapped item on `--ease-spring` | 7a |
| Press | Buttons, rows and tabs scale to 0.98 over `--dur-fast` and spring back | 7a |
| First load of lists and sections | Items fade up 12 px, 30 ms apart, at most 8, once per visit, never on a background refetch | 7b |
| Loading | Content-shaped skeletons with a soft opacity pulse, no spinners | 7b |
| DocBot | New messages slide and fade in; a three-dot indicator while it writes; the status light fades between colours; the mascot's blink and bob stay | 7b |
| Bell and toasts | The badge pops (scale 0.6 to 1 on `--ease-spring`) when the count rises; toasts spring up from the bottom | 7b |
| Focus | Focus outlines fade in over `--dur-fast` | 7b |

Motion rules:
- Animate only `transform` and `opacity`, never size or layout.
- `will-change` only while an animation runs.
- Everything stops under `prefers-reduced-motion`; the existing global rule in `index.css` stays the safety net.
- The 7b motion applies on desktop too: desktop's layout and look do not change, only its motion.

**How this maps onto the tasks:**
- `components/ios/` becomes `components/phone/`. `ios.css` is deleted. Phone-only rules that remain (safe areas, 44 px targets, sheet positioning) go in `components/phone/phone.css`, using the app's tokens.
- **Task 1:** the tab bar as above.
- **Task 2:** the compact top bar with the back button. No large titles.
- **Task 3:** `Sheet` and `GroupedList` restyled, plus the account sheet, plus the 7a motion.
- **Task 4:** the sheets as above, with the desktop menu look.
- **Task 5:** becomes "Phone headings and the shared motion": each remaining screen keeps one `<h1>` sized for phones and gets the back button where it is a pushed screen, plus the 7b motion.
- **Tests:** tests that pinned iOS colours, the system font, large titles or `useLargeTitle` are replaced by tests of the desktop tokens on phones, the back button and the motion rules:
  - the press class is present
  - reduced motion removes the transitions
  - list entrances run once and not on refetch
- **Visual proof:** as planned, plus short screen recordings (headless Playwright `recordVideo`, 390×844) of the sheet open, drag and flick dismiss, a tab switch, and (7b) a list's first load and the bell badge pop. The Reviewer checks motion against the table above from them. Any jump, stutter, layout animation or motion under reduced motion counts as a finding.
- **Acceptance checks:**
  - Check 1 reads "a bottom menu, a compact top bar and back buttons on pushed screens, in the desktop design".
  - Check 4 reads "the desktop colour tokens on phones in light and dark; reduced motion, reduced transparency and more contrast honoured".
  - Check 6 reads "desktop layout and look unchanged; desktop gains only the 7b motion".
  - New check 8: "motion follows the Revision 2 table, animates only transform and opacity, and stops under reduced motion (tests; recordings; Reviewer)".

## Revision 7 (5 December): Settings and Profile on phones, toasts on DocBot's phone page, the focus fade

From PR 7b's first review round (design H1, M6 and M8; code M2). It belongs to 7b. This section governs where it and the text above differ.

**Files:** `pages/Settings.tsx`, `pages/Profile.tsx`, `components/Toast.tsx`, `pages/AskAI.tsx`, `pages/DocumentDetail.tsx`, their tests.

- **Settings (below 1024 px).** Today the 224 px sidebar sits beside the content inside the 390 px sheet, so fields and the email run off the edge.
  - The sidebar is replaced by a segmented row of the same three sections ("General", "Household", "Account") at the top of the sheet: full width, 44 px tall, each item `role="tab"` inside `role="tablist"`, with the active one on the desktop's active-nav fill. The "Settings" eyebrow label goes; the sheet's own title says it.
  - The content is one column with 16 px edges (`p-4`), and labels sit above their fields. No content changes.
  - From 1024 px the sidebar layout stays exactly as today.
- **Profile (below 640 px).** The avatar and stat-icon chips get `shrink-0`. The header stacks: the avatar above the name and email, left-aligned. The three stats stay in three columns, without their icons, with the label under the number. The rest is unchanged.
- **Toasts on DocBot's phone page (amends Revision 6).** DocBot's page sets `--toast-bottom` at every width, to the distance from the viewport's bottom to the composer's top, plus 12 px on phones and 16 px on desktop. On phones the stack's bottom becomes `max(calc(var(--phone-tabbar-height) + 12px), var(--toast-bottom, 0px))`, so a toast sits above whichever is higher, the bottom menu or the composer. Desktop reads `var(--toast-bottom, 24px)` as before.
- **Focus outlines fade in (owner's choice, 5 December).** The "Focus" row of the Revision 2 motion table stands. Under `prefers-reduced-motion: no-preference`, the focus ring is drawn on a `::after` of the focused control and fades in by opacity over `--dur-fast` on `--ease-out-soft`. It looks exactly like today's ring: 2 px, `var(--foreground)`, 3 px offset. Controls that already use `::after`, or whose parent clips with `overflow: hidden`, keep today's instant outline; the PR lists them. Under reduced motion, and wherever the pseudo-element can't apply, today's outline shows at once. Focus moves exactly as it does today, so only the ring's look changes.
- **Deleting from a document's page** uses the app's own confirmation (the `useConfirm` 7b adds) instead of `window.confirm`, with the existing copy "Are you sure you want to delete this document?" and a destructive "Delete". This puts every delete in the app on one pattern. Recent chats' row menu staying a dropdown on phones is left as is.
- [ ] **Tests first:** at 390 px Settings shows a three-item tablist and no element wider than the viewport, and switching tabs shows each section; at 1366 px the sidebar is unchanged. Profile's avatar is 80 × 80 at 390 px. On DocBot's page at 390 px the toast stack's bottom is at least the composer's top edge plus 12 px from the viewport's bottom. Deleting from a document's page opens the app's confirmation, and cancelling keeps the document. The focus ring's fade animates only opacity, sits inside the reduced-motion query, and has a recording with a frame strip of Tab moving through the bottom menu and a form.
- [ ] Commit: `Fit Settings and Profile to phones and keep toasts above DocBot's composer`

## Revision 6 (3 December): where toasts sit

From PR 7a's design review. It belongs to 7b and lands with the toast motion in the Revision 2 table ("Bell and toasts"). This section governs where it and the text above differ.

**Files:** `components/Toast.tsx`, `pages/AskAI.tsx`, `Toast.test.tsx`.

- Today the stack is `fixed bottom-6 right-6` with `min-w-[280px]` at every width. On phones it covers the bottom menu, and on DocBot's desktop page it overlaps the composer by about 6 px near Send.
- **Phones (below 1024 px):** the stack sits 12 px above the bottom menu (`bottom: calc(var(--phone-tabbar-height) + 12px)`), centred, with 16 px side margins (`left: 16px; right: 16px`, items `max-width: 24rem; margin-inline: auto`). `min-w-[280px]` goes.
- **Desktop:** the stack keeps `right: 24px` and reads `bottom: var(--toast-bottom, 24px)`. DocBot's page sets `--toast-bottom` on `document.documentElement` to the composer's height plus 16 px (a `ResizeObserver` on the composer, removed on unmount), so a toast never covers the composer or Send.
- [ ] **Tests first:** at 390 px the stack's bottom is the tab bar height plus 12 px and it has no `min-width`; on DocBot's page at 1366 px, `--toast-bottom` equals the composer's height plus 16 px and is removed after leaving the page.
- [ ] Commit: `Keep toasts clear of the bottom menu and DocBot's composer`

## Revision 5 (2 December): confirm before deleting a conversation, and sheets that fit their content

Two findings from PR 7a's third-round reviews needed plan changes. This section governs where it and the text above differ.

**1. Confirm before deleting a conversation (code review M1, design review H1, rated High).** Revision 4 said Delete "keeps its confirmation", but neither desktop nor phone ever had one. The backend `DELETE` is permanent, with no undo, and on a phone Delete is a 44 px row directly under Rename.

- Every way of deleting a conversation asks first: DocBot's desktop ⋮, the phone More sheet (both through the shared `deleteCurrent()`), and Recent chats (`SearchChats.tsx`'s delete action).
- The question reads exactly "Delete this conversation? This can't be undone." Choosing Cancel changes nothing. Choosing Delete deletes as today.
- **For 7a:** use `window.confirm()`, matching how Rename already uses `window.prompt()`.
- **In 7b:** replace both browser dialogs with the app's own: a destructive confirmation (`ActionSheet` with a destructive Delete and Cancel) on phones, a small dialog on desktop, and Rename as a sheet or dialog with a text field.
- This is a deliberate desktop behaviour change. Acceptance check 6 ("desktop layout and look unchanged; desktop gains only the 7b motion") carries this one exception.
- **Tests:**
  - Each of the three delete paths calls the confirmation with that exact text.
  - Cancel makes no `DELETE` request and leaves the conversation in place.
  - Confirming deletes it and resets the page as it does today.

**2. Sheets that fit their content (design review M1).** The More sheet used the medium detent, so with a conversation open it was about a third empty, and with none open it showed two rows in a 480 px panel.

- `Sheet` gains a `detent: 'fit'` option. Its height follows its content, capped at the medium height, with the content scrolling past the cap.
- The More sheet and the account sheet use `fit`. Other sheets keep the detents this plan names.
- **Tests:** a `fit` sheet with two rows is shorter than a `medium` sheet. A `fit` sheet with more content than the cap stops at the medium height and scrolls.

**Notes for later (no change to 7a):**
- **7b, Task 4:** Activity, opened from the More sheet, still shows as a centred desktop dialog on phones. It becomes a sheet (design review L4).
- **7b, with the confirmation above:** Rename moves from `window.prompt()` to a sheet with a text field (design review L5).

## Revision 4 (2 December): one More button on DocBot's phone bar

PR 7a's second design review (M2) found that Revision 3 left out DocBot's conversation menu (⋮: pin, rename, delete). Built as a slim row above the thread, it read as an empty second header, about 10% of the thread at 320×700. This section replaces Revision 3's DocBot trailing buttons and governs where it and the text above differ.

- **DocBot's phone top bar (below 1024 px)** has three trailing buttons, each at least 44 px: **More** (`MoreHorizontal`, `aria-label` "More"), the bell, and account. Line 1 ("DocBot" with `StatusLed`) and line 2 (the status text) keep about 156 px at 320 px, so the status stays readable beside the LED.
- **More** opens a medium `Sheet` labelled "More", built from `GroupedList`:
  - **"This conversation"**: Pin (or Unpin), Rename and Delete, the same actions as the desktop ⋮. Shown only while a conversation is open. Delete is in the destructive colour and asks for confirmation (Revision 5).
  - **"DocBot"**: Activity and Recent chats, with the same targets as the desktop buttons.
- **Removed on phones:** the separate conversation-options row above the thread. The thread starts directly under the bar. Search stays out of this bar (Revision 3).
- **Desktop is unchanged:** the ⋮ stays at the header's top right, and Activity and Recent chats stay where they are.
- **Tests:**
  - On phones, DocBot's bar has exactly More, the bell and account.
  - More lists the conversation actions only while a conversation is open, and Activity and Recent chats always.
  - Each action does what the desktop control does.
  - No options row renders above the thread.
  - At 320 px the status text is not truncated to an ellipsis alone.

**Notes from the owner's choices on the second-round reviews (no change to 7a):**
- **7b, Task 5:** Warranties, Search, Profile and Recent chats get their back button and a single visible title on phones (code review M2). 7a's PR description names this as left for 7b.
- **7b, shared sheet handling (Task 4):** besides the shared Escape stack (Revision 3), guard the race where a sheet closes during a navigation and its `history.back()` lands after the new page (code review L6).
- **Polish brief:** a stronger press on bottom-menu items than 0.98 (design review L7).
- **Follow-up tickets, pre-existing on `main`:** a white flash on a cold load, with `theme-color` following the OS rather than the in-app theme (design review L9); "View original bill" crowded against the tab strip, desktop too (design review L10).

## Revision 3 (2 December): the status bar and one title per phone screen

Two findings from PR 7a's code and design reviews needed plan changes. This section governs where it and the text above differ.

**1. Status bar (code review M1).** Do not add `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`. `index.html` serves every page. In an installed home-screen app, that style lays the status bar over the landing, login and register pages, which have no safe-area padding, and forces white status text that is unreadable on light backgrounds. Use the default status bar. Keep `viewport-fit=cover`: it takes effect only where `env()` insets are used, in `phone.css` under `/app`.

**2. One visible title per phone screen (design review M7).** Revision 2 showed the page title in the top bar and again as each page's `<h1>`.

- **Root screens (Documents, Upload, and later the Overview):** below 1024 px the top bar shows the title. The page's `<h1>` stays in the page as `max-lg:sr-only`, so each page keeps exactly one `<h1>` for assistive technology. Desktop is unchanged.
- **DocBot below 1024 px:** its page header row is hidden, and its `<h1>` stays `sr-only`. The top bar carries the header instead:
  - line 1: "DocBot" with `StatusLed`
  - line 2: the status text, small, truncated with an ellipsis when it does not fit
  - trailing buttons: Activity, Recent chats, the bell and account, each at least 44 px

  Search is left out of the bar on DocBot's page only, because the composer is that page's input. Five buttons would leave about 68 px for the title at 320 px; four leave about 112 px. The command palette stays in the bar on every other screen.
- **Pushed screens** (document detail and the account sheet's pages) keep the back button and the inline title. Their headings follow the same `max-lg:sr-only` rule wherever a visible heading would repeat the bar's title.
- **Tests:** each root screen and DocBot has exactly one `<h1>`, `sr-only` below 1024 px and visible at 1024 px and wider. DocBot's phone bar shows the status and the four trailing buttons, and no search button. No visible text repeats the bar's title on these screens at 390 px.

**Notes for later revisions (no change to 7a):**
- **7b (Task 4):** every sheet uses one shared Escape handler (a stack of open sheets), so Escape closes only the top sheet. Calling `stopPropagation` in one sheet's `document` listener does not stop the others.
- **4b:** the top bar's back label follows the `fromOverview` navigation state ("Overview" or "Documents").
- The low-contrast "Dismiss" on the move-suggestion card was fixed in PR 7a at the owner's choice, so it is not carried forward.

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

**`index.html`:** add `viewport-fit=cover, interactive-widget=resizes-content` to the viewport meta (the second makes Android's on-screen keyboard shrink the layout, so a sheet's field is never hidden behind it), `<meta name="apple-mobile-web-app-capable" content="yes">` and `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`. Replace the single `theme-color` with one per colour scheme (`#FFFFFF` light, `#000000` dark) so Android's status bar matches `--ios-bg`. Bars pad with `env(safe-area-inset-top)` and `env(safe-area-inset-bottom)`, which covers the iPhone notch and home indicator and Android camera cutouts and gesture bars. Heights use `dvh`, not `vh`, so the browser's own toolbars never cover the tab bar. **(Revision 3: leave out the `apple-mobile-web-app-status-bar-style` meta; keep the rest.)**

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
- [ ] PR `feature/dashboard-redesign-7a-phone-layout` and `feature/dashboard-redesign-7b-phone-layout`, `Part of #48`. Record the phone layout in `Repo_Current_State.md`.

## What changes for 4b and 5 (revisions written after PR 7 merges)

- **4b, the Overview on phones:** the title "Overview" in `NavBar` with its trailing buttons (Revision 3: one visible title; the back label follows `fromOverview`). Needs your yes, Coming up, Recent activity and the Vault index become `GroupedList` sections. The approval strips become grouped cells with their buttons at 44 px. The command bar takes the iOS search-field style. The LED pill and brief sit under the large title.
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
