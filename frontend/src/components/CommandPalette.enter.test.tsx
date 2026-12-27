// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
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

it('says it is searching, then says there is nothing, and never opens old results after a failure', async () => {
  const user = open()
  const field = screen.getByRole('combobox')
  await user.type(field, 'kettle')
  expect(screen.getByText('Searching…')).toBeInTheDocument()
  expect(screen.queryByText('No results found')).toBeNull()
  expect(screen.queryByText('Navigate')).toBeNull()
  await started('kettle')
  await searches.kettle.answer(result('k', 'Kettle notes'))
  await user.type(field, 's')
  await started('kettles')
  await searches.kettles.fail()
  expect(screen.queryByText('Kettle notes')).toBeNull()
  expect(screen.getByText('Could not search your documents. Try again.')).toBeInTheDocument()
  await user.type(field, 'x')
  await started('kettlesx')
  await searches.kettlesx.answer()
  expect(screen.getByText('No results found')).toBeInTheDocument()
})
