// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { ActionSheet } from './ActionSheet'

beforeEach(() => {
  window.matchMedia = vi.fn((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentNode } })
})
afterEach(() => { cleanup(); window.history.replaceState(null, '') })

function Harness({ open: onOpen, star, remove }: { open: () => void; star: () => void; remove: () => void }) {
  const [open, setOpen] = useState(false)
  return <>
    <button onClick={() => setOpen(true)}>Actions</button>
    <ActionSheet open={open} onClose={() => setOpen(false)} title="October gas bill" actions={[
      { label: 'Open', onSelect: onOpen },
      { label: 'Star', onSelect: star },
      { label: 'Delete', onSelect: remove, destructive: true },
    ]}/>
  </>
}

describe('ActionSheet (plan PR 7, Task 4)', () => {
  it('lists the actions in order in the desktop menu style, with Delete destructive and Cancel apart', async () => {
    const user = userEvent.setup()
    render(<Harness open={vi.fn()} star={vi.fn()} remove={vi.fn()}/>)
    await user.click(screen.getByRole('button', { name: 'Actions' }))
    const sheet = screen.getByRole('dialog', { name: 'October gas bill' })
    expect(within(sheet).getByText('October gas bill')).toBeInTheDocument()
    expect(within(sheet).getAllByRole('button').map(b => b.textContent)).toEqual(['Open', 'Star', 'Delete', 'Cancel'])
    expect(within(sheet).getByRole('button', { name: 'Delete' })).toHaveClass('text-destructive')
    expect(within(sheet).getByRole('button', { name: 'Cancel' }).closest('section')).not.toBe(within(sheet).getByRole('button', { name: 'Open' }).closest('section'))
    expect(sheet).toHaveClass('phone-sheet-fit')
  })

  it('truncates a name title but lets a warning wrap in the foreground (design review M2)', () => {
    const { rerender } = render(<ActionSheet open onClose={() => {}} title="October gas bill" actions={[]}/>)
    expect(screen.getByText('October gas bill')).toHaveClass('truncate', 'text-muted-foreground')
    rerender(<ActionSheet open onClose={() => {}} title="Delete this conversation? This can't be undone." warning actions={[]}/>)
    const warning = screen.getByText("Delete this conversation? This can't be undone.")
    expect(warning).not.toHaveClass('truncate')
    expect(warning).toHaveClass('text-foreground', 'font-medium')
  })

  it('closes on Cancel without acting', async () => {
    const user = userEvent.setup()
    const actions = { open: vi.fn(), star: vi.fn(), remove: vi.fn() }
    render(<Harness {...actions}/>)
    await user.click(screen.getByRole('button', { name: 'Actions' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await new Promise(r => setTimeout(r, 450))
    for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled()
  })

  it('closes first, then acts once the sheet has given back its history entry', async () => {
    const user = userEvent.setup()
    let sheetEntryAtAction: unknown = 'not called'
    const star = vi.fn(() => { sheetEntryAtAction = window.history.state?.sheet })
    render(<Harness open={vi.fn()} star={star} remove={vi.fn()}/>)
    await user.click(screen.getByRole('button', { name: 'Actions' }))
    await waitFor(() => expect(window.history.state?.sheet).toBeTruthy())
    await user.click(screen.getByRole('button', { name: 'Star' }))
    await waitFor(() => expect(star).toHaveBeenCalledTimes(1))
    expect(sheetEntryAtAction).toBeFalsy()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
