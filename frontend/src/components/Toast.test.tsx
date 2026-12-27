// @vitest-environment jsdom
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, it, expect, vi, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ToastProvider, useToast } from './Toast'

const index = readFileSync('src/index.css', 'utf8')
const phone = readFileSync('src/components/phone/phone.css', 'utf8')

function reduced(on: boolean) {
  window.matchMedia = vi.fn((query: string) => ({ matches: query.includes('reduced-motion') ? on : false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
}

function Saver() {
  const { toast } = useToast()
  return <button onClick={() => toast('Saved.')}>Save</button>
}

afterEach(cleanup)

describe('where toasts sit (plan PR 7, Revision 6)', () => {
  it("sits 12 px above the bottom menu or DocBot's composer, whichever is higher, on phones, centred with 16 px side margins and no minimum width (Revision 7)", () => {
    const rule = /@media not all and \(min-width: 64rem\) \{([\s\S]*?)\n\}/.exec(index.slice(index.indexOf('.toast-stack')))![1]
    expect(rule).toMatch(/\.toast-stack \{[^}]*left: 16px; right: 16px;[^}]*bottom: max\(calc\(var\(--phone-tabbar-height, 0px\) \+ 12px\), var\(--toast-bottom, 0px\)\);/)
    expect(rule).toMatch(/\.toast-stack > \* \{[^}]*max-width: 24rem; margin-inline: auto;[^}]*min-width: 0;/)
  })

  it('keeps 24 px from the right on desktop and reads --toast-bottom, 24 px by default', () => {
    expect(index).toMatch(/\.toast-stack \{[^}]*right: 24px; bottom: var\(--toast-bottom, 24px\);/)
  })

  it('can read the bottom menu height from outside the phone shell', () => {
    expect(phone).toMatch(/:root:has\(\.phone\), \.phone \{\s*--phone-navbar-height:[^}]*--phone-tabbar-height: calc\(max\(56px, 3\.5rem\) \+ env\(safe-area-inset-bottom\)\);/)
  })

  it('renders the stack with that class and no fixed minimum width at phone sizes', async () => {
    reduced(false)
    render(<ToastProvider><Saver /></ToastProvider>)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    const toast = screen.getByText('Saved.', { selector: 'p' }).closest('.toast-stack > *')!
    expect(toast.parentElement).toHaveClass('toast-stack')
    expect(toast.className).not.toMatch(/(^|\s)min-w-\[280px\]/)
    expect(toast.className).toMatch(/lg:min-w-\[280px\]/)
  })
})

describe('toast motion (plan PR 7, Revision 2)', () => {
  it('springs up from the bottom, and not under reduced motion', async () => {
    reduced(false)
    render(<ToastProvider><Saver /></ToastProvider>)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Saved.', { selector: 'p' }).closest('.toast-stack > *')).toHaveClass('toast-enter')
    cleanup()
    reduced(true)
    render(<ToastProvider><Saver /></ToastProvider>)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Saved.', { selector: 'p' }).closest('.toast-stack > *')).not.toHaveClass('toast-enter')
  })

  it('animates the entrance with the spring token, inside the reduced-motion guard', () => {
    expect(index).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{[^@]*\.toast-enter \{ animation: toast-in var\(--dur-slow\) var\(--ease-spring\) backwards; \}/)
    expect(index).toMatch(/@keyframes toast-in \{ from \{ opacity: 0; transform: translateY\(16px\); \} \}/)
  })
})

describe('screen reader announcements', () => {
  const polite = () => document.querySelector('div.sr-only[role="status"][aria-live="polite"]')
  const assertive = () => document.querySelector('div.sr-only[role="alert"][aria-live="assertive"]')
  type Args = Parameters<ReturnType<typeof useToast>['toast']>
  function Caller({ args }: { args: Args }) {
    const { toast } = useToast()
    return <button onClick={() => toast(...args)}>Show</button>
  }
  function setup(...args: Args) {
    reduced(false)
    vi.useFakeTimers()
    render(<ToastProvider><Caller args={args} /></ToastProvider>)
    return () => fireEvent.click(screen.getByRole('button', { name: 'Show' }))
  }
  const visible = () => document.querySelector('.toast-stack')
  afterEach(() => vi.useRealTimers())

  it('announces a success politely, in a region that was already there and outside the visible toasts', () => {
    const show = setup('Saved.')
    const region = polite()
    expect(region).toBeEmptyDOMElement()
    expect(assertive()).toBeEmptyDOMElement()
    expect(region!.closest('.toast-stack')).toBeNull()
    show()
    expect(polite()).toBe(region)
    expect(region).toHaveTextContent(/^Saved\.$/)
    expect(assertive()).toBeEmptyDOMElement()
    expect(visible()).toHaveTextContent('Saved.')
  })

  it('announces an error assertively', () => {
    const show = setup('Could not save.', 'error')
    show()
    expect(assertive()).toHaveTextContent(/^Could not save\.$/)
    expect(polite()).toBeEmptyDOMElement()
  })

  it('announces the same message again by clearing the region first', () => {
    const show = setup('Saved.')
    show()
    act(() => { vi.advanceTimersByTime(1000) })
    expect(polite()).toHaveTextContent('Saved.')
    show()
    expect(polite()).toBeEmptyDOMElement()
    act(() => { vi.advanceTimersByTime(0) })
    expect(polite()).toHaveTextContent('Saved.')
  })

  it('clears the region 7 s after the latest message', () => {
    const show = setup('Saved.')
    show()
    act(() => { vi.advanceTimersByTime(5000) })
    show()
    act(() => { vi.advanceTimersByTime(0) })
    act(() => { vi.advanceTimersByTime(6999) })
    expect(polite()).toHaveTextContent('Saved.')
    act(() => { vi.advanceTimersByTime(1) })
    expect(polite()).toBeEmptyDOMElement()
  })

  function Pair() {
    const { toast } = useToast()
    return <>
      <button onClick={() => toast('Saved.')}>Succeed</button>
      <button onClick={() => toast('Could not save.', 'error')}>Fail</button>
    </>
  }
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))

  it('holds a polite and an assertive message together, each cleared on its own 7 s timer', () => {
    reduced(false)
    vi.useFakeTimers()
    render(<ToastProvider><Pair /></ToastProvider>)
    press('Succeed')
    act(() => { vi.advanceTimersByTime(2000) })
    press('Fail')
    expect(polite()).toHaveTextContent(/^Saved\.$/)
    expect(assertive()).toHaveTextContent(/^Could not save\.$/)
    act(() => { vi.advanceTimersByTime(4999) })
    expect(polite()).toHaveTextContent('Saved.')
    act(() => { vi.advanceTimersByTime(1) })
    expect(polite()).toBeEmptyDOMElement()
    expect(assertive()).toHaveTextContent('Could not save.')
    act(() => { vi.advanceTimersByTime(1999) })
    expect(assertive()).toHaveTextContent('Could not save.')
    act(() => { vi.advanceTimersByTime(1) })
    expect(assertive()).toBeEmptyDOMElement()
  })

  it('leaves no timer behind when it unmounts with a repeat and a clear still pending', () => {
    reduced(false)
    vi.useFakeTimers()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { unmount } = render(<ToastProvider><Pair /></ToastProvider>)
    press('Fail') // Its region is waiting to be cleared.
    press('Succeed')
    press('Succeed') // The repeat is waiting for the next tick.
    expect(polite()).toBeEmptyDOMElement()
    expect(assertive()).toHaveTextContent('Could not save.')
    unmount()
    // React no longer warns about a state update after unmount, so count the timers that could make one.
    expect(vi.getTimerCount()).toBe(0)
    expect(() => vi.advanceTimersByTime(10_000)).not.toThrow()
    expect(errors).not.toHaveBeenCalled()
    errors.mockRestore()
  })

  it('announces an info toast with an action politely, and the action still works', () => {
    const onClick = vi.fn()
    const show = setup('Deleting "Bill"', 'info', { action: { label: 'Undo', onClick } })
    show()
    expect(polite()).toHaveTextContent(/^Deleting "Bill"$/)
    expect(assertive()).toBeEmptyDOMElement()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(onClick).toHaveBeenCalledOnce()
    expect(visible()).toBeEmptyDOMElement()
  })

  it.each(['success', 'info', 'error'] as const)('shows a %s toast without announcing it when the caller already does', type => {
    const show = setup('Said elsewhere.', type, { announce: false })
    show()
    act(() => { vi.advanceTimersByTime(0) })
    expect(visible()).toHaveTextContent('Said elsewhere.')
    expect(polite()).toBeEmptyDOMElement()
    expect(assertive()).toBeEmptyDOMElement()
  })
})

