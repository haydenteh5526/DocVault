// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { CommandPalette } from './CommandPalette'

vi.mock('@/lib/theme', () => ({ useTheme: () => ({ theme: 'dark', toggle: vi.fn() }) }))
// cmdk measures its list with ResizeObserver and scrolls items into view.
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
Element.prototype.scrollIntoView = vi.fn()

afterEach(cleanup)

it('draws no outline round the search field: its row is the focus cue, as in the DocBot composer', () => {
  render(<MemoryRouter><CommandPalette open onClose={vi.fn()} /></MemoryRouter>)
  const field = screen.getByPlaceholderText('Search documents or type a command…')
  expect(field).toHaveFocus()
  expect(field).toHaveAttribute('data-focus-ring', 'container')
  // The row brightens its rule while the field has focus (review L1).
  expect(field.parentElement).toHaveClass('focus-within:border-b-muted-foreground')
  expect(screen.getByText('DocBot')).toBeInTheDocument()
})

it('opens in a large sheet on a phone, with the same field and results (plan PR 7, Task 4)', async () => {
  const desktop = window.matchMedia
  window.matchMedia = vi.fn((query: string) => ({ matches: query.startsWith('not all and'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentNode } })
  render(<MemoryRouter><CommandPalette open onClose={vi.fn()} /></MemoryRouter>)
  const sheet = screen.getByRole('dialog', { name: 'Command palette' })
  expect(sheet).toHaveClass('phone-sheet', 'phone-sheet-large')
  expect(within(sheet).getByPlaceholderText('Search documents or type a command…')).toBeInTheDocument()
  expect(within(sheet).getByText('DocBot')).toBeInTheDocument()
  // Keyboard hints mean nothing to a finger.
  expect(within(sheet).queryByText('navigate')).toBeNull()
  window.matchMedia = desktop
  window.history.replaceState(null, '')
})

it('keeps the centred palette on desktop, as a labelled dialog', () => {
  render(<MemoryRouter><CommandPalette open onClose={vi.fn()} /></MemoryRouter>)
  const dialog = screen.getByRole('dialog', { name: 'Command palette' })
  expect(dialog).not.toHaveClass('phone-sheet')
  expect(screen.getByText('navigate')).toBeInTheDocument()
})
