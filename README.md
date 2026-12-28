<div align="center">
  <img src="frontend/public/favicon.svg" width="80" height="80" alt="DocVault logo">
  <h1>DocVault</h1>
  <p><strong>Personal AI Document Assistant</strong></p>
  <p>Final year project that helps users turn the documents they keep into a personal knowledge base they can talk to. DocVault is designed to use those files as its long-term memory. Users describe what they need in their own words, and the assistant draws on their records to answer with evidence, connect information across documents, and propose actions for their approval.</p>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/haydenteh5526/DocVault" alt="MIT license"></a>
  <a href="https://github.com/haydenteh5526/DocVault/commits/main"><img src="https://img.shields.io/github/last-commit/haydenteh5526/DocVault/main" alt="Last commit"></a>
  <img src="https://img.shields.io/github/languages/top/haydenteh5526/DocVault" alt="Top language">
</div>

---

## Key Features

- **Document capture** — Upload PDFs or photos. A background worker extracts text with Tesseract while you continue using the vault.
- **Document library** — Organise files with categories, tags and favourites. Compare the original with extracted text and restore earlier text versions.
- **Hybrid search** — Find documents by exact words or meaning using PostgreSQL full-text search and local embeddings.
- **Document Q&A** — Retrieve relevant excerpts and get answers with sources when a Q&A provider is configured. Without one, the reply lists the matching passages with their document and the OCR lines they cover. A question asked across all documents that matches nothing closely enough (similarity below 0.55, provisional) is answered "I couldn't find this in your documents." In a chat, requests about a bill (its amount and dates, an equal split, a reminder proposal, a draft question for the supplier) are answered from the bill values you confirmed (values you have not confirmed are shown labelled as unconfirmed). A chat message never approves or saves anything. A reminder request creates a pending proposal, and its card in the chat shows everything an approval saves, with buttons to approve or cancel it. You can also decide in the bill's Reminder section. A split is only previewed in the chat and is saved from the bill. By default, the keyword router uses bill facts for questions like "How much was the September bill?" and searches your documents for questions like "How much did I pay for the kettle?" On a receipt, "How much did it cost?" searches just that receipt. The chat shows the result under the reply: the confirmed facts with their source lines, an unsaved split preview, a pending reminder proposal, or an editable enquiry draft that is never sent. Set `ASSISTANT_MODEL` to an Ollama tag to let a local model pick the action instead; it is empty by default because no model passed the evaluation (see Answer generation).
- **Bill review** — Compare the amount due, due date and billing period with their source lines and the original bill.
- **Bill split** — Save housemate names in your account, then split the confirmed amount equally in whole cents. Everyone pays the same, and leftover cents go one each to the first people in the order shown (€123.47 among four is €30.87, €30.87, €30.87 and €30.86). You can also enter the days each person was at home during the confirmed billing period. Each share follows that proportion, with leftover cents assigned by largest fractional remainder and ties resolved in the order shown. You review the exact shares and total before saving, and a saved split is marked out of date, not recalculated, when a newer bill revision is confirmed.
- **Bill reminder** — Choose how many days before the due date to be reminded and review the exact proposal: the bill, the amount, the reminder date and the saved split. Nothing is saved until you approve it, and approving twice saves it once. A bill or split that changes after the proposal leaves it unsaved. A saved reminder is a record in your account shown in the document's Reminder panel, with a history of what was proposed, approved and saved. Nothing is sent outside the app: no push, email, calendar file or payment.
- **DocBot's daily check and household settings** — DocBot is the assistant's name. Each morning at 07:30 (on the worker's clock, which is UTC, so 08:30 Irish time in summer) it looks at your confirmed bills due in the next 14 days (Irish time) and proposes a reminder for each one that has no proposal yet for its current confirmed revision. A proposal you cancelled is not proposed again for the same revision. The lead time is your saved setting (3 days if you have not saved one), never more than the days left. DocBot also uses your saved setting when you ask it for a reminder without saying how many days before, and asks if you have not saved one or your message says anything it does not fully understand, such as "tomorrow". For an overdue bill it says the date for a reminder has passed. Press **Check now** in **Needs your yes** on the Overview to run it for your account only (up to 10 checks an hour on this server). Warranties ending within 30 days appear there too. DocBot only proposes: nothing is saved until you press **Approve and save** on the exact proposal in the bill's panel, where its history reads "Proposed by DocBot's daily check". Settings > Household keeps your housemates, the days before a bill is due, how you usually split bills and a switch for the daily check, one row per account.
- **DocBot's home and the landing page** — Signing in opens DocBot's thread, which is the home: DocBot shows its status in the side menu, reminder proposals appear as "Requires approval" cards, and a "keeping track" panel lists what needs a decision from 1280 px wide. DocBot is drawn as an original paper-and-folder mascot, the logo is a vector mark, a white-to-silver folded-corner page with a keyhole on an obsidian rounded tile with a metallic top rim (the same in the tab icon, the navigation and the logo above, so it shows on light and dark tabs and in GitHub's dark mode), and public pages (the landing page and sign-in) are always dark; the app is dark unless you choose Light or System in Settings. The landing page follows the t3.codes structure with DocVault's own content and no testimonials.
- **Private accounts** — Sign in to your own vault and use the local inbox for account verification and password recovery.

Demo 1 covers read-only bill review. Owner-confirmed bill revisions, the equal bill split and one approved internal reminder are
implemented. Enquiry drafts are described in the [MVP design](specs/MVP_Technical_Design.md).
Forecasting is an optional experiment that depends on having enough comparable bills.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | React, TypeScript, Vite, Tailwind CSS, TanStack Query |
| Backend | Python, FastAPI, Pydantic, SQLAlchemy, Alembic |
| Database | PostgreSQL with pgvector |
| File storage | S3 API, served locally by RustFS |
| Background jobs | Redis, ARQ |
| Document processing | Tesseract OCR, Ollama embeddings |
| Answer generation | Gemini when `GEMINI_API_KEY` is set, or a local Ollama model when `ANSWER_MODEL` is set. Both settings are off by default, so without either the reply lists matching passages. With the [issue #84 evidence change](specs/plans/2026-12-16-answer-reliability-3-evidence.md) (V3, [27 December run](evaluation/results/answers-measured/SUMMARY.md)), both `qwen3:8b` and `gemini-3.5-flash-lite` met all three thresholds on the version that ships (at least 32 of 40 correct, at most 4 unsupported and at least 18 of 20 unanswerable declined), so either is recommended: `qwen3:8b` scored 36 of 40 correct (90%), 2 unsupported (5%) and 18 of 20 declined (90%) with a 1.69 s median writer time over the 54 questions that reached the model on the project laptop, and `gemini-3.5-flash-lite` scored 38 of 40 (95%), 0 unsupported and 20 of 20 declined (100%), both up from 29 of 40 on V2 with no losses. This was one run on 50 synthetic documents loaded as text; models did the rating and no person checked it, and the tests do not show which writer is better. Earlier checks: on [12 November](evaluation/results/2026-11-12/RUN.md), `qwen3:8b` passed its safety and speed checks on the project laptop (682 ms median, 1089 ms p95, 100% GPU) and missed the 90% accuracy bar on stub tool selection (87.5%) and answers (85.7%); in the [12 December benchmark](evaluation/results/2026-11-20/retrieval/SUMMARY.md) at the 0.68 floor, neither `qwen3:8b` (13 of 30) nor `gemini-3.5-flash-lite` (10 of 30) reached 80%. For chat tool selection, the [18 November run](evaluation/results/2026-11-18/RUN.md) (30 synthetic cases, 3 runs each) scored 80.0% for the default keyword router, 76.7% for `qwen3:8b`, 56.7% for `llama3.1:8b` and 83.3% for `qwen3.5:4b`, each model with 3 unsafe rows and none reaching 90%; the keyword router stays the default (`ASSISTANT_MODEL` stays empty) and local model tool selection remains not feasible on the project laptop with those models. |
| Local email | Mailpit |
| Testing and CI | pytest, Ruff, Vitest, Playwright, GitHub Actions |
| Runtime | Docker Compose |
| Mobile companion | React Native, Expo |

---

## Architecture

DocVault runs as a set of Docker Compose services on one machine. The web client and the mobile companion call one FastAPI service. Slow work, such as OCR and embedding, runs in a background worker.

```mermaid
flowchart LR
  browser([Browser]) --> web["web<br/>React + Vite"]
  web -->|"REST, JWT session"| api["api<br/>FastAPI"]
  mobile([Expo app]) --> api
  api --> db[("PostgreSQL<br/>+ pgvector")]
  api --> storage[("RustFS<br/>S3 API")]
  api -->|enqueue job| redis[("Redis")]
  redis --> worker["worker<br/>ARQ + Tesseract"]
  worker --> storage
  worker --> db
  worker --> ollama["Ollama<br/>nomic-embed-text"]
  api -->|embed question| ollama
  api --> mailpit["Mailpit<br/>local email"]
```

When no queue is available, the API runs OCR and embedding itself. Account email goes out over SMTP (Mailpit locally), and the worker sends warranty reminders to registered phones through Expo push.

**How a document becomes an answer:**

1. **Capture.** `POST /api/v1/documents` stores the original file in S3-compatible storage and queues a processing job in Redis. If the queue is unavailable, the API processes the file within the request.
2. **Read.** The ARQ worker extracts the text with Tesseract OCR. It splits the text into passages of about 500 characters, with a 50-character overlap.
3. **Remember.** Each passage is stored once in PostgreSQL, with its text and a `nomic-embed-text` vector (pgvector). Keyword search uses PostgreSQL full-text matching on the text when a question is asked.
4. **Answer.** A question is embedded with the same model. The keyword and vector rankings are fused with reciprocal rank fusion (k = 60). Without a configured writer, the reply lists each passage with its document and, where it can be located, the OCR lines it covers. A question asked across all documents gets "I couldn't find this in your documents" when no passage reaches a similarity of 0.55 and no keyword search matches.

   Since the [issue #84 evidence change](specs/plans/2026-12-16-answer-reliability-3-evidence.md), the writer reads matching documents of up to 3,000 characters in full, skipping blank lines. For longer documents it sees the matching passages and their neighbours, with the shared text shown once. If a document is reprocessed during a search and the old passages disappear, DocBot uses the copies it just found. Source cards still quote the original matches, so a total can come from further down the bill. The same model checks whether the answer fits the question and period. If it says no, DocBot replies "I couldn't find this in your documents." If the check fails, the original answer stays visible. Check important figures against the document.
5. **Act.** In a chat, a keyword router picks one action from a fixed list by default. Splits and reminder proposals use only values the owner has confirmed; bill facts that are not yet confirmed are shown labelled as unconfirmed. The server works out splits in whole cents. A reminder is saved only when the owner approves the exact proposal; approving twice saves it once.

**Design decisions:**

- **Hybrid search.** Keyword search finds exact amounts and dates, and meaning-based search finds paraphrases. Reciprocal rank fusion combines the two rankings without tuning weights ([Cormack, Clarke and Buettcher, 2009](https://doi.org/10.1145/1571941.1572114)).
- **Answers from retrieved passages.** Answers come from the user's own documents and show their evidence, following retrieval-augmented generation ([Lewis et al., 2020](https://arxiv.org/abs/2005.11401)).
- **Bounded tool use.** The assistant chooses from allowlisted tools, as in reasoning-and-acting agents ([Yao et al., 2023](https://arxiv.org/abs/2210.03629)), but every value is checked and every change is approved on the server.
- **Ownership and untrusted text.** Every read and write checks that the document belongs to the signed-in user. Document text never chooses an action: the router sees only the owner's message, bill titles and housemate names.
- **Local, €0.** The default stack runs locally with local OCR and embeddings. Optional provider keys (Gemini, Mistral) and mobile push notifications call external services. The `terraform/` folder holds an optional AWS setup; no cloud deployment has been tested yet.

**Known limitations:**

- OCR on a poor scan can give wrong text, so splits and reminders use only values the owner has confirmed.
- Retrieval can rank the wrong document first, and the 0.55 cut-off does not stop questions your documents cannot answer: in the retrieval benchmark it let passages through for all 10 such held-out questions, so declining is left to the answer model. The [benchmark](evaluation/results/2026-11-20/retrieval/SUMMARY.md) chose 0.68 on its calibration questions, but that declined 12 of 30 answerable held-out questions, so the app keeps 0.55.
- In that 12 December benchmark at 0.68, neither `qwen3:8b` (13 of 30 correct) nor `gemini-3.5-flash-lite` (10 of 30) reached the 80% bar, and some questions had been seen while choosing the wording. For the [issue #84 evidence change](specs/plans/2026-12-16-answer-reliability-3-evidence.md), answers were measured at the app's 0.55 floor through chat ([27 December summary](evaluation/results/answers-measured/SUMMARY.md), [run record](evaluation/results/answers-measured/RUN.md)). On V3, both `qwen3:8b` (36 of 40 correct, 2 unsupported, 18 of 20 declined, 1.69 s median writer time over the 54 questions that reached it) and `gemini-3.5-flash-lite` (38 of 40 correct, 0 unsupported, 20 of 20 declined) met all three thresholds, up from 29 of 40 on V2 with no losses. This was one run on 50 synthetic documents loaded as text (no OCR or real household files); models rated the replies with no personal check, and the tests do not show which writer is better.
- No language model writes answers unless `GEMINI_API_KEY` or a local `ANSWER_MODEL` is set. Without either, the reply shows the matching passages.
- The stack runs on a single machine and has not been load-tested.

---

## Quick Start

### Prerequisites

- Git and Docker with Docker Compose. The local demo needs no API keys.
- Node.js 22.13 or newer and npm for host web development, Expo, or JavaScript checks.

### Start the web stack

Clone the repository in PowerShell:

```powershell
git clone https://github.com/haydenteh5526/DocVault.git
cd DocVault
```

From the repository root, start the services:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
docker compose up -d --build
docker compose exec api alembic upgrade head
docker compose exec ollama ollama pull nomic-embed-text
```

### Verify

1. Check [API readiness](http://localhost:8000/health/ready).
2. Register in the [web app](http://localhost:3000) and verify your account in the [local inbox](http://localhost:8025).
3. Upload the [synthetic electricity bill](evaluation/demo-1/synthetic-electricity-bill.pdf). When processing finishes, open **Summary → Bill review** and compare the three fields with the original. See the [Demo 1 walkthrough](evaluation/demo-1/README.md) for the expected values.

### Commit checks

A pre-commit hook checks every commit, whichever tool makes it. Turn it on once per clone; its worktrees share the setting:

```powershell
git config core.hooksPath .githooks
git config docvault.watermarkCheck C:/path/to/watermarks-remover/service/scripts/check_staged.py
```

To check that it is on, run `git config core.hooksPath`. If it does not print `.githooks`, your commits are not being checked. A worktree runs the hook only if its branch contains `.githooks/`.

The hook refuses a commit when:

- A staged text, document or image file contains hidden Unicode characters, AI metadata or C2PA data. This reads the staged content. If the second setting is missing or wrong, the hook prints a warning and skips this check.
- TypeScript, ESLint or Ruff fails in an area with staged code, including deleted files. These checks read the working tree, so unstaged edits affect the result. The hook warns if a check's dependencies are not installed.

Only the owner may bypass the hook with `git commit --no-verify`.

### Web development

To run Vite on the host, use `docker compose up -d --build api worker` in place
of the full stack command above. Keep the migration and model setup steps.
If the Compose web service is already running, free port 3000 with
`docker compose stop web`.

```powershell
cd frontend
npm ci
npm run dev
```

Vite serves the web app at <http://localhost:3000> and forwards `/api` requests
to FastAPI on port 8000.

### Mobile companion

With the API running, start Expo from the repository root:

```powershell
cd mobile
npm ci
npm start
```

For a physical device, set `EXPO_PUBLIC_API_URL` to the computer's LAN address
and API port, for example `http://192.168.1.10:8000`, before starting Expo.

---

## Environment Variables

Use [`.env.example`](.env.example) for the full local configuration.

| Variable | Default or use |
| --- | --- |
| `OCR_BACKEND` | `tesseract` for local text extraction |
| `EMBEDDING_PROVIDER` | `auto`. Set `ollama` to pin local embeddings for an evaluation run. |
| `GEMINI_API_KEY` | Optional. Enables generated Q&A and Gemini-based document categorisation. Without `ANSWER_MODEL` or `GEMINI_API_KEY`, answers return retrieved excerpts. |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite`. The Gemini model used for answers and document categorisation. Existing environment or `.env` overrides win over this default. Setting `GEMINI_MODEL` does not select Gemini ahead of a configured local writer (`ANSWER_MODEL`). Only `gemini-2.5-*` overrides send `thinking_budget: 0` (2.5 Flash or Flash-Lite; 2.5 Pro cannot); `gemini-3.x` models omit `thinking_budget`. |
| `FRONTEND_URL` | `http://localhost:3000`. Used in verification and recovery links. |
| `RESEND_API_KEY` or `SMTP_*` | Optional real email delivery. Without either, Docker Compose sends account email to Mailpit at `http://localhost:8025`. |
| `VERIFICATION_EXPIRY_HOURS` | `24`. How long a verification link works. |
| `VERIFICATION_RESEND_COOLDOWN_S` | `60`. How often one account may be sent a new verification link. |
| `DOCUMENT_JOB_TIMEOUT_S` | `900`. How long the worker may spend reading one document before the read is cancelled and marked failed. |
| `STUCK_GRACE_S` | `300`. A document still pending or processing this long after the job timeout is marked failed, so you can try again. |
| `STUCK_SWEEP_INTERVAL_S` | `300`. How often the API looks for stuck documents. `0` turns the check off. |
| `EXPO_PUBLIC_API_URL` | Optional API base URL for the mobile client. Set it in the shell that starts Expo. |

---

## Project Structure

```text
DocVault/
├── backend/
│   ├── app/              # API, document processing and background jobs
│   ├── alembic/          # Database migrations
│   └── tests/            # Python tests
├── frontend/
│   ├── src/pages/        # React web screens
│   ├── src/components/   # Shared UI
│   ├── src/lib/          # API client, sessions and query state
│   └── e2e/              # Playwright browser tests
├── mobile/               # Expo companion app
├── specs/                # Design, tickets and current state
├── evaluation/           # Demo fixture and assessment evidence
├── scripts/              # Restore pinned research references
├── terraform/            # Optional AWS infrastructure
└── docker-compose.yml    # Local development stack
```

---

## API Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/health/ready` | Check service dependencies |
| POST | `/api/v1/auth/register` | Create an account and send a verification link |
| POST | `/api/v1/auth/login` | Start a session |
| POST | `/api/v1/auth/forgot-password` | Request a reset link |
| GET | `/api/v1/documents` | List your documents |
| POST | `/api/v1/documents` | Upload a document for processing |
| GET | `/api/v1/documents/{document_id}` | Get document details and bill candidates when available |
| POST | `/api/v1/documents/{document_id}/bill-revisions` | Save owner-confirmed bill values as a new revision, for the `document_id` they were read from |
| GET | `/api/v1/housemates` | List your saved housemate names |
| POST | `/api/v1/housemates` | Save a housemate name (up to 12, no duplicates) |
| DELETE | `/api/v1/housemates/{housemate_id}` | Remove a housemate name |
| POST | `/api/v1/documents/{document_id}/bill-splits/preview` | Calculate an equal or days-at-home split of the confirmed amount without saving |
| POST | `/api/v1/documents/{document_id}/bill-splits` | Save the split you reviewed, bound to the confirmed revision it used |
| POST | `/api/v1/documents/{document_id}/reminder-proposals` | Propose a reminder a number of days before the confirmed due date (nothing is saved yet) |
| POST | `/api/v1/documents/{document_id}/reminder-proposals/{proposal_id}/approve` | Save the reminder you reviewed, once (201 the first time, 200 with the same outcome after that) |
| POST | `/api/v1/documents/{document_id}/reminder-proposals/{proposal_id}/cancel` | Cancel a pending proposal |
| GET | `/api/v1/household/preferences` | Get your household preferences, or the defaults with `saved: false` |
| PUT | `/api/v1/household/preferences` | Save your reminder lead days (0 to 60), usual split rule and daily-check switch |
| POST | `/api/v1/routines/check` | Run DocBot's bill check for your account now (10 an hour; 409 when switched off); it only proposes |
| GET | `/api/v1/search?q=...` | Search your documents. Matches by meaning must reach 0.55 similarity |
| POST | `/api/v1/ai/ask` | Ask a question and retrieve source excerpts |

See the full [API reference](http://localhost:8000/docs) while the stack is running.

---

## Documentation

| Document | Contents |
| --- | --- |
| [MVP technical design](specs/MVP_Technical_Design.md) | Evidence flow, planned workflow and approval rules |
| [Tickets](specs/Tickets.md) | Epic and stories linked to GitHub Issues |
| [Repository current state](specs/Repo_Current_State.md) | Verified capabilities, results and limits |
| [Evaluation](evaluation/README.md) | Assessment protocols, fixtures and results |

---

## Testing

Install the component dependencies and configure disposable test services using
the [verification guide](AGENTS.md#verification). Run each command from the
directory shown.

```powershell
# backend/
python -m pytest tests/ --cov=app --cov-fail-under=65

# frontend/
npm test
npx playwright test

# mobile/
npm run typecheck
npm run doctor
```

The [CI workflow](.github/workflows/ci.yml) also checks dependencies, migrations
and the production web build.

---

## License

[MIT](LICENSE)
