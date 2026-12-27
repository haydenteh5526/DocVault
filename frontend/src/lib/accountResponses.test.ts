// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { deleteAccount, disable2FA, setup2FA, confirm2FA } from './api'

afterEach(() => { vi.unstubAllGlobals() })

it.each([deleteAccount, disable2FA, setup2FA])(
  'rejects a failed account call without exposing the response body (#%#)',
  async call => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"detail":"private"}', { status: 500 })))
    await expect(call()).rejects.toThrow(/^(?!.*private).+/)
  },
)

it('passes on why the server refused to turn two-factor sign-in on', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"detail":"Start two-factor setup first."}', { status: 409 })))
  await expect(confirm2FA('123456')).rejects.toThrow('Start two-factor setup first.')
})
