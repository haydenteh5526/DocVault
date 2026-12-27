// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { act, render, screen, cleanup, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import Search from './Search'
import { searchDocuments } from '@/lib/api'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, searchDocuments: vi.fn() }
})

const media = window.matchMedia
afterEach(() => { cleanup(); window.matchMedia = media })

function width(phone: boolean) {
  window.matchMedia = vi.fn((query: string) => ({ matches: query.startsWith('not all and (min-width: 1024px)') ? phone : false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
}

describe('search placeholder (PR 7b design review round 2)', () => {
  it('is short enough on a phone to show whole at 16 px, and keeps the full wording on desktop', () => {
    width(true)
    render(<MemoryRouter><Search /></MemoryRouter>)
    expect(screen.getByPlaceholderText('Search or ask a question')).toBeInTheDocument()
    cleanup()
    width(false)
    render(<MemoryRouter><Search /></MemoryRouter>)
    expect(screen.getByPlaceholderText('Search by keyword, meaning, or ask a question...')).toBeInTheDocument()
  })
})

describe('search focus on arrival (PR 7b design review round 3)', () => {
  it('focuses the field on desktop, but not on a phone, where it would open the keyboard', () => {
    width(true)
    render(<MemoryRouter><Search /></MemoryRouter>)
    expect(screen.getByRole('textbox')).not.toHaveFocus()
    cleanup()
    width(false)
    render(<MemoryRouter><Search /></MemoryRouter>)
    expect(screen.getByRole('textbox')).toHaveFocus()
  })
})

describe('search results', () => {
  type Results = Awaited<ReturnType<typeof searchDocuments>>
  const found = (title: string): Results => ({ results: [{ document_id: title, document_title: title, chunk_text: 'text', similarity: 1 }] })

  it('says so when nothing matches', async () => {
    vi.mocked(searchDocuments).mockResolvedValue({ results: [] })
    render(<MemoryRouter><Search /></MemoryRouter>)
    await userEvent.type(screen.getByRole('textbox'), 'xyzzy')
    expect(await screen.findByRole('heading', { name: 'No results found' })).toBeInTheDocument()
  })

  it('ignores an older search that finishes after a newer one', async () => {
    const answers: Record<string, (results: Results) => void> = {}
    vi.mocked(searchDocuments).mockImplementation(q => new Promise(resolve => { answers[q] = resolve }))
    render(<MemoryRouter><Search /></MemoryRouter>)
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
    const { container } = render(<MemoryRouter><Search /></MemoryRouter>)
    await userEvent.type(screen.getByRole('textbox'), 'gas')
    await waitFor(() => expect(container.querySelector('.animate-spin')).toBeInTheDocument())
    await userEvent.clear(screen.getByRole('textbox'))
    expect(container.querySelector('.animate-spin')).toBeNull()
  })
})
