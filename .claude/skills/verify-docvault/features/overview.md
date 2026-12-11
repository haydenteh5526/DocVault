# Overview

The Overview is the signed-in home screen at `/app`. It opens with DocBot's agent header (head mark, status LED pill, desktop Upload vault key, visible local-time greeting `h1` and a deterministic two-line vault brief), the top command bar with three prompt chips (given extra vertical space in the calm state), and the "Needs your yes" approval strips with "Check now". Empty vaults show the idle "Vault empty" header and the centred drop zone ("Choose files") without the brief, command bar or "Needs your yes".

## Sub-features

- `overview-header` `DocBotMark`, `StatusLed` pill (same words as the menu and bell), visible `h1` greeting on desktop and phone, and deterministic brief.
- `overview-command-bar` `.vault-well` form (`Ask DocBot…`, disabled `Send to DocBot`) and three prompt chips that hand questions to `/app/ask` via router state, never the URL; gains 24 px extra space above and below in the calm state.
- `overview-needs-your-yes` `Needs your yes` section with `Check now` at the right, one `.vault-well` strip per attention item (extracted summary, verbatim `L{n}` source line, and one link/action — never approving reminders directly), or `Nothing needs your yes.` with an emerald LED when clear.
- `overview-return-path` links from strips pass `state: { from: 'overview' }`, giving desktop an `Overview` breadcrumb and phones a `Back to Overview` top-bar button while keeping the `Documents` tab selected.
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
- **Hand a chip to DocBot.** Click `getByRole('button', { name: 'When is my next bill due?', exact: true })`. URL becomes `/app/ask` with an empty query string, the chip text appears as the first user message, and a thread id is stored in `sessionStorage` (`docbot-thread:*`). Shot `chip-handoff-docbot`. Delete the created conversation and bill in cleanup.

## Gotchas

- The greeting uses local time (`Good morning`, `Good afternoon`, `Good evening`); match `/^Good (morning|afternoon|evening)/` rather than a fixed phrase.
- An empty vault hides the command bar, brief and `Needs your yes`; arrange at least one document before testing those sections.
- Default `/app` theme is dark unless `localStorage.setItem('theme', 'light')` is set.
