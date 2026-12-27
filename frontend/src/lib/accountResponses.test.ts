// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { deleteAccount, disable2FA, setup2FA, confirm2FA } from './api'

afterEach(() => { vi.unstubAllGlobals() })

it.each([deleteAccount, disable2FA, setup2FA, () => confirm2FA('123456')])(
  'rejects a failed account call without exposing the response body (#%#)',
  async call => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"detail":"private"}', { status: 500 })))
    await expect(call()).rejects.toThrow(/^(?!.*private).+/)
  },
)
