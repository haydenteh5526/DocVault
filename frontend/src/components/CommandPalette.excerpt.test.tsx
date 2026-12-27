// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { CommandPalette } from './CommandPalette'
import { searchDocuments } from '@/lib/api'

vi.mock('@/lib/theme', () => ({ useTheme: () => ({ theme: 'dark', toggle: vi.fn() }) }))
vi.mock('@/lib/api', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/api')>(), searchDocuments: vi.fn() }))
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
Element.prototype.scrollIntoView = vi.fn()

const media = window.matchMedia
afterEach(() => { cleanup(); window.matchMedia = media; window.history.replaceState(null, '') })

function onPhone() {
  window.matchMedia = vi.fn((query: string) => ({ matches: query.startsWith('not all and'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentNode } })
}

async function excerptFor(chunk_text: string) {
  vi.mocked(searchDocuments).mockResolvedValue({ results: [{ document_id: 'd1', document_title: 'Kettle notes', chunk_text, similarity: 1 }] })
  render(<MemoryRouter><CommandPalette open onClose={vi.fn()} /></MemoryRouter>)
  await userEvent.type(screen.getByRole('combobox'), 'kettle')
  return (await screen.findByText('Kettle notes')).nextElementSibling as HTMLElement
}

// Text a file could hold. Shown as text, it is only odd to read; put into the page as HTML, it would run.
const PLANTED = [
  ['an image with a handler', '<img src=x onerror="window.planted=1"> kettle'],
  ['a script', '<script>window.planted=1</script> kettle'],
  ['a script link', '<a href="javascript:window.planted=1">kettle</a>'],
  ['a broken tag', '<img src=x onerror=window.planted=1 kettle <'],
  ['an unclosed bold mark', '<b>kettle <img src=x onerror="window.planted=1">'],
]

describe.each([['desktop', () => {}], ['the phone sheet', onPhone]])('a search excerpt on %s', (_, setUp) => {
  it.each(PLANTED)('shows %s as text and creates no element from it', async (_name, text) => {
    setUp()
    const excerpt = await excerptFor(text)
    expect(excerpt.querySelectorAll('*')).toHaveLength(0)
    expect(excerpt).toHaveTextContent(text, { normalizeWhitespace: false })
  })

  it('keeps the match bold, with the marks themselves hidden and planted HTML inside them still text', async () => {
    setUp()
    const excerpt = await excerptFor('Fernhill <b>kettle</b> and <b><img src=x></b> end')
    expect([...excerpt.querySelectorAll('*')].map(node => [node.tagName, node.textContent])).toEqual([['B', 'kettle'], ['B', '<img src=x>']])
    expect(excerpt.textContent).toBe('Fernhill kettle and <img src=x> end')
  })
})