describe('toast buttons (PR 7b, design review M3)', () => {
  function Deleter() {
    const { toast } = useToast()
    return <button onClick={() => toast('Deleted.', 'success', { action: { label: 'Undo', onClick: () => {} } })}>Delete</button>
  }
  it('gives Dismiss a name and both buttons a 44 px target', async () => {
    reduced(false)
    render(<ToastProvider><Deleter /></ToastProvider>)
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveClass('size-11')
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveClass('min-h-11', 'px-3')
  })
})

describe('messages that make way for each other', () => {
  let phone = false
  const shown = () => [...document.querySelectorAll('.toast-stack p')].map(p => p.textContent)
  function Many() {
    const { toast, clear } = useToast()
    const undo = { label: 'Undo', onClick: () => {} }
    return <>
      <button onClick={() => toast('Added', 'success', { about: 'star-a' })}>add</button>
      <button onClick={() => toast('Could not', 'error', { about: 'star-a' })}>fail</button>
      <button onClick={() => toast('Renamed')}>rename</button>
      <button onClick={() => toast('Moved')}>move</button>
      <button onClick={() => toast('Deleting a', 'info', { about: 'delete-a', action: undo })}>delete a</button>
      <button onClick={() => toast('Deleting b', 'info', { about: 'delete-b', action: undo })}>delete b</button>
      <button onClick={() => clear('star-a')}>clear</button>
    </>
  }
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  function open(onPhone: boolean) {
    phone = onPhone
    window.matchMedia = vi.fn((query: string) => ({ matches: query.startsWith('not all and') && phone, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
    render(<ToastProvider><Many /></ToastProvider>)
  }

  it('replaces an older message about the same action, and one that says the same', () => {
    open(false)
    for (const name of ['add', 'rename', 'fail', 'rename']) press(name)
    expect(shown()).toEqual(['Could not', 'Renamed'])
  })

  it('clears a message once it is no longer true, and only that one', () => {
    open(false)
    for (const name of ['fail', 'rename', 'clear']) press(name)
    expect(shown()).toEqual(['Renamed'])
  })

  it('shows at most two without Undo on a phone, and keeps every Undo', () => {
    open(true)
    for (const name of ['delete a', 'add', 'rename', 'delete b', 'move']) press(name)
    expect(shown()).toEqual(['Deleting a', 'Renamed', 'Deleting b', 'Moved'])
    expect(screen.getAllByRole('button', { name: 'Undo' })).toHaveLength(2)
  })

  it('does not limit them on desktop', () => {
    open(false)
    for (const name of ['add', 'rename', 'move']) press(name)
    expect(shown()).toHaveLength(3)
  })

  it('puts a later message on the far side, so the ones on screen stay put', () => {
    // The oldest is nearest the edge the stack hangs from.
    expect(index).toMatch(/\.toast-stack \{[^}]*bottom: var\(--toast-bottom, 24px\); display: flex; flex-direction: column-reverse;/)
    expect(index).toMatch(/\.toast-stack\[data-place='top'\] \{[^}]*bottom: auto;[^}]*flex-direction: column;/)
  })

  it('keeps the place of a message that goes while a later one offers Undo', () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(52)
    open(false)
    const spaces = () => [...document.querySelectorAll<HTMLElement>('.toast-stack > [aria-hidden]')].map(space => space.style.height)
    for (const name of ['add', 'delete a', 'rename', 'clear']) press(name)
    expect(shown()).toEqual(['Deleting a', 'Renamed'])
    expect(spaces()).toEqual(['52px'])
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(shown()).toEqual(['Renamed'])
    // Nothing on screen offers Undo now, so nothing needs to stay put.
    expect(spaces()).toEqual([])
    vi.restoreAllMocks()
  })

  describe('and the control just used', () => {
    const box = (top: number, bottom: number) => ({ top, bottom, left: 16, right: 374, width: 358, height: bottom - top, x: 16, y: top, toJSON: () => '' })
    const stack = () => document.querySelector<HTMLElement>('.toast-stack')!
    function place(controlTop: number) {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        if (this.classList.contains('toast-stack')) return this.dataset.place === 'top' ? box(68, 120) : box(700, 752)
        return this.textContent === 'add' ? box(controlTop, controlTop + 44) : box(0, 0)
      })
    }
    afterEach(() => vi.restoreAllMocks())
    const pressAdd = () => { fireEvent.pointerDown(screen.getByRole('button', { name: 'add' })); press('add') }

    it.each([[690, 'top'], [748, 'top'], [300, 'bottom'], [90, 'bottom']])('on a phone, a control at %i px puts them at the %s', (at, where) => {
      open(true)
      place(at)
      pressAdd()
      expect(stack().dataset.place).toBe(where)
    })

    it.each([[300, 'bottom', 700], [700, 'top', 300]])('stay where the first one appeared until none is left (%i px, %s)', (first, where, later) => {
      vi.useFakeTimers()
      try {
        open(true)
        place(first)
        fireEvent.pointerDown(screen.getByRole('button', { name: 'add' }))
        press('delete a')
        expect(stack().dataset.place).toBe(where)
        // A second message, for a control that would have asked for the other side, comes and goes.
        place(later)
        pressAdd()
        expect(stack().dataset.place).toBe(where)
        act(() => { vi.advanceTimersByTime(4500) })
        expect(shown()).toEqual(['Deleting a'])
        expect(stack().dataset.place).toBe(where)
        // Once all have gone, the next one chooses afresh.
        act(() => { vi.advanceTimersByTime(2000) })
        expect(shown()).toEqual([])
        pressAdd()
        expect(stack().dataset.place).toBe(where === 'top' ? 'bottom' : 'top')
      } finally { vi.useRealTimers() }
    })

    it('stay in their corner on desktop', () => {
      open(false)
      place(700)
      pressAdd()
      expect(stack().dataset.place).toBe('bottom')
    })
  })
})
