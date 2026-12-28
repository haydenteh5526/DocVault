// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { addTagToDocument, createTag, removeTagFromDocument, askQuestion, listConversations, renameConversation, togglePinConversation, uploadDocument, bulkDeleteDocuments, deleteDocument, keepSignInFresh, sendDeletesOnClose, getCategories, createCategory, moveToCategory, deleteConversation, shareDocument, detailMessage, forgotPassword, loginUser, renameDocument, resetPassword, verify2FA } from './api'

function reply(status: number, body: unknown) {
  return vi.fn().mockResolvedValue(
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  )
}

afterEach(() => vi.unstubAllGlobals())

it('sends the upload id with the file', async () => {
  const fetch = reply(200, { id: 'd1' })
  vi.stubGlobal('fetch', fetch)
  await uploadDocument(new File(['x'], 'bill.pdf', { type: 'application/pdf' }), 'u1')
  expect(fetch.mock.calls[0][1].body.get('upload_id')).toBe('u1')
  expect(fetch.mock.calls[0][1].body.get('file').name).toBe('bill.pdf')
})

it.each([
  ['a tag', () => createTag('x')],
  ['a tag on a document', () => addTagToDocument('d1', 't1')],
  ['a tag taken off a document', () => removeTagFromDocument('d1', 't1')],
  ['a chat title', () => renameConversation('c1', 'x')],
])('does not count a refused change to %s as saved', async (_, change) => {
  vi.stubGlobal('fetch', reply(422, { detail: [] }))
  await expect(change()).rejects.toMatchObject({ status: 422 })
})

