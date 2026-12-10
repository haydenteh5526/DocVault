// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, fireEvent, act, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { Sheet } from './Sheet'
import { afterSheetCloses, closeSheet, openSheet as pushSheet, sheetHistorySettled } from './sheetStack'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { useTransitionNavigate } from '@/lib/useTransitionNavigate'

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

  it('gives a large sheet a 44 px Close button, and a smaller one none (design review M1)', async () => {
    const onClose = vi.fn()
    const { rerender } = render(<Sheet open onClose={onClose} label="Notifications" detent="large"><p>Body</p></Sheet>)
    const close = screen.getByRole('button', { name: 'Close' })
    expect(close).toHaveClass('phone-sheet-close')
    fireEvent.click(close)
    expect(onClose).toHaveBeenCalledTimes(1)
    rerender(<Sheet open onClose={onClose} label="Notifications" detent="fit"><p>Body</p></Sheet>)
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    rerender(<Sheet open onClose={onClose} label="Preview" detent="large" closeButton={false}><p>Body</p></Sheet>)
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
  })

  it("puts the Close button after the content, so a large sheet still focuses its own first control (design review M1)", async () => {
    render(<Sheet open onClose={() => {}} label="Command palette" detent="large"><input aria-label="Search"/></Sheet>)
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Search' })).toHaveFocus())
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
    await waitFor(() => expect(window.history.state?.sheet).toBeTruthy())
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

// Two sheets at once, and a navigation made while a sheet gives back its history entry (plan PR 7, 7b notes on Revisions 3 and 4).
describe('the shared sheet stack', () => {
  function Two() {
    const [lower, setLower] = useState(false)
    const [upper, setUpper] = useState(false)
    return <>
      <button onClick={() => setLower(true)}>Open lower</button>
      <Sheet open={lower} onClose={() => setLower(false)} label="Lower">
        <button onClick={() => setUpper(true)}>Open upper</button>
      </Sheet>
      <Sheet open={upper} onClose={() => setUpper(false)} label="Upper"><button>Inside upper</button></Sheet>
    </>
  }
  async function openBoth() {
    const user = userEvent.setup()
    render(<Two/>)
    await user.click(screen.getByRole('button', { name: 'Open lower' }))
    await user.click(screen.getByRole('button', { name: 'Open upper' }))
    await waitFor(() => expect(window.history.length).toBeGreaterThan(2))
    return user
  }

  it('closes only the top sheet on Escape', async () => {
    const user = await openBoth()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Upper' })).toBeNull())
    expect(screen.getByRole('dialog', { name: 'Lower' })).toBeInTheDocument()
    await new Promise(r => setTimeout(r, 50))
    expect(screen.getByRole('dialog', { name: 'Lower' })).toBeInTheDocument()
  })

  it("closes only the top sheet on the browser's back, and the entry it gives back closes nothing else", async () => {
    await openBoth()
    act(() => { window.history.replaceState(null, ''); window.dispatchEvent(new PopStateEvent('popstate')) })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Upper' })).toBeNull())
    expect(screen.getByRole('dialog', { name: 'Lower' })).toBeInTheDocument()
  })

  it('lets a waiting action run once the closing sheet has given back its entry', async () => {
    const user = userEvent.setup()
    render(<Harness/>)
    await user.click(screen.getByRole('button', { name: 'Open account' }))
    await waitFor(() => expect(window.history.state?.sheet).toBeTruthy())
    const after = vi.fn()
    void afterSheetCloses().then(after)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(after).toHaveBeenCalled())
    expect(window.history.state?.sheet).toBeFalsy()
  })

  it('waits for a closing sheet to give back its entry before a page transition navigates (review L6)', async () => {
    // The browser has been asked to go back but has not traversed yet: a navigation now would be undone by that traversal.
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    // As in the browser, the update runs a frame after the call.
    const start = vi.fn((update: () => void) => { setTimeout(update, 16) })
    ;(document as unknown as { startViewTransition: typeof start }).startViewTransition = start
    function Page() {
      const [open, setOpen] = useState(false)
      const goTo = useTransitionNavigate()
      const { pathname } = useLocation()
      return <>
        <p>At {pathname}</p>
        <button onClick={() => setOpen(true)}>Open</button>
        <Sheet open={open} onClose={() => setOpen(false)} label="Menu">
          <button onClick={() => { setOpen(false); goTo('/next') }}>Go</button>
        </Sheet>
      </>
    }
    const user = userEvent.setup()
    render(<MemoryRouter initialEntries={['/start']}><Routes><Route path="*" element={<Page/>}/></Routes></MemoryRouter>)
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await waitFor(() => expect(window.history.state?.sheet).toBeTruthy())
    await user.click(screen.getByRole('button', { name: 'Go' }))
    await new Promise(r => setTimeout(r, 30))
    expect(back).toHaveBeenCalledTimes(1)
    expect(screen.getByText('At /start')).toBeInTheDocument()
    act(() => { window.history.replaceState(null, ''); window.dispatchEvent(new PopStateEvent('popstate')) })
    await waitFor(() => expect(screen.getByText('At /next')).toBeInTheDocument())
    back.mockRestore()
    delete (document as unknown as { startViewTransition?: unknown }).startViewTransition
  })

  it('waits for a closing sheet to give back its entry before navigating without a page transition (review M1)', async () => {
    // Reduced motion, or a browser without View Transitions: the plain navigate must wait too.
    reduced = true
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    function Page() {
      const [open, setOpen] = useState(false)
      const goTo = useTransitionNavigate()
      const { pathname } = useLocation()
      return <>
        <p>At {pathname}</p>
        <button onClick={() => setOpen(true)}>Open</button>
        <Sheet open={open} onClose={() => setOpen(false)} label="Menu">
          <button onClick={() => { setOpen(false); goTo('/next') }}>Go</button>
        </Sheet>
      </>
    }
    const user = userEvent.setup()
    render(<MemoryRouter initialEntries={['/start']}><Routes><Route path="*" element={<Page/>}/></Routes></MemoryRouter>)
    await user.click(screen.getByRole('button', { name: 'Open' }))
    await waitFor(() => expect(window.history.state?.sheet).toBeTruthy())
    await user.click(screen.getByRole('button', { name: 'Go' }))
    await new Promise(r => setTimeout(r, 30))
    expect(back).toHaveBeenCalledTimes(1)
    expect(screen.getByText('At /start')).toBeInTheDocument()
    act(() => { window.history.replaceState(null, ''); window.dispatchEvent(new PopStateEvent('popstate')) })
    await waitFor(() => expect(screen.getByText('At /next')).toBeInTheDocument())
    back.mockRestore()
  })

  it('settles every waiter only once all of its own backs have landed (review L1)', async () => {
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {})
    const lower = pushSheet(() => {})
    await waitFor(() => expect(window.history.state?.sheet).toBe(lower.id))
    const upper = pushSheet(() => {})
    await waitFor(() => expect(window.history.state?.sheet).toBe(upper.id))
    closeSheet(upper)
    const first = vi.fn()
    void sheetHistorySettled().then(first)
    // The first traversal has landed in the address bar but its popstate has not arrived yet.
    window.history.replaceState({ sheet: lower.id }, '')
    closeSheet(lower)
    const second = vi.fn()
    void sheetHistorySettled().then(second)
    expect(back).toHaveBeenCalledTimes(2)
    act(() => { window.dispatchEvent(new PopStateEvent('popstate')) })
    await new Promise(r => setTimeout(r, 0))
    expect(first).not.toHaveBeenCalled()
    expect(second).not.toHaveBeenCalled()
    act(() => { window.dispatchEvent(new PopStateEvent('popstate')) })
    await waitFor(() => expect(first).toHaveBeenCalled())
    expect(second).toHaveBeenCalled()
    back.mockRestore()
  })
})
