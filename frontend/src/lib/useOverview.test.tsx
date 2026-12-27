// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getOverview, type Overview } from './api'
import { useOverview } from './useOverview'

vi.mock('./api', () => ({ getOverview: vi.fn() }))
vi.mock('./auth', () => ({ useAuth: () => ({ accountId: 'a1' }) }))

const overview = (processing: number): Overview => ({
  attention: [], attention_count: 0, upcoming: [], next_after_window: null, recent: [],
  counts: { total: 1 }, statuses: {}, processing, suggestions: [],
})

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('useOverview', () => {
  it('keys the answer by account', async () => {
    vi.mocked(getOverview).mockResolvedValue(overview(0))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(() => useOverview(), { wrapper: wrapper(client) })
    await waitFor(() => expect(result.current.data).toBeDefined())
    expect(client.getQueryData(['overview', 'a1'])).toEqual(overview(0))
  })

  it('polls while documents are being read and stops when none are', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    vi.mocked(getOverview)
      .mockResolvedValueOnce(overview(2))
      .mockResolvedValueOnce(overview(1))
      .mockResolvedValue(overview(0))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { result } = renderHook(() => useOverview(), { wrapper: wrapper(client) })
    await waitFor(() => expect(result.current.data?.processing).toBe(2))
    await vi.advanceTimersByTimeAsync(4_000)
    await waitFor(() => expect(result.current.data?.processing).toBe(1))
    await vi.advanceTimersByTimeAsync(4_000)
    await waitFor(() => expect(result.current.data?.processing).toBe(0))
    const calls = vi.mocked(getOverview).mock.calls.length
    await vi.advanceTimersByTimeAsync(20_000)
    expect(vi.mocked(getOverview).mock.calls.length).toBe(calls)
  })
})
