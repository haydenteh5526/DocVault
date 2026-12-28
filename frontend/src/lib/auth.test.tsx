// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider, useAuth, accountIdFromToken } from './auth'
import { currentSession, endSession } from './session'
import { readWithWaiting, trackReply } from './waitingReplies'
import { queryClient } from './queryClient'

afterEach(() => {
  cleanup()
  queryClient.clear()
  localStorage.clear()
})

function token(sub: string) {
  return `h.${btoa(JSON.stringify({ sub }))}.s`
}

describe('accountIdFromToken', () => {
  it('reads the account id from the token', () => {
    expect(accountIdFromToken(token('a1'))).toBe('a1')
    expect(accountIdFromToken(null)).toBeNull()
    expect(accountIdFromToken('')).toBeNull()
    expect(accountIdFromToken('not-a-token')).toBeNull()
    expect(accountIdFromToken(`h.${btoa('not json')}.s`)).toBeNull()
    expect(accountIdFromToken(`h.${btoa(JSON.stringify({ name: 'x' }))}.s`)).toBeNull()
  })
})

describe('AuthProvider', () => {
  it('drops shared history at startup and only the current history on logout', () => {
    let auth!: ReturnType<typeof useAuth>
    function Probe() { auth = useAuth(); return null }
    localStorage.setItem('token', token('a'))
    for (const suffix of ['', ':a', ':b']) localStorage.setItem('docvault-recent-searches' + suffix, '["gas"]')
    render(<AuthProvider><Probe /></AuthProvider>)
    expect(localStorage.getItem('docvault-recent-searches')).toBeNull()
    act(() => auth.logout())
    expect(localStorage.getItem('docvault-recent-searches:a')).toBeNull()
    expect(localStorage.getItem('docvault-recent-searches:b')).toBe('["gas"]')
  })

  it.each([
    ['signing out', (auth: ReturnType<typeof useAuth>) => auth.logout()],
    ['signing in as someone else', (auth: ReturnType<typeof useAuth>) => auth.login(token('b1'))],
    ['signing out and in again as the same person', (auth: ReturnType<typeof useAuth>) => { auth.logout(); auth.login(token('a1')) }],
    ['a switch in another tab', () => {
      localStorage.setItem('token', token('b1'))
      window.dispatchEvent(new StorageEvent('storage', { key: 'token', newValue: token('b1') }))
    }],
  ])('%s forgets the questions still waiting for a reply, at once', async (_, change) => {
    let auth!: ReturnType<typeof useAuth>
    function Probe() { auth = useAuth(); return null }
    localStorage.setItem('token', token('a1'))
    render(<QueryClientProvider client={queryClient}><AuthProvider><Probe /></AuthProvider></QueryClientProvider>)
    trackReply('chat', 'Private question', new Promise(() => {}))
    expect((await readWithWaiting('chat', async () => null)).waiting?.question).toBe('Private question')
    const session = currentSession()
    const opened = auth.sessionId
    act(() => {
      change(auth)
      // Before any render: work that finishes now must already see the change.
      expect(session.isCurrent()).toBe(false)
    })
    // The app opens its pages again (App.tsx).
    expect(auth.sessionId).not.toBe(opened)
    expect((await readWithWaiting('chat', async () => null)).waiting).toBeUndefined()
  })

  it('follows another tab where the same person signs out and in again, and keeps everything when a token is refreshed', () => {
    let auth!: ReturnType<typeof useAuth>
    function Probe() { auth = useAuth(); return null }
    localStorage.setItem('token', token('a1'))
    render(<QueryClientProvider client={queryClient}><AuthProvider><Probe /></AuthProvider></QueryClientProvider>)
    const opened = auth.sessionId
    const change = (next: string | null) => {
      if (next) localStorage.setItem('token', next)
      else localStorage.removeItem('token')
      act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'token', newValue: next })) })
    }
    queryClient.setQueryData(['document', 'd1'], { id: 'd1' })
    change(`h.${btoa(JSON.stringify({ sub: 'a1', exp: 2 }))}.s`)
    expect(auth.sessionId).toBe(opened)
    expect(queryClient.getQueryData(['document', 'd1'])).toBeDefined()

    endSession()
    change(null)
    expect(auth.isAuthenticated).toBe(false)
    queryClient.setQueryData(['document', 'd1'], { id: 'd1' })
    endSession()
    change(token('a1'))
    expect(auth.accountId).toBe('a1')
    expect(auth.sessionId).not.toBe(opened)
    expect(queryClient.getQueryData(['document', 'd1'])).toBeUndefined()
  })

  it('stores the session the moment login() is called, before any render', () => {
    let auth!: ReturnType<typeof useAuth>
    function Probe() { auth = useAuth(); return null }
    render(<QueryClientProvider client={queryClient}><AuthProvider><Probe /></AuthProvider></QueryClientProvider>)
    // Called outside act(), so no render or effect has run when the storage is read.
    auth.login(token('s1'), 'refresh-s1')
    expect(localStorage.getItem('token')).toBe(token('s1'))
    expect(localStorage.getItem('refresh_token')).toBe('refresh-s1')
  })

  // Review finding L1: the early storage write must also update what the tab compares storage events against.
  it('a sign-out in another tab right after login() is followed, not overwritten', async () => {
    let auth!: ReturnType<typeof useAuth>
    function Probe() { auth = useAuth(); return null }
    render(<QueryClientProvider client={queryClient}><AuthProvider><Probe /></AuthProvider></QueryClientProvider>)
    auth.login(token('s1'))
    // Before this tab has rendered the new session, another tab signs out: it clears the shared
    // storage, then this tab receives the event.
    localStorage.removeItem('token')
    window.dispatchEvent(new StorageEvent('storage', { key: 'token', newValue: null }))
    // login() ran outside act, so React scheduled its render on its own scheduler: let that run too.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
    expect(auth.isAuthenticated).toBe(false)
    // This tab's render must not write the old session back.
    expect(localStorage.getItem('token')).toBeNull()
  })

  it('signing in and signing out drop every cached query', () => {
    let auth!: ReturnType<typeof useAuth>
    function Probe() {
      auth = useAuth()
      return null
    }
    localStorage.setItem('token', token('a1'))
    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider><Probe /></AuthProvider>
      </QueryClientProvider>,
    )
    expect(auth.accountId).toBe('a1')

    const seed = () => {
      queryClient.setQueryData(['document', 'd1'], { id: 'd1' })
      queryClient.setQueryData(['housemates', 'a1'], [{ id: 'h1', label: 'Aoife' }])
    }
    seed()
    act(() => auth.logout())
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)

    seed()
    act(() => auth.login(token('b1')))
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
    expect(auth.accountId).toBe('b1')
  })

  describe('changes made in another tab', () => {
    let auth!: ReturnType<typeof useAuth>
    function Probe() {
      auth = useAuth()
      return null
    }
    function mount(initialToken: string | null) {
      if (initialToken) localStorage.setItem('token', initialToken)
      render(
        <QueryClientProvider client={queryClient}>
          <AuthProvider><Probe /></AuthProvider>
        </QueryClientProvider>,
      )
    }
    type Write = [key: string, value: string | null]
    const store = ([key, value]: Write) => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value) }
    const tell = ([key, newValue]: Write) => act(() => { window.dispatchEvent(new StorageEvent('storage', { key, newValue })) })
    /** A write in another tab. The browser stores it first and tells this tab afterwards. */
    function otherTab(key: string, newValue: string | null) {
      store([key, newValue])
      tell([key, newValue])
    }
    /** Two writes in another tab, told in this order: each before the next is made, or both when all are stored. */
    function otherTabWrites(writes: Write[], timing: string, eachTime: () => void = () => {}) {
      if (timing === 'after both writes') writes.forEach(store)
      for (const write of writes) {
        if (timing === 'after each write') store(write)
        tell(write)
        eachTime()
      }
    }
    const orders: [string, (writes: Write[]) => Write[]][] = [['session first', w => w], ['token first', w => [...w].reverse()]]
    const cases = orders.flatMap(([order, arrange]) => ['after each write', 'after both writes'].map(timing => ({ order, timing, arrange })))
    const cached = () => queryClient.getQueryData(['document', 'd1'])
    const fill = () => queryClient.setQueryData(['document', 'd1'], { id: 'd1' })

    it.each(cases)('follows a sign-in as someone else ($order, $timing) without a moment signed out', ({ timing, arrange }) => {
      mount(token('a1'))
      const opened = auth.sessionId
      fill()
      otherTabWrites(arrange([['session', 'n1'], ['token', token('b1')]]), timing, () => expect(auth.isAuthenticated).toBe(true))
      expect([auth.accountId, auth.token]).toEqual(['b1', token('b1')])
      expect(auth.sessionId).toBe(currentSession().id)
      expect(auth.sessionId).not.toBe(opened)
      expect(cached()).toBeUndefined()
    })

    it.each(cases)('follows a sign-out ($order, $timing)', ({ timing, arrange }) => {
      mount(token('a1'))
      fill()
      otherTabWrites(arrange([['session', 'n1'], ['token', null]]), timing)
      expect([auth.isAuthenticated, auth.token]).toEqual([false, null])
      expect(auth.sessionId).toBe(currentSession().id)
      expect(cached()).toBeUndefined()
    })

    it('clears nothing again when the second event brings nothing new', () => {
      mount(token('a1'))
      store(['session', 'n1'])
      store(['token', token('b1')])
      tell(['session', 'n1'])
      const followed = auth.sessionId
      fill()
      tell(['token', token('b1')])
      expect(auth.sessionId).toBe(followed)
      expect(cached()).toBeDefined()
    })

    it('opens the pages again for a new session with the same token', () => {
      mount(token('a1'))
      const opened = auth.sessionId
      fill()
      // The server gives the same token twice within a second, and then the browser reports only the session.
      otherTab('session', 'n1')
      expect([auth.accountId, auth.token]).toEqual(['a1', token('a1')])
      expect(auth.sessionId).not.toBe(opened)
      expect(auth.sessionId).toBe(currentSession().id)
      expect(cached()).toBeUndefined()
    })

    it('signs out when the browser storage is cleared', () => {
      mount(token('a1'))
      fill()
      localStorage.clear()
      act(() => { window.dispatchEvent(new StorageEvent('storage', { key: null, newValue: null })) })
      expect([auth.isAuthenticated, auth.token]).toEqual([false, null])
      expect(cached()).toBeUndefined()
    })

    it('keeps the session and the cache through a refresh, with the new token', () => {
      endSession()
      mount(token('a1'))
      const opened = auth.sessionId
      fill()
      otherTab('token', token('a1') + 'x')
      expect(auth.token).toBe(token('a1') + 'x')
      expect(auth.sessionId).toBe(opened)
      expect(cached()).toBeDefined()
    })

    it('a token removed in another tab signs this tab out', () => {
      mount(token('a1'))
      expect(auth.isAuthenticated).toBe(true)
      queryClient.setQueryData(['document', 'd1'], { id: 'd1' })

      otherTab('token', null)

      expect(auth.isAuthenticated).toBe(false)
      expect(auth.token).toBeNull()
      expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
    })

    it('a token set in another tab signs this tab in', () => {
      mount(null)
      expect(auth.isAuthenticated).toBe(false)

      otherTab('token', token('b1'))

      expect(auth.isAuthenticated).toBe(true)
      expect(auth.accountId).toBe('b1')
    })

    it('a different account in another tab drops the cached data', () => {
      mount(token('a1'))
      queryClient.setQueryData(['document', 'd1'], { id: 'd1' })

      otherTab('token', token('b1'))

      expect(auth.accountId).toBe('b1')
      expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
    })

    it('a refreshed token for the same account keeps the cache', () => {
      mount(token('a1'))
      queryClient.setQueryData(['document', 'd1'], { id: 'd1' })

      otherTab('token', token('a1') + 'x')

      expect(auth.accountId).toBe('a1')
      expect(queryClient.getQueryData(['document', 'd1'])).toEqual({ id: 'd1' })
    })

    it('ignores other keys', () => {
      mount(token('a1'))
      otherTab('theme', 'dark')
      expect(auth.isAuthenticated).toBe(true)
    })
  })
})
