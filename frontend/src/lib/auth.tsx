import { createContext, useContext, useState, useEffect, useRef, type ReactNode } from 'react'
import { queryClient } from './queryClient'
import { forgetWaitingReplies } from './waitingReplies'

/** The account id is the access token's `sub` claim. Returns null for a missing or malformed token. */
export function accountIdFromToken(token: string | null): string | null {
  if (!token) return null
  try {
    const payload = token.split('.')[1]
    if (!payload) return null
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    const sub = (JSON.parse(atob(padded)) as { sub?: unknown } | null)?.sub
    return typeof sub === 'string' && sub !== '' ? sub : null
  } catch {
    return null
  }
}

/**
 * True while `accountId` is the account signed in to this browser, in any tab. Work that takes more than one request
 * checks it before each further request, cache write or message, because every request uses whichever token is stored.
 */
export function isCurrentAccount(accountId: string | null): boolean {
  return accountIdFromToken(localStorage.getItem('token')) === accountId
}

/** Cached data and questions waiting for a reply belong to the account that is leaving. */
function forgetAccount() {
  queryClient.clear()
  forgetWaitingReplies()
}

interface AuthContextType {
  token: string | null
  login: (token: string, refreshToken?: string | null) => void
  logout: () => void
  isAuthenticated: boolean
  accountId: string | null
}

const AuthContext = createContext<AuthContextType>(null!)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('token'))

  const tokenRef = useRef(token)

  useEffect(() => {
    tokenRef.current = token
    if (token) localStorage.setItem('token', token)
    else localStorage.removeItem('token')
  }, [token])

  // Another tab signed in, signed out or switched account: follow it. The event
  // only fires in the other tabs, so this tab's own writes never loop back.
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== 'token') return
      const next = event.newValue
      const previous = tokenRef.current
      if (next === previous) return
      // Cached data belongs to the previous account. A refreshed token keeps the same account.
      if (next === null || accountIdFromToken(previous) !== accountIdFromToken(next)) forgetAccount()
      tokenRef.current = next
      setToken(next)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  function login(accessToken: string, refreshToken?: string | null) {
    // Drop everything of the previous account before the new token is used.
    forgetAccount()
    if (refreshToken) localStorage.setItem('refresh_token', refreshToken)
    // Stored now, not only by the effect after the next render: a sign-in may run in a transition that
    // holds the render while the app loads, and the session must already be saved when the URL changes.
    localStorage.setItem('token', accessToken)
    // And compare storage events against it from now on, so another tab signing out in the meantime is followed.
    tokenRef.current = accessToken
    setToken(accessToken)
  }

  function logout() {
    forgetAccount()
    localStorage.removeItem('refresh_token')
    // Now, and not only by the effect after the next render, so nothing still running can use it.
    localStorage.removeItem('token')
    setToken(null)
  }

  return (
    <AuthContext.Provider value={{
      token,
      login,
      logout,
      isAuthenticated: !!token,
      accountId: accountIdFromToken(token),
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
