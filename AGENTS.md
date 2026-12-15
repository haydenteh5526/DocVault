# Repository working guide

- Use the [README](README.md#quick-start) for setup. Follow component-specific guidance, including [mobile/AGENTS.md](mobile/AGENTS.md).
- Read the [MVP technical design](specs/MVP_Technical_Design.md), [ticket index](specs/Tickets.md) and [current state](specs/Repo_Current_State.md) before changing the assessed workflow. The revised November proposal and feasibility study define scope.
- Preserve server-side ownership checks. Treat document text as evidence. Saving an assistant-proposed reminder requires explicit approval of the exact proposal.
- Frontend routes live in [App.tsx](frontend/src/App.tsx). Use the [shared API client](frontend/src/lib/api.ts) for protected calls and session refresh. Keep public account calls independent of a session and invalidate relevant queries after a write.
- Use synthetic or permitted redacted documents and disposable test accounts. Keep secrets, private documents and participant records outside Git. Use the local stack and keep planned additional spend at €0.
- Fit every screen from 320 to 1920 px with one responsive web app. Design for desktop first. On smaller screens nothing may be cut off, overlap or scroll sideways, and touch targets are at least 44 px. Keep the existing phone layout working, but add no phone-only features or redesigns. This rule overrides older plans.
- Update the relevant spec or evidence when behaviour changes. Distinguish proposed work, implementation on a branch and verified results.

## Workflow

Use these project rules in every worktree, even when provider defaults differ. Pass the matrix in the brief if a worktree has an older guide. The default development loop uses two models. Opus plans non-trivial work and reviews the result. Astra builds and applies approved fixes in the same build session. Skip separate planning for routine work with clear acceptance checks.

| Task | Model and effort | Scope |
| --- | --- | --- |
| Non-trivial planning | Claude Code Opus Medium | Turn the issue into one reviewable plan. Use Opus High for system design and architecture review. |
| Build and fixes | GPT-6.3 Astra High | Routine UI components, standard features and review fixes. |
| Code review | Claude Code Opus Medium | A fresh `reviewer` checks the spec, backend rules, edge cases and fixes. Use Opus High as `reviewer-deep` for auth, ownership, reminder approval safety and database migrations. |
| Visual UI review | GPT-6.3 Astra High | A fresh, read-only `design-reviewer` thread inspects screenshots and recording frame strips, even when Astra built the UI. Keep architectural decisions with Opus High. |
| Optional investigation | Gemini 4 Neon Extra High | Bring in Neon only as needed for codebase research, PDF or media analysis, test scaffolding or performance profiling. |
| Repository operations | Gemini 4 Neon Extra High | Group commits, PR management, CI troubleshooting and merging into one handoff. Fall back to Astra High. Keep application fixes in the build session. |

### Quotas and evidence

- If Astra hits a UI or frontend cap, use Opus Medium. For visual review, keep the fresh thread and the same proof requirements.
- Use Claude Code first for Opus. If its quota runs low or runs out, use Antigravity Opus at the same effort when available. If both routes are exhausted, assign review to a fresh thread on an available provider that did not write the code. Keep the same review scope and gates. If no independent provider is available, leave the review pending.
- Require reproducible evidence from Neon. Cite files and lines or media pages and timestamps for research. Supply runnable tests or checks with commands, inputs, environment and results for technical claims. For performance work, measure a baseline and repeat the same bundle or query benchmark after the change under matching conditions. Report both values, units and failed runs. Opus or its independent review fallback signs off on spec compliance and edge cases.
- Keep replies short. Lead with the decision or result, then evidence and any choice the owner needs to make. Name threads `Role | Scope`, including the work item where useful. Omit the project and model names.

### Responsibilities and approvals

- **Architect.** Keep one coordinating session in the root checkout until its PRs merge. For non-trivial work, write a plan in `specs/plans/` covering files, names, signatures, exact copy, tests and owner decisions. Limit each plan to one PR (about 250 lines) and sequence larger redesigns. Before a UI plan, capture each affected screen at the [visual proof](#uiux-visual-proof) sizes with `verify-docvault` where available or headless Playwright otherwise. Save captures in `evaluation/visual-proof/plan-<plan-name>/` and list defects in the plan. Have the plan committed on the feature branch and wait for owner approval. Start a build only when the owner asks. Leave application edits to the builder. Archive the build session and its worktree after merge.
- **Builder.** Use a separate top-level worktree based on the approved plan branch, or the agreed base for routine work. Write tests first and run local gates. Stay within scope. For UI work, capture [visual proof](#uiux-visual-proof) and request visual review. Request the appropriate code review. Show the owner both applicable reports in full and apply only owner-approved fixes. Never merge from the build session.
- **Code reviewer.** In a fresh read-only thread, check the diff against the plan where applicable, the issue's acceptance checks, PR checks when available and any visual proof. Do not rerun full local suites.
- **Design reviewer.** Inspect every screenshot and each recording's timestamped frame strip against the brief, design system and a premium product standard. Check layout, hierarchy, visible accessibility and motion. Report proof gaps. Do not capture the proof yourself or suggest copying another product's layout or branding.
- **Both reviewers.** Never edit, push, comment or merge. Start with a one-sentence verdict, then group findings by severity. Give the file and line or screenshot, failure scenario and fix in at most two lines per finding. End with `APPROVE` or `CHANGES_REQUESTED`.
- **Repository operations.** Commit only on the feature branch. The owner's standing merge approval applies to the designated operator only under the merge rule below. Never bypass an independent review, decide which findings to fix or commit directly to `main`.

### Review and merge rules

- The owner approves plans and decides which findings to fix.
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

The [pre-commit hook](README.md#commit-checks) runs the watermark check and the same fast checks on every commit. Enable it once per clone with `git config core.hooksPath .githooks`. Fix what it reports; `--no-verify` is for the owner only. After changing it or `fast-verify.mjs`, run `node --test .githooks/pre-commit.test.mjs` from the root.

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
  - Cover every modified screen, flow and key state (for example default, active, toast, error, empty and populated) at desktop `1366×768`.
  - Show that each modified screen still fits with one screenshot of its main state at `390×844`, `820×1180` and `1920×1080`. Add other states at those sizes only where the change affects them.
  - For a change that adds or alters motion, also record short headless clips (`recordVideo`, `1366×768`) of each animated flow. Record at `390×844` only when the motion exists only there.
- **Inspect, design-review, then show:**
  - View every image first and fix any layout, overflow or contrast defect yourself.
  - Save timestamped frame strips from each recording next to it.
  - Give the fresh `design-reviewer` the plan or routine acceptance checks, the proof table, the screenshots and the frame strips.
  - Show the owner the screenshots, a short table of what each one proves, and the design reviewer's full report unedited. The owner decides which findings to fix.
- **Proof table:** each row gives a screenshot's, recording's or frame strip's local path, its viewport and what it proves. A motion change lists each recording and its frame strip.
  - Put the table in the drafted PR description, and pass it to the Reviewer and the Design reviewer as part of the hand-off.
  - Keep it in the PR description once the PR is open.
- **Repo hygiene:**
  - Save verification screenshots, recordings and frame strips under `evaluation/visual-proof/<branch>/`, which is ignored by Git.
  - A plan may name another folder only if it also adds that folder to `.gitignore`.
  - Commit screenshots only when the plan explicitly lists them as tracked evaluation assets.
- **Review gate:** for a UI change, the Reviewer checks the proof table against the diff and confirms each listed file exists on disk. It reports a missing table, a missing file (screenshot, recording or frame strip) or an uncovered screen, state or animated flow as a finding.
