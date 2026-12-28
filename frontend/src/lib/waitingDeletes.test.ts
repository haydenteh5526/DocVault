// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { currentSession, endSession } from './session'
import { holdDelete } from './waitingDeletes'

const token = (sub: string, more = {}) => `h.${btoa(JSON.stringify({ sub, ...more }))}.s`
const close = () => window.dispatchEvent(new Event('pagehide'))
const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() => Promise.resolve(new Response(null, { status: 204 })))
/** A delete the way the library holds one: it belongs to the session it was made in. */
function remove(id: string) {
  const session = currentSession()
  const settled = vi.fn()
  holdDelete(id, { current: session.isCurrent, sending: () => {}, settled })
  return settled
}

beforeEach(() => {
  localStorage.setItem('token', token('a1'))
  vi.stubGlobal('fetch', fetch)
})
afterEach(() => {
  close()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  localStorage.clear()
})

describe('a delete waiting when the page closes', () => {
  it("goes out for its own session, with that session's newest token", async () => {
    const settled = remove('d1')
    localStorage.setItem('token', token('a1', { renewed: 1 }))
    close()
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('/api/v1/documents/bulk/delete')
    expect(init).toMatchObject({ keepalive: true, headers: { Authorization: 'Bearer ' + token('a1', { renewed: 1 }) } })
    expect(JSON.parse(init.body as string)).toEqual({ document_ids: ['d1'] })
    await vi.waitFor(() => expect(settled).toHaveBeenCalledWith(true))
  })

  it.each([
    ['someone else signed in', token('b1')],
    ['the owner signed out', null],
    ['the same person signed out and in again', token('a1')],
  ])('goes nowhere once %s', async (_, next) => {
    const settled = remove('d1')
    endSession()
    if (next) localStorage.setItem('token', next)
    else localStorage.removeItem('token')
    close()
    expect(fetch).not.toHaveBeenCalled()
    // The next session's own delete still goes, alone.
    if (next) {
      remove('d2')
      close()
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(fetch.mock.calls[0][1].headers).toMatchObject({ Authorization: 'Bearer ' + next })
      expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toEqual({ document_ids: ['d2'] })
    }
    expect(settled).not.toHaveBeenCalled()
  })

  it('tells nobody how it ended once the session is over', async () => {
    const settled = remove('d1')
    close()
    endSession()
    localStorage.setItem('token', token('b1'))
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(settled).not.toHaveBeenCalled()
  })
})
