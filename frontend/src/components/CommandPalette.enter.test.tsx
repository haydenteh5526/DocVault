// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { CommandPalette } from './CommandPalette'
import { searchDocuments } from '@/lib/api'

const { toggle } = vi.hoisted(() => ({ toggle: vi.fn() }))
vi.mock('@/lib/theme', () => ({ useTheme: () => ({ theme: 'dark', toggle }) }))
vi.mock('@/lib/api', async importOriginal => ({ ...await importOriginal<typeof import('@/lib/api')>(), searchDocuments: vi.fn() }))
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
Element.prototype.scrollIntoView = vi.fn()

const result = (id: string, title: string) => ({ document_id: id, document_title: title, chunk_text: 'text', similarity: 1 })
/** Each search waits here until the test answers it. */
let searches: Record<string, { answer: (...results: ReturnType<typeof result>[]) => Promise<void>; fail: () => Promise<void> }>

beforeEach(() => {
  toggle.mockClear()
  searches = {}
  vi.mocked(searchDocuments).mockReset().mockImplementation(q => new Promise((resolve, reject) => {
    searches[q] = { answer: async (...results) => act(async () => resolve({ results })), fail: async () => act(async () => reject(new Error('down'))) }
  }))
})
afterEach(cleanup)

const started = (q: string) => waitFor(() => expect(searches[q]).toBeDefined())
const selected = () => screen.queryAllByRole('option', { selected: true }).map(node => node.textContent)

function open() {
  function Where() { return <p data-testid="where">{useLocation().pathname}</p> }
  render(
    <MemoryRouter initialEntries={['/app']}>
      <CommandPalette open onClose={vi.fn()} />
      <Routes><Route path="*" element={<Where />} /></Routes>
    </MemoryRouter>,
  )
  return userEvent.setup()
}

it('selects the first document when results arrive, so Enter opens it', async () => {
  const user = open()
  await user.type(screen.getByRole('combobox'), 'light')
  await started('light')
  await searches.light.answer(result('d1', 'Lighting bill'), result('d2', 'Light fitting'))
  expect(selected()).toEqual([expect.stringContaining('Lighting bill')])
  await user.keyboard('{Enter}')
  expect(screen.getByTestId('where')).toHaveTextContent('/app/documents/d1')
  expect(toggle).not.toHaveBeenCalled()
})

it('tells apart two documents with the same title', async () => {
  const user = open()
  await user.type(screen.getByRole('combobox'), 'bill')
  await started('bill')
  await searches.bill.answer(result('d1', 'Same bill'), result('d2', 'Same bill'))
  expect(selected()).toHaveLength(1)
  await user.keyboard('{ArrowDown}{Enter}')
  expect(screen.getByTestId('where')).toHaveTextContent('/app/documents/d2')
})