describe('account changes during a protected request', () => {
  const token = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`
  const signIn = (id: string) => {
    localStorage.setItem('token', token(id))
    localStorage.setItem('refresh_token', 'refresh-' + id)
  }
  beforeEach(() => {
    signIn('a1')
    vi.stubGlobal('window', { location: { href: '/app' } })
  })
  afterEach(() => localStorage.clear())

  it.each(['request', 'refresh'])('keeps the replacement session when switched during the %s', async phase => {
    const fetch = vi.fn()
      .mockImplementationOnce(async () => {
        if (phase === 'request') signIn('a2')
        return Response.json({ detail: 'First response' }, { status: 401 })
      })
      .mockImplementationOnce(async () => {
        signIn('a2')
        return Response.json({ access_token: token('a1'), refresh_token: 'rotated' })
      })
      .mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    // The request ends with the session it started in, so nothing after it runs.
    const settled = vi.fn()
    deleteDocument('d1').then(settled, settled)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(settled).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledTimes(phase === 'request' ? 1 : 2)
    expect(localStorage.getItem('token')).toBe(token('a2'))
    expect(localStorage.getItem('refresh_token')).toBe('refresh-a2')
    expect(window.location.href).toBe('/app')
  })

  it('retries once with the refreshed token for the same account', async () => {
    const next = token('a1') + '2'
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ access_token: next, refresh_token: 'rotated' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    await expect(deleteDocument('d1')).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(fetch.mock.calls[2][1].headers.Authorization).toBe('Bearer ' + next)
    expect(localStorage.getItem('refresh_token')).toBe('rotated')
  })

  const expiring = (sub: string, seconds: number) => `h.${btoa(JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + seconds }))}.s`

  it.each([[-1, 1], [20, 1], [600, 0]])('renews a sign-in with %i seconds left %i times', async (seconds, times) => {
    localStorage.setItem('token', expiring('a1', seconds))
    const next = expiring('a1', 900)
    const fetch = vi.fn().mockResolvedValue(Response.json({ access_token: next, refresh_token: 'rotated' }))
    vi.stubGlobal('fetch', fetch)
    await keepSignInFresh()
    expect(fetch).toHaveBeenCalledTimes(times)
    if (times) expect(localStorage.getItem('token')).toBe(next)
  })

  it('leaves the session alone when a sign-in cannot be renewed early', async () => {
    const old = expiring('a1', 20)
    localStorage.setItem('token', old)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await keepSignInFresh()
    expect(localStorage.getItem('token')).toBe(old)
    expect(window.location.href).toBe('/app')
  })

  it('sends the deletes of a closing page in one request that outlives it, once, even when refused', async () => {
    const fetch = reply(401, {})
    vi.stubGlobal('fetch', fetch)
    expect(await sendDeletesOnClose(['d1', 'd2'])).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('/api/v1/documents/bulk/delete')
    expect(init).toMatchObject({ method: 'POST', keepalive: true, headers: { Authorization: 'Bearer ' + token('a1') } })
    expect(JSON.parse(init.body)).toEqual({ document_ids: ['d1', 'd2'] })
    // A closing page must not sign the owner out.
    expect(localStorage.getItem('refresh_token')).toBe('refresh-a1')
    expect(window.location.href).toBe('/app')
  })

  it('sends the deletes with the token it has when the page closes during a renewal, and keeps the session', async () => {
    const old = expiring('a1', 20)
    localStorage.setItem('token', old)
    const renewed = expiring('a1', 900)
    let answer!: (value: Response) => void
    const fetch = vi.fn((...[url]: [string, RequestInit?]) => url.endsWith('/auth/refresh')
      ? new Promise<Response>(resolve => { answer = resolve })
      : Promise.resolve(new Response(null, { status: 401 })))
    vi.stubGlobal('fetch', fetch)
    const renewing = keepSignInFresh()
    // The old token has ended, so the server refuses the delete and the document stays.
    expect(await sendDeletesOnClose(['d1'])).toBe(false)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/v1/auth/refresh', '/api/v1/documents/bulk/delete'])
    expect(fetch.mock.calls[1][1]?.headers).toMatchObject({ Authorization: 'Bearer ' + old })
    expect(localStorage.getItem('refresh_token')).toBe('refresh-a1')
    expect(window.location.href).toBe('/app')
    // Had the browser kept the page, the renewal would still count.
    answer(Response.json({ access_token: renewed, refresh_token: 'rotated' }))
    await renewing
    expect(localStorage.getItem('token')).toBe(renewed)
  })

  it('lets a delete already on its way outlive the page', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    await deleteDocument('d1')
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: 'DELETE', keepalive: true })
  })

  it('clears the session and redirects when its refresh token expires', async () => {
    const fetch = reply(401, {})
    vi.stubGlobal('fetch', fetch)
    await expect(deleteDocument('d1')).rejects.toMatchObject({ status: 401 })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(localStorage.getItem('token')).toBeNull()
    expect(localStorage.getItem('refresh_token')).toBeNull()
    expect(window.location.href).toBe('/login')
  })

  it('does not refresh or redirect for a public login failure', async () => {
    const fetch = reply(401, { detail: 'Rejected' })
    vi.stubGlobal('fetch', fetch)
    await expect(loginUser('a@example.test', 'wrong')).rejects.toThrow('Rejected')
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0][1].headers.Authorization).toBeUndefined()
    expect(localStorage.getItem('token')).toBe(token('a1'))
    expect(window.location.href).toBe('/app')
  })
})

describe('filing', () => {
  it.each([
    ['read', () => getCategories()],
    ['create', () => createCategory('Bill')],
    ['move', () => moveToCategory('d1', 'c1')],
  ] as const)('rejects a failed HTTP %s even with a JSON body', async (_, request) => {
    vi.stubGlobal('fetch', reply(403, { detail: 'Forbidden' }))
    await expect(request()).rejects.toMatchObject({ status: 403 })
  })
})

describe('renameDocument', () => {
  it('throws the API message when the title is blank', async () => {
    vi.stubGlobal('fetch', reply(422, {
      detail: [{ type: 'value_error', loc: ['body', 'title'], msg: 'Value error, Title cannot be blank.', input: '  ' }],
    }))
    await expect(renameDocument('d1', '  ')).rejects.toThrow('Title cannot be blank.')
  })

  it('returns the updated document on success', async () => {
    vi.stubGlobal('fetch', reply(200, { id: 'd1', title: 'October bill' }))
    await expect(renameDocument('d1', 'October bill')).resolves.toMatchObject({ title: 'October bill' })
  })
})

it.each([404, 500])('deletes without reading a 204 body and rejects HTTP %i', async status => {
  const ok = new Response(null, { status: 204 })
  const json = vi.spyOn(ok, 'json')
  vi.stubGlobal('fetch', reply(status, {}).mockResolvedValueOnce(ok))
  await expect(deleteDocument('d1')).resolves.toBeUndefined()
  expect(json).not.toHaveBeenCalled()
  await expect(deleteDocument('d1')).rejects.toMatchObject({ status, message: 'Failed to delete document' })
})

it('bulk deletion rejects an HTTP failure and resolves on success', async () => {
  vi.stubGlobal('fetch', reply(500, { detail: 'Storage error' }))
  await expect(bulkDeleteDocuments(['d1', 'd2'])).rejects.toMatchObject({ status: 500 })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
  await expect(bulkDeleteDocuments(['d1', 'd2'])).resolves.toBeUndefined()
})

describe('deleteConversation', () => {
  it('throws when the server does not delete it, so the page never acts as if it had (PR 7a review)', async () => {
    vi.stubGlobal('fetch', reply(500, {}))
    await expect(deleteConversation('c1')).rejects.toThrow()
  })

  it('treats a conversation that is already gone (404) as deleted', async () => {
    vi.stubGlobal('fetch', reply(404, { detail: 'Conversation not found' }))
    await expect(deleteConversation('c1')).resolves.toBeUndefined()
  })

  it('resolves when the server deletes it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })))
    await expect(deleteConversation('c1')).resolves.toBeUndefined()
  })
})

describe('shareDocument', () => {
  it('throws when the server will not create the link, so nothing is copied and the page says so', async () => {
    vi.stubGlobal('fetch', reply(500, {}))
    await expect(shareDocument('d1')).rejects.toThrow()
  })

  it('returns the link when the server creates it', async () => {
    vi.stubGlobal('fetch', reply(200, { share_url: 'https://example.test/s/abc', expires_in_hours: 24 }))
    await expect(shareDocument('d1')).resolves.toMatchObject({ share_url: 'https://example.test/s/abc' })
  })
})

describe('detailMessage', () => {
  it('drops the "Value error, " prefix that the server adds to its own messages', () => {
    expect(detailMessage([{ msg: 'Value error, Use at least 8 characters.' }], 'x')).toBe('Use at least 8 characters.')
  })

  it('explains a rate limit, which the server sends as an object', () => {
    expect(detailMessage({ code: 'RATE_LIMITED', message: 'Too many requests.' }, 'x'))
      .toBe('Too many attempts. Wait a minute, then try again.')
  })

  it('shows the message of any other object detail that has one', () => {
    expect(detailMessage({ code: 'LOCKED', message: 'This account is locked.' }, 'x')).toBe('This account is locked.')
  })

  it('falls back when an object detail has no usable message', () => {
    expect(detailMessage({ code: 'LOCKED' }, 'Login failed')).toBe('Login failed')
    expect(detailMessage({ message: 42 }, 'Login failed')).toBe('Login failed')
    expect(detailMessage(null, 'Login failed')).toBe('Login failed')
  })
})

describe('the other sign-in calls use it too', () => {
  const limited = { detail: { code: 'RATE_LIMITED', message: 'Too many requests.' } }

  it.each([
    ['loginUser', () => loginUser('a@example.test', 'pw')],
    ['verify2FA', () => verify2FA('a@example.test', 'pw', '123456')],
    ['forgotPassword', () => forgotPassword('a@example.test')],
  ])('%s explains a rate limit and never shows an object', async (_name, call) => {
    vi.stubGlobal('fetch', reply(429, limited))
    await expect(call()).rejects.toThrow('Too many attempts. Wait a minute, then try again.')
  })

  it.each([
    ['loginUser', () => loginUser('a@example.test', 'pw'), 'Invalid email or password'],
    ['verify2FA', () => verify2FA('a@example.test', 'pw', '123456'), 'Invalid code'],
    ['forgotPassword', () => forgotPassword('a@example.test'), 'Request failed'],
  ])('%s keeps a string detail, and falls back when the body is not JSON', async (_name, call, fallback) => {
    vi.stubGlobal('fetch', reply(401, { detail: 'Invalid email or password' }))
    await expect(call()).rejects.toThrow('Invalid email or password')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502 })))
    await expect(call()).rejects.toThrow(fallback === 'Invalid email or password' ? 'Login failed' : fallback)
  })
})

describe('resetPassword', () => {
  it('shows the password rules message instead of an object', async () => {
    vi.stubGlobal('fetch', reply(422, {
      detail: [{ type: 'value_error', loc: ['body', 'new_password'], msg: 'Value error, Use at least 8 characters with an uppercase letter, a lowercase letter, a number and a special character.' }],
    }))
    await expect(resetPassword('t', 'weak')).rejects.toThrow(
      'Use at least 8 characters with an uppercase letter, a lowercase letter, a number and a special character.',
    )
  })

  it('keeps a string detail', async () => {
    vi.stubGlobal('fetch', reply(400, { detail: 'Invalid or expired reset link' }))
    await expect(resetPassword('t', 'Pass123456!')).rejects.toThrow('Invalid or expired reset link')
  })
})

it.each([
  ['a pin', () => togglePinConversation('c1', true)],
  ['a rename', () => renameConversation('c1', 'New title')],
  ['the chat list', () => listConversations()],
  ['an answer', () => askQuestion('How much?')],
])('rejects %s that the server refused', async (_, call) => {
  vi.stubGlobal('fetch', reply(500, { detail: 'Not now.' }))
  await expect(call()).rejects.toThrow('Not now.')
})
