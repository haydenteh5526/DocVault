// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from './api'
import { currentSession, endSession } from './session'

const token = (sub: string, more = {}) => `h.${btoa(JSON.stringify({ sub, ...more }))}.s`
const signIn = (sub: string) => { endSession(); localStorage.setItem('token', token(sub)) }
/** Whether a promise has settled once everything already under way has run. */
async function settled(work: Promise<unknown>) {
  let done = false
  work.then(() => { done = true }, () => { done = true })
  await new Promise(resolve => setTimeout(resolve, 0))
  await new Promise(resolve => setTimeout(resolve, 0))
  return done
}

beforeEach(() => signIn('a1'))
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('a session', () => {
  it.each([
    ['someone else signs in', () => signIn('b1')],
    ['the owner signs out', () => { endSession(); localStorage.removeItem('token') }],
    ['the same person signs out and in again', () => { endSession(); localStorage.removeItem('token'); signIn('a1') }],
  ])('ends when %s, and work kept in it never goes on', async (_, change) => {
    const session = currentSession()
    let answer!: (value: string) => void, fail!: (error: Error) => void
    const answered = session.keep(new Promise<string>(resolve => { answer = resolve }))
    const failed = session.keep(new Promise<string>((_resolve, reject) => { fail = reject }))
    change()
    expect(session.isCurrent()).toBe(false)
    answer('late')
    fail(new Error('late'))
    expect(await settled(answered)).toBe(false)
    expect(await settled(failed)).toBe(false)
    expect(currentSession().isCurrent()).toBe(true)
  })

  it('goes on through a token refresh, and settles its work as usual', async () => {
    const session = currentSession()
    localStorage.setItem('token', token('a1', { exp: 2 }))
    expect(session.isCurrent()).toBe(true)
    expect(session.id).toBe(currentSession().id)
    await expect(session.keep(Promise.resolve('value'))).resolves.toBe('value')
    await expect(session.keep(Promise.reject(new Error('refused')))).rejects.toThrow('refused')
  })
})

/**
 * Requests made without a session. Anything else exported by api.ts must end with the session it started in, so a new
 * call is covered without being added here.
 */
const PUBLIC = ['getAuthProviders', 'registerUser', 'verifyEmail', 'loginUser', 'verify2FA', 'forgotPassword', 'resetPassword', 'resendVerification']
const NOT_REQUESTS = ['ApiError', 'AuthError', 'detailMessage']
/** Only renews a token that is about to end, through the refresh tested below, so it is not a request every time. */
const RENEWAL = ['keepSignInFresh']
const calls = Object.entries(api as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>)
  .filter(([name, value]) => typeof value === 'function' && ![...PUBLIC, ...NOT_REQUESTS, ...RENEWAL].includes(name))

describe('every signed-in request', () => {
  it('is found by this test', () => {
    expect(calls.length).toBeGreaterThan(50)
  })

  describe.each(calls)('%s', (_, call) => {
    it.each([200, 401, 500, 'offline'])('goes nowhere once the same person has signed out and in again (%s)', async outcome => {
      let respond!: () => void
      const fetch = vi.fn(() => new Promise<Response>((resolve, reject) => {
        respond = () => outcome === 'offline' ? reject(new TypeError('Failed to fetch')) : resolve(Response.json({}, { status: outcome as number }))
      }))
      vi.stubGlobal('fetch', fetch)
      const work = call('x', 'y', {})
      expect(fetch).toHaveBeenCalledTimes(1)
      signIn('a1')
      localStorage.setItem('refresh_token', 'new')
      const stored = { ...localStorage }
      respond()
      expect(await settled(work)).toBe(false)
      expect(fetch).toHaveBeenCalledTimes(1)
      // A late 401 must not sign out the new session, or refresh with its token.
      expect({ ...localStorage }).toEqual(stored)
    })
  })
})

it('a refresh that finishes in the next session stores nothing', async () => {
  localStorage.setItem('refresh_token', 'old')
  let refreshed!: () => void
  vi.stubGlobal('fetch', vi.fn((url: string) => url.endsWith('/auth/refresh')
    ? new Promise<Response>(resolve => { refreshed = () => resolve(Response.json({ access_token: token('a1', { late: 1 }), refresh_token: 'late' })) })
    : Promise.resolve(Response.json({}, { status: 401 }))))
  const work = api.getOverview()
  await vi.waitFor(() => expect(refreshed).toBeDefined())
  signIn('a1')
  localStorage.setItem('refresh_token', 'new')
  refreshed()
  expect(await settled(work)).toBe(false)
  expect(localStorage.getItem('refresh_token')).toBe('new')
  expect(localStorage.getItem('token')).toBe(token('a1'))
})