it.each([
  ['the arrow keys', async (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{ArrowDown}')],
  ['the mouse', async () => { fireEvent.pointerMove(screen.getByRole('option', { name: 'Upload a document' })) }],
])('keeps a selection the owner moved with %s while the search ran', async (_, move) => {
  const user = open()
  await user.type(screen.getByRole('combobox'), 'document')
  await move(user)
  const kept = selected()
  expect(kept).toEqual(['Upload a document'])
  await started('document')
  await searches.document.answer(result('d1', 'My document'))
  expect(screen.getByText('My document')).toBeInTheDocument()
  expect(selected()).toEqual(kept)
})

it('does nothing on Enter until the search has finished', async () => {
  const user = open()
  await user.type(screen.getByRole('combobox'), 'document')
  await user.keyboard('{Enter}') // before the search is even sent
  await started('document')
  await user.keyboard('{Enter}') // while it runs
  expect(screen.getByTestId('where')).toHaveTextContent(/^\/app$/)
  expect(toggle).not.toHaveBeenCalled()
  await searches.document.answer(result('d1', 'My document'))
  expect(screen.getByTestId('where')).toHaveTextContent(/^\/app$/)
  await user.keyboard('{Enter}')
  expect(screen.getByTestId('where')).toHaveTextContent('/app/documents/d1')
})

it('ignores an older search that finishes after a newer one', async () => {
  const user = open()
  const field = screen.getByRole('combobox')
  await user.type(field, 'gas')
  await started('gas')
  await user.clear(field)
  await user.type(field, 'water')
  await started('water')
  await searches.water.answer(result('w', 'Water bill'))
  await searches.gas.answer(result('g', 'Gas bill'))
  expect(screen.getByText('Water bill')).toBeInTheDocument()
  expect(screen.queryByText('Gas bill')).toBeNull()
})

it('still counts as searching when only the older search has finished', async () => {
  const user = open()
  const field = screen.getByRole('combobox')
  await user.type(field, 'gas')
  await started('gas')
  await user.clear(field)
  await user.type(field, 'water')
  await searches.gas.answer(result('g', 'Gas bill'))
  await user.keyboard('{Enter}')
  expect(screen.getByTestId('where')).toHaveTextContent(/^\/app$/)
  expect(screen.queryByText('Gas bill')).toBeNull()
})

it('offers the theme switch only when what is typed matches it', async () => {
  const user = open()
  expect(screen.getByRole('option', { name: 'Switch to light mode' })).toBeInTheDocument()
  await user.type(screen.getByRole('combobox'), 'kettle')
  expect(screen.queryByRole('option', { name: 'Switch to light mode' })).toBeNull()
  await user.clear(screen.getByRole('combobox'))
  await user.type(screen.getByRole('combobox'), 'Light')
  await started('Light')
  await searches.Light.answer()
  await user.keyboard('{Enter}')
  expect(toggle).toHaveBeenCalledTimes(1)
})

it('hides the last results as soon as the text changes, so an older answer cannot be clicked', async () => {
  const user = open()
  const field = screen.getByRole('combobox')
  await user.type(field, 'gas')
  await started('gas')
  await searches.gas.answer(result('g', 'Gas bill'))
  await user.type(field, 'x')
  expect(screen.queryByText('Gas bill')).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent('Searching…')
})

it('has no results below two characters, and none left over for the next search', async () => {
  const user = open()
  const field = screen.getByRole('combobox')
  await user.type(field, 'gas')
  await started('gas')
  await searches.gas.answer(result('g', 'Gas bill'))
  await user.type(field, '{Backspace}{Backspace}')
  expect(screen.queryByText('Gas bill')).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent('Type at least two characters')
  // The same text again is a new search, not the old answer.
  await user.type(field, 'as')
  expect(screen.queryByText('Gas bill')).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent('Searching…')
})

it.each([['s', true], ['z', false]])('asks for two characters in the status line after "%s", with or without matching commands', async (text, matching) => {
  const user = open()
  const status = screen.getByRole('status')
  await user.type(screen.getByRole('combobox'), text)
  expect(screen.queryAllByRole('option').length > 0).toBe(matching)
  expect(status).toHaveTextContent('Type at least two characters to search your documents')
  expect(screen.getAllByText(/at least two characters/)).toHaveLength(1)
  await user.clear(screen.getByRole('combobox'))
  expect(status).toBeEmptyDOMElement()
})

// "search" also matches the "Search documents" page, which used to hide what the search was doing.
it.each(['search', 'light', 'kettle'])('says what the search is doing in its own line, whatever else "%s" matches', async text => {
  const user = open()
  const field = screen.getByRole('combobox')
  const status = screen.getByRole('status')
  await user.type(field, text)
  expect(status).toHaveTextContent('Searching…')
  await started(text)
  await searches[text].fail()
  expect(status).toHaveTextContent('Search failed')
  await user.type(field, 'x')
  expect(status).toHaveTextContent('Searching…')
  await user.type(field, '{Backspace}')
  expect(status).toHaveTextContent('Searching…')
  await waitFor(() => expect(searchDocuments).toHaveBeenCalledTimes(2))
  await searches[text].answer()
  expect(status).toHaveTextContent('No documents found')
  await user.type(field, 'y')
  await started(text + 'y')
  await searches[text + 'y'].answer(result('d', 'A document'))
  expect(status).toBeEmptyDOMElement()
  expect(selected()).toEqual([expect.stringContaining('A document')])
})

describe.each([['desktop', false], ['the phone sheet', true]])('closed and opened again on %s', (_, phone) => {
  const media = window.matchMedia
  afterEach(() => { window.matchMedia = media; window.history.replaceState(null, '') })

  it('starts afresh, with Overview selected', async () => {
    if (phone) {
      window.matchMedia = vi.fn((query: string) => ({ matches: query.startsWith('not all and') || query.includes('reduced-motion'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
      Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentNode } })
    }
    const user = userEvent.setup()
    const at = (isOpen: boolean) => <MemoryRouter><CommandPalette open={isOpen} onClose={vi.fn()} /></MemoryRouter>
    const { rerender } = render(at(true))
    await user.type(screen.getByRole('combobox'), 'gas')
    await started('gas')
    await searches.gas.answer(result('g', 'Gas bill'))
    expect(selected()).toEqual([expect.stringContaining('Gas bill')])
    rerender(at(false))
    rerender(at(true))
    expect(screen.getByRole('combobox')).toHaveValue('')
    expect(screen.queryByText('Gas bill')).toBeNull()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
    await waitFor(() => expect(selected()).toEqual(['Overview']))
    // A page or the theme switch, chosen last time, is not still selected either.
    await user.keyboard('{End}')
    expect(selected()).toEqual(['Switch to light mode'])
    rerender(at(false))
    rerender(at(true))
    await waitFor(() => expect(selected()).toEqual(['Overview']))
  })
})

it('marks the selected row with an outline as well as a background', () => {
  open()
  for (const row of screen.getAllByRole('option')) expect(row).toHaveClass('aria-selected:bg-accent', 'aria-selected:inset-ring-2', 'aria-selected:inset-ring-foreground')
})
