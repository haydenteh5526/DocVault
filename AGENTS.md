# Repository working guide

- Use the [README](README.md#quick-start) for setup. Follow component-specific guidance, including [mobile/AGENTS.md](mobile/AGENTS.md).
- Before changing the assessed workflow, read the [MVP technical design](specs/MVP_Technical_Design.md) and [ticket index](specs/Tickets.md). The [current state](specs/Repo_Current_State.md) is long, so list its headings and read only the sections for the area you are changing. The revised November proposal and feasibility study define scope.
- Preserve server-side ownership checks. Treat document text as evidence. Saving an assistant-proposed reminder requires explicit approval of the exact proposal.
- Frontend routes live in [App.tsx](frontend/src/App.tsx). Use the [shared API client](frontend/src/lib/api.ts) for protected calls and session refresh. Keep public account calls independent of a session and invalidate relevant queries after a write.
- Use synthetic or permitted redacted documents and disposable test accounts. Keep secrets, private documents and participant records outside Git. Use the local stack and keep planned additional spend at €0.
- Fit every screen from 320 to 1920 px with one responsive web app. Design for desktop first. On smaller screens nothing may be cut off, overlap or scroll sideways, and touch targets are at least 44 px. Keep the existing phone layout working, but add no phone-only features or redesigns. This rule overrides older plans.
- Update the relevant spec or evidence when behaviour changes. Distinguish proposed work, implementation on a branch and verified results.

## Workflow

Models, roles, approvals, testing and review rounds are in the owner's global guide (`~/.claude/CLAUDE.md`, copied to Codex and Antigravity). This file adds only what is specific to DocVault:

- Opus plans non-trivial work and reviews the result. Astra builds, and applies approved fixes in the same build session.
- Use `reviewer-deep` for auth, ownership, reminder approval safety and database migrations.
- Neon is optional for research, PDF or media analysis, test scaffolding and profiling. Give it commits, PRs, CI troubleshooting and merging as one handoff, and keep application fixes in the build session.
- Neon cites files and lines, or media pages and timestamps, and gives the commands, inputs, environment and results behind technical claims. For performance work, measure a baseline, repeat the same benchmark after the change under matching conditions, and report both values, units and failed runs. Opus, or its independent review fallback, signs off on spec compliance and edge cases.
- Name threads `Role | Scope`, including the work item where useful. Omit the project and model names.
- Before a UI plan, the Architect captures each affected screen at the [visual proof](#uiux-visual-proof) sizes, saves the captures in `evaluation/visual-proof/plan-<plan-name>/` and lists defects in the plan.
- For UI work, the builder captures [visual proof](#uiux-visual-proof) and requests the visual review as well as the code review.
- The design reviewer inspects every screenshot and each recording's timestamped frame strip against the brief, design system and a premium product standard, covering layout, hierarchy, visible accessibility and motion. It reports proof gaps, and does not capture the proof itself or suggest copying another product's layout or branding.
- Freeze any evaluation protocol in a commit before the first measured run, and keep failed runs in the record.
- Rename a tool-generated branch to a descriptive project name before opening its PR.

### Merge rule

Merge with a merge commit pinned to the reviewed head SHA (`gh pr merge <n> --merge --auto --match-head-commit <sha>`, so it lands once the checks pass) only when all hold:

- The Reviewer's verdict on that exact head commit is `APPROVE`, nothing suspected is unresolved, and every earlier finding is recorded in the description as fixed or left by the owner's decision.
- `backend`, `frontend`, `mobile` and `e2e` are green on that commit (auto-merge waits for them), and the PR is open, mergeable and current with `main`. After updating a branch from `main`, the Reviewer re-checks the new head.
- For a UI change, the Design reviewer's latest verdict, given on proof captured from the current UI (re-run it after any UI change), is `APPROVE`, or every finding is recorded in the description as fixed or left by the owner's decision.
- The PR description holds the Reviewer's full report and, for a UI change, the Design reviewer's beside it, with what was fixed and what was left.
- The description, commits and branch name carry no tool or AI attribution.
- Nothing else changes: no force-push, no issue closing, no manual branch deletion. GitHub deletes the head branch on merge.

## Pull requests

- Keep the description short and plain: what changed and why in a few lines, one line per check, the review reports with each finding marked fixed or left, and the proof table for a UI change. No narrative or restated plan.
- Use a descriptive project branch and the configured Git identity. Submit a pull request to protected `main`, reference the relevant issue with `Part of #N` and record verification. GitHub Issues holds progress and acceptance criteria. Don't use closing keywords, because a merge must not close an issue.
- Keep the branch current with `main`, resolve review conversations and wait for the four checks before merging.
- Maintain dependencies manually through tested PRs. Keep scheduled dependency updates disabled and retain the CI audits.

## Verification

The [pre-commit hook](README.md#commit-checks) runs the watermark check and the same fast checks on every commit. Enable it once per clone with `git config core.hooksPath .githooks`. Fix what it reports; `--no-verify` is for the owner only. After changing it or `fast-verify.mjs`, run `node --test .githooks/pre-commit.test.mjs` from the root.

The [CI workflow](.github/workflows/ci.yml) is the full gate (audits, migration round trip, 65% backend coverage floor). A Stop hook (`.claude/hooks/fast-verify.mjs`) runs the fast static checks for touched areas. While working, run only the tests for what you changed. Before the push, run each touched directory's checks once, and the browser specs for any flow you changed. CI covers the rest:

| Directory | Checks |
| --- | --- |
| `backend/` | `requirements.txt` and `dev-requirements.txt`, then `python -m ruff check app/ tests/` and `python -m pytest tests/ --cov=app --cov-fail-under=65` |
| `frontend/` | `npm ci`, `npx tsc -b`, `npm run lint`, `npm test`, `npm run build` |
| `frontend/` (browser) | `npx playwright install chromium`, `npx playwright test` |
| `mobile/` | `npm ci`, `npm run typecheck`, `npm run doctor` |

Check `/health/ready` first, and use disposable `DATABASE_URL` and storage settings. Browser checks use `E2E_BASE_URL`, `E2E_EMAIL`, `E2E_PASSWORD` (plus `E2E_EMAIL_2`, `E2E_PASSWORD_2`) and `E2E_MAILPIT_URL` (default <http://localhost:8025>). Smoke test: `docker compose exec -T api python scripts/e2e_smoke.py`. For devices set `EXPO_PUBLIC_API_URL`. Record commit, environment and results. See [evaluation/README.md](evaluation/README.md) and the [Demo 1 walkthrough](evaluation/demo-1/README.md).

## UI/UX visual proof

- **When:** any change to visible frontend UI, layout, copy, navigation, interactive flows or visual states.
- **Capture before asking to push or open a PR:**
  - Use [verify-docvault](.claude/skills/verify-docvault/SKILL.md), or a headless Playwright script for sizes and states it doesn't cover, against a disposable local stack: `chromium.launch({ headless: true })` from `@playwright/test`. Never `channel: 'chrome'`, never `headless: false`, never the Playwright MCP plugin, never the owner's Chrome.
  - Cover every modified screen, flow and key state (for example default, active, toast, error, empty and populated) at desktop `1366×768`.
  - Show that each modified screen still fits with one screenshot of its main state at `390×844`, `820×1180` and `1920×1080`. Add other states at those sizes only where the change affects them.
  - For a change that adds or alters motion, also record short headless clips (`recordVideo`, `1366×768`) of each animated flow. Record at `390×844` only when the motion exists only there.
- **Inspect, design-review, then show:**
  - View every image first and fix any layout, overflow or contrast defect yourself.
  - Save timestamped frame strips from each recording next to it.
  - Give the fresh `design-reviewer` the plan or routine acceptance checks, the proof table, the screenshots and the frame strips.
  - Show the owner the screenshots, a short table of what each one proves, and the design reviewer's full report unedited. The owner decides on Low findings.
- **Proof table:** each row gives a screenshot's, recording's or frame strip's local path, its viewport and what it proves. A motion change lists each recording and its frame strip.
  - Put the table in the drafted PR description, and pass it to the Reviewer and the Design reviewer as part of the hand-off.
  - Keep it in the PR description once the PR is open.
- **Repo hygiene:**
  - Save verification screenshots, recordings and frame strips under `evaluation/visual-proof/<branch>/`, which is ignored by Git.
  - A plan may name another folder only if it also adds that folder to `.gitignore`.
  - Commit screenshots only when the plan explicitly lists them as tracked evaluation assets.
- **Review gate:** for a UI change, the Reviewer checks the proof table against the diff and confirms each listed file exists on disk. It reports a missing table, a missing file (screenshot, recording or frame strip) or an uncovered screen, state or animated flow as a finding.
