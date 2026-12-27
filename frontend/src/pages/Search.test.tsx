// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { act, render, screen, cleanup, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider, useAuth } from '@/lib/auth'
import Search from './Search'
import { searchDocuments } from '@/lib/api'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, searchDocuments: vi.fn() }
})

const media = window.matchMedia
afterEach(() => { cleanup(); localStorage.clear(); window.matchMedia = media })

function width(phone: boolean) {
  window.matchMedia = vi.fn((query: string) => ({ matches: query.startsWith('not all and (min-width: 64rem)') ? phone : false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
}

describe('search placeholder (PR 7b design review round 2)', () => {
  it('is short enough on a phone to show whole at 16 px, and keeps the full wording on desktop', () => {
    width(true)
    render(<MemoryRouter><AuthProvider><Search /></AuthProvider></MemoryRouter>)
    expect(screen.getByPlaceholderText('Search or ask a question')).toBeInTheDocument()
    cleanup()
    width(false)
    render(<MemoryRouter><AuthProvider><Search /></AuthProvider></MemoryRouter>)
    expect(screen.getByPlaceholderText('Search by keyword, meaning, or ask a question...')).toBeInTheDocument()
  })
})

describe('search focus on arrival (PR 7b design review round 3)', () => {
  it('focuses the field on desktop, but not on a phone, where it would open the keyboard', () => {
    width(true)
    render(<MemoryRouter><AuthProvider><Search /></AuthProvider></MemoryRouter>)
    expect(screen.getByRole('textbox')).not.toHaveFocus()
    cleanup()
    width(false)
    render(<MemoryRouter><AuthProvider><Search /></AuthProvider></MemoryRouter>)
    expect(screen.getByRole('textbox')).toHaveFocus()
  })
})

describe('search results', () => {
  type Results = Awaited<ReturnType<typeof searchDocuments>>
  const found = (title: string): Results => ({ results: [{ document_id: title, document_title: title, chunk_text: 'text', similarity: 1 }] })

  it('changes history with the account and discards a late response', async () => {
    const token = (sub: string) => 'h.' + btoa(JSON.stringify({ sub })) + '.s'
    localStorage.setItem('token', token('a'))
    localStorage.setItem('docvault-recent-searches', '["shared"]')
    localStorage.setItem('docvault-recent-searches:a', '["gas"]')
    localStorage.setItem('docvault-recent-searches:b', '["water"]')
    let finish!: (results: Results) => void
    const answer = new Promise<Results>(resolve => { finish = resolve })
    vi.mocked(searchDocuments).mockReset().mockReturnValue(answer)
    render(<MemoryRouter><AuthProvider><Search /></AuthProvider></MemoryRouter>)
    expect(screen.getByText('gas')).toBeVisible()
    expect(screen.queryByText('shared')).toBeNull()
    await userEvent.type(screen.getByRole('textbox'), 'phone')
    await waitFor(() => expect(searchDocuments).toHaveBeenCalled())
    localStorage.setItem('token', token('b'))
    await act(async () => finish(found('Phone bill')))
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'token', newValue: token('b') })) })
    expect(screen.getByText('water')).toBeVisible()
    expect(screen.queryByText('gas')).toBeNull()
    expect(screen.queryByText('Phone bill')).toBeNull()
    expect(localStorage.getItem('docvault-recent-searches:a')).toBe('["gas"]')
    expect(localStorage.getItem('docvault-recent-searches:b')).toBe('["water"]')
  })

  it('discards a late search after the same account signs out and back in elsewhere', async () => {
    const token = 'h.' + btoa(JSON.stringify({ sub: 'a' })) + '.s'
    localStorage.setItem('token', token)
    let otherTab!: ReturnType<typeof useAuth>
    function OtherTab() { otherTab = useAuth(); return null }
    render(<AuthProvider><OtherTab /></AuthProvider>)
    let finish!: (results: Results) => void
    vi.mocked(searchDocuments).mockReset().mockImplementation(() => new Promise(resolve => { finish = resolve }))
    render(<MemoryRouter><AuthProvider><Search /></AuthProvider></MemoryRouter>)
    await userEvent.type(screen.getByRole('textbox'), 'phone')
    await waitFor(() => expect(searchDocuments).toHaveBeenCalled())
    act(() => otherTab.logout())
    act(() => otherTab.login(token))
    // The result arrives before this tab hears about the new session.
    await act(async () => finish(found('Phone bill')))
    expect(localStorage.getItem('docvault-recent-searches:a')).toBeNull()
    expect(screen.queryByText('Phone bill')).toBeNull()
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'session' })) })
    expect(screen.getByRole('textbox')).toHaveValue('')
  })

  it('says so when nothing matches', async () => {
    vi.mocked(searchDocuments).mockResolvedValue({ results: [] })
    render(<MemoryRouter><AuthProvider><Search /></AuthProvider></MemoryRouter>)
    await userEvent.type(screen.getByRole('textbox'), 'xyzzy')
    expect(await screen.findByRole('heading', { name: 'No results found' })).toBeInTheDocument()
  })

  it('says that a search failed, and Try again runs it once more', async () => {
    vi.mocked(searchDocuments).mockReset().mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce(found('Gas bill'))
    render(<MemoryRouter><AuthProvider><Search /></AuthProvider></MemoryRouter>)
    await userEvent.type(screen.getByRole('textbox'), 'gas')
    expect(await screen.findByRole('heading', { name: 'Search failed' })).toBeInTheDocument()
    expect(screen.queryByText('No results found')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Gas bill')).toBeInTheDocument()
    expect(screen.queryByText('Search failed')).toBeNull()
    expect(searchDocuments).toHaveBeenCalledTimes(2)
  })

  it('treats an error answer from the server as a failure', async () => {
    const { searchDocuments: real } = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"detail":"Too many requests."}', { status: 429 })))
    await expect(real('gas')).rejects.toThrow()
    vi.unstubAllGlobals()
  })

  it('ignores an older search that finishes after a newer one', async () => {
    const answers: Record<string, (results: Results) => void> = {}
    vi.mocked(searchDocuments).mockImplementation(q => new Promise(resolve => { answers[q] = resolve }))
    render(<MemoryRouter><AuthProvider><Search /></AuthProvider></MemoryRouter>)
    const field = screen.getByRole('textbox')
    await userEvent.type(field, 'gas')
    await waitFor(() => expect(answers.gas).toBeDefined())
    await userEvent.clear(field)
    await userEvent.type(field, 'water')
    await waitFor(() => expect(answers.water).toBeDefined())
    await act(async () => answers.water(found('Water bill')))
    await act(async () => answers.gas(found('Gas bill')))
    expect(screen.getByText('Water bill')).toBeInTheDocument()
    expect(screen.queryByText('Gas bill')).toBeNull()
  })

  it('stops the spinner when the field is cleared during a search', async () => {
    vi.mocked(searchDocuments).mockImplementation(() => new Promise(() => {}))
    const { container } = render(<MemoryRouter><AuthProvider><Search /></AuthProvider></MemoryRouter>)
    await userEvent.type(screen.getByRole('textbox'), 'gas')
    await waitFor(() => expect(container.querySelector('.animate-spin')).toBeInTheDocument())
    await userEvent.clear(screen.getByRole('textbox'))
    expect(container.querySelector('.animate-spin')).toBeNull()
  })
})
