# Plan: account fixes from the hands-on test

**Status:** part of the owner's 27 December request to get the app ready to try.
**Branch:** `fix/accounts`, from `main` at `fc448c8`.
**Size:** about 120 lines of app code and 200 of tests. One migration, for an index. No dependency or new route.
**Source:** problems 3, 4, 5, 18 and part of 19 in the 27 December hands-on test. Its screenshots are in `evaluation/visual-proof/hands-on-2026-12-27/` in the main checkout (ignored by Git).

## Problems and fixes

### 1. Email addresses are case-sensitive (High)

Someone who registers as `Robin@example.com` can't sign in as `robin@example.com`. The reset page says a link was sent, but none is, and the second spelling can open a second account.

- One helper, `find_user_by_email(db, email, lock=False)`, compares `lower(users.email COLLATE "C")` with the address after lowering only A to Z, so lookalike letters stay different (changed after the code review). Register, resend verification, sign in, the 2FA step, password reset and Google sign-in all use it.
- New accounts store the address in lower case. Existing rows are not changed. Migration 022 only adds an index for the lookup.
- If two old accounts differ only in case, the one spelled exactly as typed wins, then the oldest. Accounts are never merged. Register refuses an address that matches any existing account.
- The replies that hide whether an account exists stay exactly the same, and so does their timing.

### 2. Settings says two-factor sign-in is off when it is on (High)

`/auth/me` returns `two_factor_enabled`. Settings reads it, so "Disable 2FA" is there after a reload. It never returns the secret. While the state loads, neither button shows. If it can't be read: "Could not check two-factor sign-in." and "Try again".

Turning it on or off checks the response. A failure to turn it off says "Could not turn off two-factor sign-in. Try again." and the state stays on.

### 3. A failed account deletion looks like success (High)

`deleteAccount` throws when the server refuses. Settings then keeps the owner signed in and says, in a `role="alert"`, "Could not delete your account. Some files may already be gone. Try again." Buttons are disabled while it runs.

After the design review the server also changed its order. It deletes the account row, then the files, and commits last, so a refused delete touches no file and a storage failure keeps the account. A storage failure part of the way through can still leave some files gone. Cancel now covers the whole place "Delete account" had, at any font size, so a second click there never reaches the red button.

### 4. A new display name doesn't show until a reload, and a long one breaks (Low)

After saving, the profile used by the sidebar and the greeting is refreshed. Names are limited to 100 characters on the server (422) and in both fields, in register and Settings. A failed save shows an error and gives the button back.

The Profile page also edits the name, which this plan first missed. It gets the same limit, refresh, error and Save button (added 27 December by the Architect).

## Tests, written first

1. Every route above with mixed case, including Google and a locked row. Two registrations at once with different case leave one account.
2. Two old accounts that differ only in case: each signs in with its own spelling, and neither can reach the other.
3. An unknown address, a wrong password and an unverified account give the same replies as today.
4. `/auth/me` with 2FA on, off and pending, and no secret in the reply. Settings after a reload, and a failed turn-off.
5. A failed deletion keeps the session and shows the message. A successful one signs out.
6. Names of 100 and 101 characters in both places. The sidebar shows a new name at once.

## Checks

- [x] The tests fail first, then pass. The full backend and frontend suites pass.
- [x] Proof at 1366×768 of Settings with 2FA on, off and unreadable, a failed deletion and the new name in the sidebar, and the main state at 390×844, 820×1180 and 1920×1080.
- [ ] Code review with `reviewer-deep`, because this is sign-in. Design review of the proof.

## Left out

Asking for a password or code before turning 2FA off or deleting the account. That is a separate decision for the owner.
