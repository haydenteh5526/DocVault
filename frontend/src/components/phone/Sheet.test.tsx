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
    await user.click(document.querySelector('.phone-sheet-dim')!)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  // Drags at given times (ms), so the release speed is known.
  function drag(grabber: Element, points: [y: number, t: number][], release: boolean | 'late' = true) {
    const clock = vi.spyOn(performance, 'now')
    const [[y0, t0], ...rest] = points
    clock.mockReturnValue(t0)
    fireEvent.pointerDown(grabber, { clientY: y0, pointerId: 1 })
    for (const [y, t] of rest) { clock.mockReturnValue(t); fireEvent.pointerMove(grabber, { clientY: y, pointerId: 1 }) }
    const [yLast, tLast] = points[points.length - 1]
    clock.mockReturnValue(tLast + (release === 'late' ? 300 : 0))
    if (release) fireEvent.pointerUp(grabber, { clientY: yLast, pointerId: 1 })
    clock.mockRestore()
  }

  it('closes on a slow grabber drag past a quarter of its height, and not on a short one', async () => {
    const { dialog } = await openSheet()
    const grabber = dialog.querySelector('.phone-grabber-zone')!
    drag(grabber, [[100, 0], [120, 200], [140, 400]])
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    drag(grabber, [[100, 1000], [100 + window.innerHeight / 2, 2000], [100 + window.innerHeight / 2, 2400]])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('closes on a short downward flick faster than 0.5 px/ms', async () => {
    const { dialog } = await openSheet()
    drag(dialog.querySelector('.phone-grabber-zone')!, [[100, 0], [110, 10], [140, 30]])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('ignores a fast twitch shorter than 24 px, and a flick that rests before lifting', async () => {
    const { dialog } = await openSheet()
    const grabber = dialog.querySelector('.phone-grabber-zone')!
    drag(grabber, [[100, 0], [105, 5]])
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    drag(grabber, [[100, 100], [110, 110], [140, 130]], 'late')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('opens again cleanly when reopened during its exit', async () => {
    const user = userEvent.setup()
    render(<Harness/>)
    await user.click(screen.getByRole('button', { name: 'Open account' }))
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toHaveAttribute('data-leaving')
    await user.click(screen.getByRole('button', { name: 'Open account' }))
    expect(screen.getByRole('dialog')).not.toHaveAttribute('data-leaving')
    await new Promise(r => setTimeout(r, 260))
    expect(screen.getByRole('dialog', { name: 'Account' })).toBeInTheDocument()
  })

  it('follows the finger 1:1 downwards and resists past the top', async () => {
    const { dialog } = await openSheet()
    const grabber = dialog.querySelector('.phone-grabber-zone')!
    drag(grabber, [[300, 0], [360, 500]], false)
    expect(dialog.style.transform).toBe('translateY(60px)')
    drag(grabber, [[300, 600], [200, 1100]], false)
    const up = Number(/translateY\((-?[\d.]+)px\)/.exec(dialog.style.transform)![1])
    expect(up).toBeLessThan(0)
    expect(up).toBeGreaterThan(-30)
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

  it("fits its content with detent 'fit', capped at the medium height (Revision 5)", () => {
    render(<Sheet open onClose={() => {}} label="More" detent="fit"><button>Activity</button></Sheet>)
    const dialog = screen.getByRole('dialog', { name: 'More' })
    expect(dialog).toHaveClass('phone-sheet-fit')
    expect(dialog).not.toHaveClass('phone-sheet-medium')
  })

  it('rises on the spring otherwise, on the popover surface', async () => {
    const { dialog } = await openSheet()
    expect(dialog).toHaveAttribute('data-motion', 'spring')
    expect(dialog).toHaveClass('bg-popover', 'text-popover-foreground', 'border-t')
  })
})
