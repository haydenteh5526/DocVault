import { createContext, useContext, useState, useEffect, useRef, type ReactNode } from 'react'
import { clearRecentSearches, discardSharedSearches } from './recentSearches'
import { queryClient } from './queryClient'
import { accountIdFromToken, currentSession, endSession, type Session } from './session'
import { forgetWaitingReplies } from './waitingReplies'

export { accountIdFromToken } from './session'

/** Cached data and questions waiting for a reply belong to the session that is ending. */
function forgetSession() {
  queryClient.clear()
  forgetWaitingReplies()
}

interface AuthContextType {
  token: string | null
  login: (token: string, refreshToken?: string | null) => void
  logout: () => void
  isAuthenticated: boolean
  accountId: string | null
  /** Changes on every sign-in and sign-out, and not when a token is refreshed. */
  sessionId: string
}

const AuthContext = createContext<AuthContextType>(null!)

interface SignedIn {
  token: string | null
  session: Session
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SignedIn>(() => ({ token: localStorage.getItem('token'), session: currentSession() }))
  // Known at once, before the next render, so what another tab does in the meantime is compared with it.
  const latest = useRef(state)
  function follow(token: string | null) {
    latest.current = { token, session: currentSession() }
    setState(latest.current)
  }

  useEffect(discardSharedSearches, [])

  // Another tab signed in, signed out or switched account: follow it. The event
  // only fires in the other tabs, so this tab's own writes never loop back.
  // The session and the token arrive as two events, in either order, and only one of them may have changed. Clearing
  // the browser's storage gives one event without a key. So an event only says to look at what is stored now.
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== null && event.key !== 'session' && event.key !== 'token') return
      const next = localStorage.getItem('token')
      const { token, session } = latest.current
      if (next === token && session.isCurrent()) return
      // A refreshed token keeps the session. Everything else has ended it.
      if (!session.isCurrent()) forgetSession()
      follow(next)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  // Both write to storage at once, and not after the next render: a sign-in may run in a transition that holds the
  // render while the app loads, and work still running must already see that its session has ended.
  function login(accessToken: string, refreshToken?: string | null) {
    forgetSession()
    endSession()
    if (refreshToken) localStorage.setItem('refresh_token', refreshToken)
    localStorage.setItem('token', accessToken)
    follow(accessToken)
  }

  function logout() {
    const accountId = latest.current.session.accountId
    forgetSession()
    endSession()
    localStorage.removeItem('refresh_token')
    localStorage.removeItem('token')
    clearRecentSearches(accountId)
    follow(null)
  }

  return (
    <AuthContext.Provider value={{
      token: state.token,
      login,
      logout,
      isAuthenticated: !!state.token,
      accountId: accountIdFromToken(state.token),
      sessionId: state.session.id,
    }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  return useContext(AuthContext)
}
