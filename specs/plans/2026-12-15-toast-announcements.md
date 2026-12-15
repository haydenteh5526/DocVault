# Plan: announce toast messages to screen readers (issue #77)

**Status:** approved by the owner on 15 December 2026, with opt-out over removal and Undo timing left as it is
**Issue:** [#77](https://github.com/haydenteh5526/DocVault/issues/77), found in the design review of #78
**Branch:** `fix/toast-announcements`, one PR, from `main` at `52367a6`. Frontend only. No visible change.

## Why

`ToastProvider` (`frontend/src/components/Toast.tsx:38-45`) renders the toast stack with no live region, so screen readers never hear a toast. There are 40 `toast()` calls in 10 files. Most of them have no other announcement: renaming, moving, deleting and filing documents, exports, two-factor changes and conversation errors are all silent.

Five places already announce the same thing through their own region. They would be heard twice if every toast announced itself:

| Caller | Toast | Its own announcement |
| --- | --- | --- |
| `components/overview/NeedsYourYes.tsx:69,74` (Check now) | success and error | `onAnnounce(message)` at line 76, into `Overview.tsx:58` |
| `components/overview/NeedsYourYes.tsx:95` (Try again) | error | `onAnnounce(message)` at line 96 |
| `components/ReadFailed.tsx:44` (Try again) | error | `onAnnounce(message)` at line 45, into `DocumentDetail.tsx:296` |
| `pages/DocumentDetail.tsx:757` (Share) | error | the `role="status"` span at line 768 |
| `pages/Upload.tsx:66,67` (adding files) | error "Only images and PDFs are supported"; info "{name} is already in the queue." | the page's `role="status"` line at line 94, for example "1 unsupported file skipped." or "1 duplicate skipped." (added by the builder on 15 December, approved by the owner) |

## Approach

The provider owns two hidden live regions that always exist in the DOM, and copies each toast's text into one of them. A region that is already present announces new text reliably. A toast that mounts with `role="alert"` on it is not announced by every screen reader. The visible toasts don't change.

- `<div role="status" aria-live="polite" class="sr-only">` for `success` and `info`
- `<div role="alert" aria-live="assertive" class="sr-only">` for `error`

To announce the same message twice in a row, clear the region and set the text on the next tick, as `Overview.tsx:45-53` does. Each region holds only the latest message. Clear it 7 s after it was set, longer than the 6 s a toast with an action stays, so later browsing doesn't find stale text.

Callers that already announce opt out with `announce: false`, so their persistent page regions, and the tests and ARIA evidence from #78 that rely on them, stay as they are.

## Changes

### 1. `frontend/src/components/Toast.tsx`

```ts
type ToastOptions = {
  action?: { label: string; onClick: () => void }
  /** Default true. Set false when the caller already announces the same message in its own live region. */
  announce?: boolean
}

interface ToastContextType {
  toast: (message: string, type?: ToastType, options?: ToastOptions) => () => void
}
```

- `addToast(message, type = 'success', options = {})` keeps returning the dismiss function.
- When `options.announce !== false`, it writes `message` to the polite region (`success` and `info`) or the assertive region (`error`).
- The regions render once inside `ToastProvider`, outside `.toast-stack`, with the existing `sr-only` utility.
- Clear any pending timer on unmount.

### 2. The one action caller

`frontend/src/pages/Dashboard.tsx:214` passes `{ action: { label: 'Undo', onClick } }` instead of the bare action object. The wording is unchanged: "Deleting "{title}"" with Undo.

### 3. The five opt-outs

Add `{ announce: false }` at `NeedsYourYes.tsx:69`, `:74` and `:95`, `ReadFailed.tsx:44`, `DocumentDetail.tsx:757`, and `Upload.tsx:66` and `:67`. Each keeps its own announcement unchanged. Add a one-line comment at each saying why: "announced by the page's own status line".

On the Upload page, screen readers keep hearing the counts, as they do today, but not which file was a duplicate or that only images and PDFs are accepted. Adding the same duplicate twice leaves the status text unchanged, so the second time is probably silent. That is also today's behaviour and is left for later.

No copy changes anywhere.

### 4. Narrower test selectors

The new regions are always on the page, so an existing lookup of `getByRole('status')` or `getByRole('alert')` with no name can now match two elements. Examples include `Upload.test.tsx:181`, some page tests, `e2e/app.spec.ts` and the `failed-read` journey. Narrow only the lookups that break, for example by scoping them to the page's `main` element or matching on text. Keep what each test checks.

## Tests (write first)

`frontend/src/components/Toast.test.tsx`, new `describe('screen reader announcements')`:

1. A `success` toast puts its text in the polite `role="status"` region, and nothing goes in the alert region.
2. An `error` toast puts its text in the `role="alert"` region.
3. An `info` toast with an action is announced politely, and Undo still works.
4. `announce: false` shows the toast but leaves both regions empty.
5. The same message twice in a row is announced twice: the region is cleared, then set again.
6. The region is cleared after 7 s (fake timers).

**Callers:**
- `Overview.test.tsx`: Check now and Try again each put their message only in the Overview's own region. Neither toast region contains it.
- `DocumentDetail.test.tsx`: the failed-read retry error and the share copy error don't appear in the toast regions.
- `Upload.test.tsx`: an unsupported file and a duplicate each update the page's status line, and neither toast region contains the toast text.
- `Dashboard.test.tsx`: Undo on a deleted document still restores it (the changed signature).
- `Dashboard.test.tsx` (or the closest existing test): one ordinary page with no region of its own now announces its toast, for example "Document renamed" in the polite region.

**Playwright (`frontend/e2e/`):** one check on the real app. Rename a document from the Documents list, then expect the polite toast region to contain "Document renamed".

## Visual proof

The toasts look the same, so this PR changes nothing on screen. AGENTS.md asks the Architect for captures before a UI plan. The builder captures the same states on `main` and on the branch instead, which gives the same before-and-after evidence. Each is a screenshot plus an ARIA snapshot at 1366×768 and 390×844:

- **A success toast:** rename a document.
- **An error toast:** the share copy error. Block the clipboard in the test browser.
- **The delete toast with Undo.**

The ARIA snapshots should show the new announcement text on the branch. The screenshots should match `main`, and the design reviewer confirms that.

## Acceptance (issue #77)

- [ ] Every toast is announced once: success and info politely, errors assertively.
- [ ] No screen announces the same message twice through its own region and a toast (the five opt-outs).
- [ ] Toast tests cover the live regions, and at least one page that announces on its own.
- [ ] Desktop and phone visual proof is unchanged.
- [ ] Frontend gates pass: `npx tsc -b`, `npm run lint`, `npm test`, `npm run build`, the new Playwright check, and the pre-commit hook.

## Left for later

The delete toast's Undo disappears after 6 s, and keyboard users have no shortcut to reach it before then. WCAG 2.2.1 (Timing Adjustable) applies. This PR doesn't change it. It would need its own decision, for example keeping the toast until it is dismissed while focus is inside it.

## Owner decisions

1. **Opt-out over removal.** Approved.
2. **Undo timing** stays as it is. Approved.
