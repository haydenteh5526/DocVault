import { useState } from 'react'

function claimsOf(token: string | null): { sub?: unknown; exp?: unknown } | null {
  if (!token) return null
  try {
    const payload = token.split('.')[1]
    if (!payload) return null
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    return JSON.parse(atob(padded)) as { sub?: unknown; exp?: unknown } | null
  } catch {
    return null
  }
}

/** The account id is the access token's `sub` claim. Returns null for a missing or malformed token. */
export function accountIdFromToken(token: string | null): string | null {
  const sub = claimsOf(token)?.sub
  return typeof sub === 'string' && sub !== '' ? sub : null
}

/** When the access token ends, in milliseconds, or null if it doesn't say. */
export function tokenExpiry(token: string | null): number | null {
  const exp = claimsOf(token)?.exp
  return typeof exp === 'number' ? exp * 1000 : null
}

/** One signed-in stretch of one account, from its sign-in to its sign-out, in every tab of this browser. */
export interface Session {
  readonly id: string
  readonly accountId: string | null
  /** False for good once the account has signed out, even if the same person signs in again. */
  isCurrent(): boolean
  /** Settles as `work` does, but only while the session lasts. After that it never settles, so nothing that waits for it goes on. */
  keep<T>(work: Promise<T>): Promise<T>
}

const NUMBER = 'session'
const storedId = () => `${accountIdFromToken(localStorage.getItem('token'))}:${localStorage.getItem(NUMBER)}`

/** The session as it is now. Take it when the work starts and use the same one to the end. */
export function currentSession(): Session {
  const id = storedId()
  const isCurrent = () => storedId() === id
  return {
    id,
    accountId: accountIdFromToken(localStorage.getItem('token')),
    isCurrent,
    keep: work => new Promise((resolve, reject) => {
      work.then(value => { if (isCurrent()) resolve(value) }, error => { if (isCurrent()) reject(error) })
    }),
  }
}

/**
 * Ends every session taken so far. Call it on each sign-in and sign-out, before the token changes, so another tab that
 * hears of the token already finds the new number. Refreshing a token does not call it.
 */
export function endSession(): void {
  localStorage.setItem(NUMBER, `${Date.now()}-${Math.random()}`)
}

/** The session this page was opened in. The app opens every page again for a new session (App.tsx). */
export function usePageSession(): Session {
  return useState(currentSession)[0]
}
