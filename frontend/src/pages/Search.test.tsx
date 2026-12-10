// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Search from './Search'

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
