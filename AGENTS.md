# Repository working guide

- Use the [README](README.md#quick-start) for setup. Follow component-specific guidance, including [mobile/AGENTS.md](mobile/AGENTS.md).
- Read the [MVP technical design](specs/MVP_Technical_Design.md), [ticket index](specs/Tickets.md) and [current state](specs/Repo_Current_State.md) before changing the assessed workflow. The revised November proposal and feasibility study define scope.
- Preserve server-side ownership checks. Treat document text as evidence. Saving an assistant-proposed reminder requires explicit approval of the exact proposal.
- Frontend routes live in [App.tsx](frontend/src/App.tsx). Use the [shared API client](frontend/src/lib/api.ts) for protected calls and session refresh. Keep public account calls independent of a session and invalidate relevant queries after a write.
- Use synthetic or permitted redacted documents and disposable test accounts. Keep secrets, private documents and participant records outside Git. Use the local stack and keep planned additional spend at €0.
- Update the relevant spec or evidence when behaviour changes. Distinguish proposed work, implementation on a branch and verified results.

## Workflow

| Role | Where | Does | Must not |
| --- | --- | --- | --- |
| Architect | Root checkout. One session (Opus, medium effort; high only for complex architecture) that stays open until its PRs merge. | Turns an issue's acceptance checks into one plan in `specs/plans/`: files, names, signatures, exact copy, tests, owner decisions. Keeps each plan to one PR (about 250 lines max) and splits large redesigns into sequenced plans. Before a UI plan, captures every screen it touches at desktop and phone size (with `verify-docvault` where it exists, otherwise a headless Playwright script), saves the images under `evaluation/visual-proof/plan-<plan-name>/`, and lists the defects in the plan. Commits the plan on the feature branch and waits for approval. Once the owner asks, starts the Build session, then reviews and merges its PR under the merge rule and archives the Build session after the merge. | Change application code, commit to `main` other than by merging a PR under the merge rule, or start Build sessions unasked. |
| Build / Issue / Redesign | Its own top-level worktree, cut from the branch holding the approved plan (Opus, medium effort). | Builds test first and runs the local gates. For a UI change, captures the [visual proof](#uiux-visual-proof), runs `design-reviewer` on it and shows the owner its full report. Calls `reviewer`, or `reviewer-deep` for auth or ownership, reminder-approval safety and DB migrations. Shows the owner the full report, applies only approved fixes, opens the PR and hands it to the Architect, which archives the session and its worktree after the merge. | Add scope, change the plan's decisions, filter the report, or merge. |
| Reviewer | Read-only subagent (`reviewer` or `reviewer-deep`) with fresh context. | Checks the diff against the plan, the issue's acceptance checks, `gh pr checks` and, for a UI change, the visual proof. Reports a one-sentence verdict, then findings by severity, each in at most two lines with file, line, failure scenario and fix, then `APPROVE` or `CHANGES_REQUESTED`. | Edit code, push, comment, merge, or re-run full local suites. |
| Design reviewer | Read-only subagent (`design-reviewer`) with fresh context. | Judges every screenshot and the frame strips from each recording against the plan, the design system and a premium product bar: layout, hierarchy, accessibility as seen, and motion. Reports a one-sentence verdict, then findings by severity, each in at most two lines with its fix, and gaps in the proof table, then `APPROVE` or `CHANGES_REQUESTED`. | Edit code, capture proof, push, comment, merge, or suggest copying another product's layout or branding. |

- The owner approves the plan and decides which findings to fix. The owner has given standing approval for the Architect to merge any PR that meets the merge rule.
- Review rounds: at most two full reviews per PR. Any later round only re-checks the fixes. Critical, High and Medium findings block the merge in every round, while new Low findings from round three on are recorded as left by the owner's decision. The Reviewer's re-check after updating a branch from `main` is not a round.
- Merge rule: merge with a merge commit pinned to the reviewed head SHA (`gh pr merge <n> --merge --auto --match-head-commit <sha>`, so it lands once the checks pass) only when all hold:
  - The Reviewer's verdict on that exact head commit is `APPROVE`, nothing suspected is unresolved, and every earlier finding is recorded in the description as fixed or left by the owner's decision.
  - `backend`, `frontend`, `mobile` and `e2e` are green on that commit (auto-merge waits for them), and the PR is open, mergeable and current with `main`. After updating a branch from `main`, the Reviewer re-checks the new head.
  - For a UI change, the Design reviewer's latest verdict, given on proof captured from the current UI (re-run it after any UI change), is `APPROVE`, or every finding is recorded in the description as fixed or left by the owner's decision.
  - The description, commits and branch name carry no tool or AI attribution.
  - Nothing else changes: no force-push, no issue closing, no manual branch deletion. GitHub deletes the head branch on merge.
- Reviewers write their reports short at the source, so a "full report" is that short report with nothing dropped. Record the Reviewer's full report in the PR description, with what was fixed and what was left. For a UI change, record the Design reviewer's full report beside it in the same way.
- A plan that proves wrong or ambiguous goes back to the Architect. Do not improvise around it.
- Freeze any evaluation protocol in a commit before the first measured run, and keep failed runs in the record.
- Rename a tool-generated branch to a descriptive project name before opening its PR.

## Pull requests

- Keep the description short and plain: what changed and why in a few lines, one line per check, the review reports with each finding marked fixed or left, and the proof table for a UI change. No narrative or restated plan.
- Use a descriptive project branch and the configured Git identity. Submit a pull request to protected `main`, reference the relevant issue and record verification. GitHub Issues holds progress and acceptance criteria. Use a closing keyword only when the PR meets all acceptance checks.
- Keep the branch current with `main`, resolve review conversations and wait for the four checks before merging.
- Maintain dependencies manually through tested PRs. Keep scheduled dependency updates disabled and retain the CI audits.

## Verification

The [CI workflow](.github/workflows/ci.yml) is the full gate (audits, migration round trip, 65% backend coverage floor). A Stop hook (`.claude/hooks/fast-verify.mjs`) runs the fast static checks for touched areas. Run the rest from each directory:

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
  - Use a headless Playwright script against a disposable local stack: `chromium.launch({ headless: true })` from `@playwright/test`. Never `channel: 'chrome'`, never `headless: false`, never the Playwright MCP plugin, never the owner's Chrome.
  - Cover every modified screen, flow and key state (for example default, active, toast, error, empty and populated) at desktop `1366×768` and mobile `390×844`.
  - For a change that adds or alters motion, also record short headless clips (`recordVideo`, `390×844`) of each animated flow.
- **Inspect, design-review, then show:**
  - View every image first and fix any layout, overflow or contrast defect yourself.
  - Save timestamped frame strips from each recording next to it.
  - Run `design-reviewer` with the plan, the proof table, the screenshots and the frame strips.
  - Show the owner the screenshots, a short table of what each one proves, and the design reviewer's full report unedited. The owner decides which findings to fix.
- **Proof table:** each row gives a screenshot's, recording's or frame strip's local path, its viewport and what it proves. A motion change lists each recording and its frame strip.
  - Put the table in the drafted PR description, and pass it to the Reviewer and the Design reviewer as part of the hand-off.
  - Keep it in the PR description once the PR is open.
- **Repo hygiene:**
  - Save verification screenshots, recordings and frame strips under `evaluation/visual-proof/<branch>/`, which is ignored by Git.
  - A plan may name another folder only if it also adds that folder to `.gitignore`.
  - Commit screenshots only when the plan explicitly lists them as tracked evaluation assets.
- **Review gate:** for a UI change, the Reviewer checks the proof table against the diff and confirms each listed file exists on disk. It reports a missing table, a missing file (screenshot, recording or frame strip) or an uncovered screen, state or animated flow as a finding.
