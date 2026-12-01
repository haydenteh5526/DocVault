// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { Sheet } from './Sheet'

let reduced = false
beforeEach(() => {
  reduced = false
  window.matchMedia = vi.fn((query: string) => ({
    matches: query.includes('reduced-motion') ? reduced : false,
    media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia
  // jsdom lays nothing out, so give every element a parent for useFocusTrap's visibility check.
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentNode } })
})
afterEach(() => { cleanup(); window.history.replaceState(null, '') })

function Harness({ onClose = () => {} }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false)
  return <>
    <button onClick={() => setOpen(true)}>Open account</button>
    <Sheet open={open} onClose={() => { onClose(); setOpen(false) }} label="Account">
      <button>Profile</button><button>Log out</button>
    </Sheet>
  </>
}

async function openSheet() {
  const user = userEvent.setup()
  render(<Harness/>)
  const opener = screen.getByRole('button', { name: 'Open account' })
  await user.click(opener)
  return { user, opener, dialog: screen.getByRole('dialog', { name: 'Account' }) }
}

describe('Sheet', () => {
  it('is a labelled modal dialog that traps focus', async () => {
    const { user, dialog } = await openSheet()
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(screen.getByRole('button', { name: 'Profile' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Log out' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Profile' })).toHaveFocus()
  })

  it('closes on Escape and returns focus to the opener', async () => {
    const { user, opener } = await openSheet()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(opener).toHaveFocus()
  })

  it('closes on a tap on the dim', async () => {
    const { user } = await openSheet()
    await user.click(document.querySelector('.ios-sheet-dim')!)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('closes on a grabber drag past a quarter of its height, and not on a short one', async () => {
    const { dialog } = await openSheet()
    const grabber = dialog.querySelector('.ios-grabber-zone')!
    fireEvent.pointerDown(grabber, { clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(grabber, { clientY: 140, pointerId: 1 })
    fireEvent.pointerUp(grabber, { clientY: 140, pointerId: 1 })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.pointerDown(grabber, { clientY: 100, pointerId: 1 })
    fireEvent.pointerMove(grabber, { clientY: 100 + window.innerHeight, pointerId: 1 })
    fireEvent.pointerUp(grabber, { clientY: 100 + window.innerHeight, pointerId: 1 })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it("closes on the browser's back (Android's back button), which pops the entry the sheet pushed", async () => {
    await openSheet()
    expect(window.history.state).toMatchObject({ sheet: true })
    act(() => { window.history.replaceState(null, ''); window.dispatchEvent(new PopStateEvent('popstate')) })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('moves without a transition under reduced motion', async () => {
    reduced = true
    const { dialog } = await openSheet()
    expect(dialog).toHaveAttribute('data-motion', 'none')
  })

  it('slides in otherwise', async () => {
    const { dialog } = await openSheet()
    expect(dialog).toHaveAttribute('data-motion', 'slide')
  })
})
