# Overview

The Overview is the signed-in home screen at `/app`. It opens with DocBot's agent header (head mark, status LED pill, desktop Upload vault key, visible local-time greeting `h1` and a deterministic two-line vault brief), the top command bar with up to three suggested questions (given extra vertical space in the calm state), the "Needs your yes" approval strips with "Check now", then "Coming up", "Recent activity" and, from 1024 px, "Vault index". Empty vaults show the idle "Vault empty" header and the centred drop zone ("Choose files") without the brief, command bar or any of those sections.

## Sub-features

- `overview-header` `DocBotMark`, `StatusLed` pill (same words as the menu and bell), visible `h1` greeting on desktop and phone, and deterministic brief.
- `overview-command-bar` `.vault-well` form (`Ask DocBot…`, disabled `Send to DocBot`) and up to three suggestions that hand questions to `/app/ask` via router state, never the URL. The server suggests only what the owner's documents can answer: two about the next confirmed bill, one about insurance, or none; gains 24 px extra space below only in the calm state.
- `overview-needs-your-yes` `Needs your yes` section with `Check now` at the right, one `.vault-well` strip per attention item (extracted summary, verbatim `L{n}` source line, and one link/action — never approving reminders directly), or `Nothing needs your yes.` with an emerald LED when clear.
- `overview-coming-up` `Coming up` ledger of the next 60 days, in `This week`, `Next week` and `Later` lists (weeks start Monday, local dates). Each row links to its document and shows the date, title, amount, a `From document`, `Confirmed` or `Saved` tag, and the `L{n}` source line for values read from the document. With nothing in the window it says so and links the next date after it.
- `overview-recent-activity` `Recent activity` chips (newest five documents with their outcome) and an `All documents` link. Processing chips pulse, except under reduced motion.
- `overview-vault-index` `Vault index` counts per kind, each opening `/app/documents?type={Kind}`, and `All documents`. Hidden below 1024 px. A legacy label such as `Sales Receipt` counts, and filters, as its kind.
- `overview-return-path` links from strips, ledger rows and activity chips pass `state: { from: 'overview' }`, giving desktop an `Overview` breadcrumb and phones a `Back to Overview` top-bar button while keeping the `Documents` tab selected.
- `overview-states` loading (`Checking…` + `aria-busy` skeletons in brief and `Needs your yes`), error (`Status unavailable` + `Try again`), calm (`All caught up` + calm spacing), and empty vault (`Vault empty` + centred `.vault-well` drop zone handing dropped or chosen files to `/app/upload`).
- `overview-nav` four primary destinations (`Overview`, `Documents`, `Upload`, `DocBot`) on desktop and phone, plus `Overview` first in the command palette.

## How to get to it (user POV)

- Default landing page after signing in (`/app`).
- Desktop: `Overview` at the top of the left sidebar, the DocVault wordmark, or `Overview` in the command palette (`Ctrl+K`).
- Phone: the `Overview` tab in the 4-tab bottom menu, or `Overview` in the Search sheet.

## Driving it with Playwright

Preconditions:

- Signed in as account 1 with onboarding skipped.
- One synthetic bill uploaded through the API (`verify-overview-<project>-<timestamp>.png`) and processed, so the Overview is populated.

- **Inspect the populated Overview.** Navigate to `/app`. `getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })` is visible, the LED pill shows `need(s) your yes`, `getByLabel('Ask DocBot')` is visible, and the `Needs your yes` region shows the bill strip with its verbatim `L{n}` source line and `Confirm bill` link. Shot `overview-populated`. Record `GET /api/v1/overview`.
- **Confirm the bill via the return path.** Click `Confirm bill`. URL becomes `/app/documents/<id>?tab=info#bill-review-heading`, `#bill-review-heading` receives focus, desktop shows the `Overview` breadcrumb, and phones show `Back to Overview` with the `Documents` tab selected. Shot `bill-from-overview`. Confirm the bill (`Review and confirm` -> `Check values` -> `Confirm and save`), then return via `Overview` / `Back to Overview`. URL becomes `/app` and the strip is gone. Shot `overview-after-confirm`. Record `GET /api/v1/overview`.
- **Check the ledger and rail.** On `/app` with the bill processed, the `Coming up` region shows the bill under the right week with its `L{n}` line, and the `Recent activity` region lists it with its outcome. At 1366 px the rail sits beside the left column and at 1024 px under it. Desktop: click `Bills` in the `Vault index` region. URL becomes `/app/documents?type=Bill`, `Filter by type, 1 selected` is visible, and the list holds as many documents as the index counted. Phone: the `Vault index` region is absent and the last link clears the bottom tabs. Open a ledger row and return by `Overview` / `Back to Overview`. `frontend/e2e/overview.spec.ts` asserts the layout.
- **Hand a suggestion to DocBot.** With the bill confirmed, click the first button in `getByRole('group', { name: 'Suggestions' })`, `When is <title> due?`. URL becomes `/app/ask` with an empty query string, the question, with its full title, appears as the first user message, and a thread id is stored in `sessionStorage` (`docbot-thread:*`). Shot `chip-handoff-docbot`. Delete the created conversation and bill in cleanup.

## Gotchas

- The greeting uses local time (`Good morning`, `Good afternoon`, `Good evening`); match `/^Good (morning|afternoon|evening)/` rather than a fixed phrase.
- An empty vault hides the command bar, brief, `Needs your yes`, `Coming up`, `Recent activity` and `Vault index`; arrange at least one document before testing those sections.
- Default `/app` theme is dark unless `localStorage.setItem('theme', 'light')` is set.
