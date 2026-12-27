# Search and suggestions

The quick search box (`Ctrl+K`, or the search button on a phone) finds documents and pages. The Search page at `/app/search` lists matches with their excerpts. DocBot suggests questions on the Overview and, below 1024 px, on its own empty page.

## Sub-features

- `search-excerpt` shows text from a file as text, with the matching words bold in the quick search box and highlighted on the Search page. HTML inside a file is only something to read.
- `search-enter` selects the first document when results arrive, unless the owner has moved the selection. The selected row is outlined. Enter does nothing while a search is running, and older results are hidden.
- `search-status` says `Searching…`, `Search failed` or `No documents found` in its own line in the quick search box, whatever pages match below it. After one character it asks for two.
- `search-no-results` says `No results found` when no words match and no passage reaches 0.55 similarity. A failed search says `Search failed` with `Try again`.
- `suggestions` come from the owner's documents: two about the next confirmed bill, one about insurance, or none. A title over 40 characters is shortened on the button and sent in full.

## How to get to it (user POV)

- Desktop: `Ctrl+K` anywhere in the app, or `Search` in the sidebar.
- Phone: `Search commands` in the top bar.
- Suggestions: under `Ask DocBot…` on the Overview, and above the box on DocBot's empty page below 1024 px.

## Driving it with Playwright

Preconditions: Sign in as account 1 on a disposable verification stack with onboarding skipped and no other bills. Run [search.journey.ts](../journeys/search.journey.ts) through the verification driver.

1. Upload an image that prints HTML with a harmless marker. The stored text and the search response still hold the HTML. The Overview has no `getByRole('group', { name: 'Suggestions' })`. Shot `overview-no-suggestions`. DocBot's empty page has none either. Shot `docbot-no-suggestions`.
2. Open the quick search box and type `kettle`. The document is selected, its excerpt shows the HTML as text and the marker has not run. Shot `quick-search-planted-html-as-text`. Press Enter. The document opens. Shot `enter-opened-the-document`.
3. On the Search page, type `xyzzy plugh`. The heading `No results found` appears. Shot `search-page-no-results`. Type `kettle`. Shot `search-page-match`.
4. Add a confirmed bill with a long title and an insurance document. The Overview offers three suggestions. Shot `overview-suggestions`. Below 1024 px, DocBot's empty page offers the same three and a tap fills the box. Shots `docbot-suggestions` and `docbot-suggestion-fills-the-box`.
5. Press the reminder suggestion on the Overview. DocBot proposes a reminder for that bill. Shot `suggested-reminder-reaches-its-bill`. Below 1024 px, scroll the card to its buttons. Shot `suggested-reminder-buttons`. The suggestions and the buttons are also captured in the light theme (`light-docbot-suggestions`, `light-suggested-reminder-buttons`). `GET /api/v1/overview` no longer suggests a reminder.

6. A second test creates three documents and opens the quick search box in the dark and light themes. It captures one character beside matching commands, the second of several results selected, a search held for 2.5 seconds, no documents found, and a cut connection. It then cuts the connection on the Search page and presses `Try again`. Its shots are in `search-states`.

## Gotchas

- The stack has no embedding service, so every match here is by words. `backend/tests/test_search.py` covers the 0.55 limit.
- PostgreSQL removes well-formed tags from an excerpt, so the planted text uses a form it leaves in.
- Another confirmed bill due sooner takes the bill suggestions.
