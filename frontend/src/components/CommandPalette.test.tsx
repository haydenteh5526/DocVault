// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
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
