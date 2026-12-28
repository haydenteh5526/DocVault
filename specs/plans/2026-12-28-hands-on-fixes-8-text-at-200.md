# Hands-on fixes 8: text at 200% on small screens

The last step from the hands-on test of 27 December 2026. Large browser text now switches the layout as a whole (PR #96), but some screens still can't be used at 200%. Frontend styles and layout only, from `main` with PR #98. No migration, route, dependency or new copy.

Goal: with the browser's own text size at 150% and 200%, every signed-in page and the sign-in pages can be read and used at 320×700, 390×844, 820×1180, 1366×768 and 1920×1080. Nothing overlaps, is cut off without a way to see it, or scrolls sideways.

**At the normal text size nothing changes at those five sizes.** That is as important as the goal. Prove it by comparing with the base commit.

## Known problems

| Where | Problem at 200% |
| --- | --- |
| A document or bill (`DocumentDetail.tsx`) | The fixed top part is taller than the screen, so the tabs can't be reached at 390 and 320 px. At 150% they are partly covered at 320 px |
| Its Ask AI tab | The list of messages is 0 px high at 1366×768 and 390×844, and the bottom menu can cover the message box |
| Its other parts | Tab labels overlap at 390 px. Edit confirmed values, the reminder's decision buttons, Key Information and Extracted Text run past the edge at 320 px |
| DocBot (`AskAI.tsx`) | The message box is so narrow at 320 px that its hint wraps one letter to a line. The Copy draft label is wider than its button |
| Sign-in (`Auth.tsx`) | The prompt, the email field and Continue with Email run 14 px past the right edge at 390 px |
| Documents (`Dashboard.tsx`) | The count crowds Upload at 320 px |
| Search (`Search.tsx`) | The hint is cut off at 320 and 390 px, and a match label runs 17 px past its card |
| Everywhere | 73 text sizes set in px don't grow, and typed text on phones stays at 16 px |

## Tasks

### 1. Text sizes in rem

Change every fixed text size in `src` to the same size in rem (13 px is 0.8125rem), including `landing.css`, `vault.css` and `badge.tsx`. The phone rule for fields becomes `max(16px, 1rem)`, so iOS still doesn't zoom in. Text drawn as part of a picture, such as the vault's own lettering, may stay in px with a comment saying why. Extend the guard in `cssRules.test.ts` to fail on a new fixed text size.

### 2. Short screens scroll as one page

"Short" is measured in rem, so it follows the text size: the phone layout and a height under 40rem. A 390×844 or 320×700 phone at the normal size is not short. At 150% or 200%, and in landscape, it is.

On a short screen, a document's page scrolls as one: its top part moves away with the page, the tabs stay at the top once reached, and each tab's content takes its natural height. In Ask AI, the message box stays above the bottom menu and the last message can be read above it. Nothing else about the page changes: Back, deep links to a section, focus and the scroll to a new reply still work.

Use one shared rule for this, not one for each tab. Use it for DocBot's page too if its list gets under about 8rem high.

### 3. Rows that wrap

Fix the other rows in the table with wrapping, `min-width: 0` or a rem size. Tab labels on a document may scroll sideways inside their own row if they can't fit, with the chosen tab in view. Buttons grow with their label and are never cut off. DocBot's box puts its two buttons on their own line when the text would get under about 10rem.

### 4. Look at every page

Go through every page, dialog, sheet, menu and message at 200% at 320 and 390 px, not only the table. Fix what the same means can fix, and list the rest.

## Tests first

- The guard for fixed text sizes.
- Browser tests with the browser's own text size at 200% (a launch setting; CSS on the page doesn't affect media queries) at 320×700, 390×844 and 1366×768: every tab of a bill can be opened, its last control can be reached and used, a question can be asked and its answer read, and sign-in works. No page is wider than the screen, checked on every page.
- The rule for short screens: not at 320×700 or 390×844 at the normal size, and yes at 150%.

## Proof

Folder `evaluation/visual-proof/fix-text-at-200/`: each row of the table before and after at 200%, at 320×700, 390×844 and 1366×768; the bill's four tabs at 150% and 200% at 390×844; one landscape phone; and the comparison at the normal size for every page at the five sizes.

## Out of scope

Zooming with two fingers, the mobile app, and any redesign.

## Revision 1

From the code and design reviews of `46b5342`. Tests first, one commit per step.

1. **The phone keyboard never switches the layout.** `index.html` lets the keyboard shrink the page, so at the normal size it crossed 40rem while the owner typed. The shell decides "short" in one place (`lib/shortScreen.ts`) and puts it on itself as a class, which `phone.css` reads. DocBot reads the same decision. No height query in rem anywhere else, with a guard test.
   - While an editable field has focus, a change of height alone changes nothing. A change of width or text size does. After the field loses focus, the shell decides again once the height has settled, and never while a finger is down.
   - A page opened with a field focused starts from the height without the keyboard if the browser gives it. Otherwise it stays as it is until the field loses focus.
   - The line under which the tabs and message box scroll away (20rem) is part of the same decision.
   - Browser test: at 390×844 and 320×700, at 100% and 200%, focus DocBot's box, a bill's Ask AI box and the tag field, take 336 px off the height, type, and give it back. The layout, scroll position, text and focus stay the same, and DocBot's suggestions stay where they are.
2. The 13 px rule in `landing.css` moves to rem, and the guard reads whole declarations over several lines.
3. `scroll-padding-top` only where there are tabs that stay at the top.
4. A failed document isn't a short screen. The chat scroll reads the shell's class.
5. The late-font scroll also stops on any input, and removes its listeners.
6. The flaky test waits for the restored chat's own scroll. Run 30 times under load.
7. The PR description names the other screens that change at the normal size: short phones such as 320×568, and any phone on its side.
8. The tag field stays inside its card.
9. The two-factor boxes are at least 44 px each and wrap to two rows of three when one row doesn't fit. This is approved at the normal size too, where they run past the edge at 320 px. Typing, pasting a code and Backspace still move through all six.
10. On narrow screens only: no decorative envelope, a smaller gap before a filter's count, and an opaque bar on the home page.
11. Proof of the reminder's two decision buttons at 320 px and 200%.

Then merge `main`, and run every check once on the final code. In the comparison at the normal size only the two-factor boxes at 320 px may differ.

## Revision 2

From the code re-check of `1686b87`.

1. A waiting change of height is decided as soon as no field is being edited, whether the field lost focus, was removed or was disabled. While a change waits, one check asks "is a field being edited now". Nothing is checked when nothing waits.
2. A press can't get stuck. Only touch and pen presses count, and leaving the window or tab, a context menu or a cancelled press ends them.
3. The two-factor boxes follow the width of their own frame. They make two rows whenever six boxes of 44 px don't fit. Checked from 320 to 1366 px at 100%, 150% and 200%: inside the frame and centred.
4. The window's own height counts as "the height without the keyboard" only on a device whose main pointer is a finger, so never for a desktop window.
   The browser's own bars are part of that height, so they are taken off: the bars last seen while no field was being edited, in the same direction if known. A page opened with a field focused has seen none, so a difference under 160 px is all bars, and a larger one is a keyboard with 100 px of bars.

A bill's Ask AI box stays hidden by the keyboard at 320×700 and the normal size, as on `main`, until it has been tried on a real phone.
