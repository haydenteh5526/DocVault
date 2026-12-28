// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setFavourite, type Document } from './api'
import { changeFavourite, patchDocument } from './documentCache'
import { endSession } from './session'

vi.mock('./api', () => ({ setFavourite: vi.fn() }))

let client: QueryClient
const inList = () => client.getQueryData<Document[]>(['documents'])?.map(doc => [doc.id, doc.title, doc.is_favourite])
const onPage = () => client.getQueryData<Document>(['document', 'a'])
/** Each call waits until it is answered, so a test decides the order. */
let calls: { state: boolean; answer: () => Promise<void>; refuse: () => Promise<void> }[]

beforeEach(() => {
  client = new QueryClient()
  const doc = { id: 'a', title: 'Gas', is_favourite: false } as Document
  client.setQueryData(['documents'], [doc, { ...doc, id: 'b' }])
  client.setQueryData(['document', 'a'], doc)
  calls = []
  vi.mocked(setFavourite).mockImplementation((_, state) => new Promise((resolve, reject) => {
    const settle = (act: () => void) => async () => { act(); await new Promise(next => setTimeout(next)) }
    calls.push({ state, answer: settle(() => resolve({ is_favourite: state })), refuse: settle(() => reject(new Error('offline'))) })
  }))
})
afterEach(() => vi.clearAllMocks())

describe('one document in the list and on its page', () => {
  it('changes in both, and nothing appears where nothing was loaded', () => {
    patchDocument(client, 'a', { title: 'Water' })
    expect(inList()).toEqual([['a', 'Water', false], ['b', 'Gas', false]])
    expect(onPage()?.title).toBe('Water')
    client.clear()
    patchDocument(client, 'a', { title: 'Water' })
    expect(inList()).toBeUndefined()
    expect(onPage()).toBeUndefined()
  })

  it('shows a star at once in both, sends the state shown and marks both for a refresh', async () => {
    const done = changeFavourite(client, 'a', true)
    expect(inList()![0][2]).toBe(true)
    expect(onPage()?.is_favourite).toBe(true)
    expect(calls.map(call => call.state)).toEqual([true])
    await calls[0].answer()
    expect(await done).toBe(true)
    for (const key of [['documents'], ['document', 'a']]) expect(client.getQueryState(key)?.isInvalidated).toBe(true)
  })

  it('sends quick presses one after the other, so the last one shown is the one saved', async () => {
    const first = changeFavourite(client, 'a', true)
    const second = changeFavourite(client, 'a', false)
    expect(onPage()?.is_favourite).toBe(false)
    expect(calls).toHaveLength(1)
    await calls[0].answer()
    expect(calls.map(call => call.state)).toEqual([true, false])
    await calls[1].answer()
    // Only the first press reports the outcome, so there is one message.
    expect([await first, await second]).toEqual([false, null])
    expect(onPage()?.is_favourite).toBe(false)
  })

  it('goes back to what was last saved when a change fails', async () => {
    const first = changeFavourite(client, 'a', true)
    void changeFavourite(client, 'a', false)
    await calls[0].answer()
    const failed = expect(first).rejects.toThrow('offline')
    await calls[1].refuse()
    await failed
    expect(inList()![0][2]).toBe(true)
    expect(onPage()?.is_favourite).toBe(true)
    // The next press starts afresh.
    void changeFavourite(client, 'a', false)
    expect(calls).toHaveLength(3)
  })

  it.each(['answer', 'refuse'] as const)('sends and shows nothing more once its session has ended (%s)', async outcome => {
    const settled = vi.fn()
    changeFavourite(client, 'a', true).then(settled, settled)
    void changeFavourite(client, 'a', false)
    // The session ends after the answer has come back, while it is still being read.
    endSession()
    client.setQueryData(['documents'], [{ id: 'a', title: 'Gas', is_favourite: true }])
    client.setQueryData(['document', 'a'], { id: 'a', title: 'Gas', is_favourite: true } as Document)
    await calls[0][outcome]()
    expect(calls).toHaveLength(1)
    // Null tells the page to say nothing.
    expect(settled.mock.calls).toEqual([[null]])
    expect(inList()).toEqual([['a', 'Gas', true]])
    expect(onPage()?.is_favourite).toBe(true)
    expect(client.getQueryState(['documents'])?.isInvalidated).toBe(false)
  })

  it('does not wait in a new session for a request of the last one, which never answers', async () => {
    void changeFavourite(client, 'a', true)
    endSession()
    client.setQueryData(['document', 'a'], { id: 'a', title: 'Gas', is_favourite: false } as Document)
    const next = changeFavourite(client, 'a', true)
    expect(calls).toHaveLength(2)
    await calls[1].answer()
    expect(await next).toBe(true)
  })
})
