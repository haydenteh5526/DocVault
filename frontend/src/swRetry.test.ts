import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const source = readFileSync(resolve(__dirname, '../public/sw.js'), 'utf8')
const origin = 'https://docvault.test'
const first = new TypeError('first failure')
const second = new TypeError('second failure')
const file = { ok: true, status: 200 }

/** Runs public/sw.js with these answers from the network, in order. An error is a request that got no response. */
function worker(...network: unknown[]) {
  const listeners: Record<string, (event: Record<string, unknown>) => void> = {}
  const fetchStub = vi.fn(async () => {
    const next = network.shift()
    if (next instanceof Error) throw next
    return next
  })
  const caches = { match: vi.fn(async (): Promise<unknown> => undefined), open: vi.fn(async () => ({ addAll: vi.fn(async () => {}) })) }
  const self = { addEventListener: (name: string, listener: never) => { listeners[name] = listener }, location: { origin }, skipWaiting: vi.fn() }
  new Function('self', 'caches', 'fetch', source)(self, caches, fetchStub)
  function get(request: Record<string, unknown>) {
    let responded: Promise<unknown> | undefined
    listeners.fetch({
      request: { method: 'GET', mode: 'cors', destination: 'script', url: `${origin}/assets/page.js`, signal: { aborted: false }, ...request },
      respondWith: (value: Promise<unknown>) => { responded = value },
      waitUntil: () => {},
    })
    // Settled into a value, so a late failure is never unhandled.
    return responded?.then(value => ({ value }), (error: unknown) => ({ error }))
  }
  return { get, fetchStub, caches, install: (event: Record<string, unknown>) => listeners.install({ waitUntil: () => {}, ...event }) }
}

describe('a script or style that cannot be fetched', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it.each(['script', 'style'])('is asked for once more after a second (%s)', async destination => {
    const { get, fetchStub, caches } = worker(first, file)
    const result = get({ destination })
    await vi.advanceTimersByTimeAsync(999)
    expect(fetchStub).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(await result).toEqual({ value: file })
    expect(fetchStub).toHaveBeenCalledTimes(2)
    // Nothing is stored, and the cache is read as before: once, first.
    expect(caches.match).toHaveBeenCalledTimes(1)
    expect(caches.open).not.toHaveBeenCalled()
  })

  it('gives the first error when the second try fails too, and does not try a third time', async () => {
    const { get, fetchStub } = worker(first, second, file)
    const result = get({})
    await vi.advanceTimersByTimeAsync(5000)
    expect(await result).toEqual({ error: first })
    expect(fetchStub).toHaveBeenCalledTimes(2)
  })

  it.each([404, 500])('is not asked for again after a %s', async status => {
    const { get, fetchStub } = worker({ ok: false, status }, file)
    const result = get({})
    await vi.advanceTimersByTimeAsync(5000)
    expect(await result).toEqual({ value: { ok: false, status } })
    expect(fetchStub).toHaveBeenCalledTimes(1)
  })

  it('is not asked for again when the page cancelled it, before or during the wait', async () => {
    for (const early of [true, false]) {
      const { get, fetchStub } = worker(first, file)
      const signal = { aborted: early }
      const result = get({ signal })
      await vi.advanceTimersByTimeAsync(500)
      signal.aborted = true
      await vi.advanceTimersByTimeAsync(5000)
      expect(await result).toEqual({ error: first })
      expect(fetchStub).toHaveBeenCalledTimes(1)
    }
  })

  it.each([
    ['a picture', { destination: 'image', url: `${origin}/icon.png` }],
    ["another site's script", { url: 'https://elsewhere.test/a.js' }],
    ['a request the page made itself', { destination: '', url: `${origin}/data.json` }],
  ])('leaves %s at one try', async (_, request) => {
    const { get, fetchStub } = worker(first, file)
    const result = get(request)
    await vi.advanceTimersByTimeAsync(5000)
    expect(await result).toEqual({ error: first })
    expect(fetchStub).toHaveBeenCalledTimes(1)
  })

  it('asks for a page address once, then uses the stored shell', async () => {
    const { get, fetchStub, caches } = worker(first, file)
    caches.match.mockResolvedValue('shell')
    const result = get({ mode: 'navigate', destination: 'document', url: `${origin}/app` })
    await vi.advanceTimersByTimeAsync(5000)
    expect(await result).toEqual({ value: 'shell' })
    expect(fetchStub).toHaveBeenCalledTimes(1)
  })

  it('sends API calls straight to the network, never twice, and still tries a page file twice', async () => {
    const { get, fetchStub, install } = worker(first, file)
    const addRoutes = vi.fn(async () => {})
    install({ addRoutes })
    expect(addRoutes).toHaveBeenCalledWith([{ condition: { urlPattern: '/api/*' }, source: 'network' }])
    // A browser without that rule passes API calls to the worker, which leaves them alone.
    for (const method of ['GET', 'POST', 'DELETE']) expect(get({ method, destination: '', url: `${origin}/api/v1/documents/1` })).toBeUndefined()
    await vi.advanceTimersByTimeAsync(5000)
    expect(fetchStub).not.toHaveBeenCalled()
    const result = get({})
    await vi.advanceTimersByTimeAsync(1000)
    expect(await result).toEqual({ value: file })
    expect(fetchStub).toHaveBeenCalledTimes(2)
  })

  it('never handles an API request or an upload', () => {
    const { get, fetchStub } = worker(first)
    expect(get({ method: 'POST', destination: '', url: `${origin}/api/v1/documents` })).toBeUndefined()
    expect(get({ destination: '', url: `${origin}/api/v1/documents` })).toBeUndefined()
    expect(fetchStub).not.toHaveBeenCalled()
  })
})
