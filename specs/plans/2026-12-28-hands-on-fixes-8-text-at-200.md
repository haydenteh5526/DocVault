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
