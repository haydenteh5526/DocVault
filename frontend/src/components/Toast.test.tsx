// @vitest-environment jsdom
/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { describe, it, expect, vi, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup } from '@testing-library/react'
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
    const rule = /@media not all and \(min-width: 1024px\) \{([\s\S]*?)\n\}/.exec(index.slice(index.indexOf('.toast-stack')))![1]
    expect(rule).toMatch(/\.toast-stack \{[^}]*left: 16px; right: 16px;[^}]*bottom: max\(calc\(var\(--phone-tabbar-height, 0px\) \+ 12px\), var\(--toast-bottom, 0px\)\);/)
    expect(rule).toMatch(/\.toast-stack > \* \{[^}]*max-width: 24rem; margin-inline: auto;[^}]*min-width: 0;/)
  })

  it('keeps 24 px from the right on desktop and reads --toast-bottom, 24 px by default', () => {
    expect(index).toMatch(/\.toast-stack \{[^}]*right: 24px; bottom: var\(--toast-bottom, 24px\);/)
  })

  it('can read the bottom menu height from outside the phone shell', () => {
    expect(phone).toMatch(/:root:has\(\.phone\), \.phone \{\s*--phone-navbar-height:[^}]*--phone-tabbar-height: calc\(56px \+ env\(safe-area-inset-bottom\)\);/)
  })

  it('renders the stack with that class and no fixed minimum width at phone sizes', async () => {
    reduced(false)
    render(<ToastProvider><Saver /></ToastProvider>)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    const toast = screen.getByText('Saved.').closest('.toast-stack > *')!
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
    expect(screen.getByText('Saved.').closest('.toast-stack > *')).toHaveClass('toast-enter')
    cleanup()
    reduced(true)
    render(<ToastProvider><Saver /></ToastProvider>)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Saved.').closest('.toast-stack > *')).not.toHaveClass('toast-enter')
  })

  it('animates the entrance with the spring token, inside the reduced-motion guard', () => {
    expect(index).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{[^@]*\.toast-enter \{ animation: toast-in var\(--dur-slow\) var\(--ease-spring\) backwards; \}/)
    expect(index).toMatch(/@keyframes toast-in \{ from \{ opacity: 0; transform: translateY\(16px\); \} \}/)
  })
})

describe('toast buttons (PR 7b, design review M3)', () => {
  function Deleter() {
    const { toast } = useToast()
    return <button onClick={() => toast('Deleted.', 'success', { label: 'Undo', onClick: () => {} })}>Delete</button>
  }
  it('gives Dismiss a name and both buttons a 44 px target', async () => {
    reduced(false)
    render(<ToastProvider><Deleter /></ToastProvider>)
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveClass('size-11')
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveClass('min-h-11', 'px-3')
  })
})
