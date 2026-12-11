# Overview

The Overview is the signed-in home screen at `/app`. It opens with DocBot's agent header (head mark, status LED pill, desktop Upload vault key, visible local-time greeting `h1` and a deterministic two-line vault brief) above the top command bar and three prompt chips. Empty vaults show the idle "Vault empty" header and a direct Upload link without the brief or command bar.

## Sub-features

- `overview-header` `DocBotMark`, `StatusLed` pill (same words as the menu and bell), visible `h1` greeting on desktop and phone, and deterministic brief.
- `overview-command-bar` `.vault-well` form (`Ask DocBot…`, disabled `Send to DocBot`) and three prompt chips that hand questions to `/app/ask` via router state, never the URL.
- `overview-states` loading (`Checking…` + `aria-busy` skeletons), error (`Status unavailable` + `Try again`), and interim empty vault (`Vault empty`, `Nothing in the vault yet.`, `Upload your first document`).
- `overview-nav` four primary destinations (`Overview`, `Documents`, `Upload`, `DocBot`) on desktop and phone, plus `Overview` first in the command palette.

## How to get to it (user POV)

- Default landing page after signing in (`/app`).
- Desktop: `Overview` at the top of the left sidebar, the DocVault wordmark, or `Overview` in the command palette (`Ctrl+K`).
- Phone: the `Overview` tab in the 4-tab bottom menu, or `Overview` in the Search sheet.

## Driving it with Playwright

Preconditions:

- Signed in as account 1 with onboarding skipped.
- One synthetic bill uploaded through the API (`verify-overview-<project>-<timestamp>.png`) and processed, so the Overview is populated.

- **Inspect the populated Overview.** Navigate to `/app`. `getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })` is visible, the LED pill shows `need(s) your yes`, and `getByLabel('Ask DocBot')` is visible. Shot `overview-populated`. Record `GET /api/v1/overview`.
- **Hand a chip to DocBot.** Click `getByRole('button', { name: 'When is my next bill due?', exact: true })`. URL becomes `/app/ask` with an empty query string, the chip text appears as the first user message, and a thread id is stored in `sessionStorage` (`docbot-thread:*`). Shot `chip-handoff-docbot`. Delete the created conversation and bill in cleanup.

## Gotchas

- The greeting uses local time (`Good morning`, `Good afternoon`, `Good evening`); match `/^Good (morning|afternoon|evening)/` rather than a fixed phrase.
- An empty vault hides the command bar and brief; arrange at least one document before testing the command bar or chips.
- Default `/app` theme is dark unless `localStorage.setItem('theme', 'light')` is set.
