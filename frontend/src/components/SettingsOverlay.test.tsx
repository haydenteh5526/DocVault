// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { SettingsOverlay } from './SettingsOverlay'

vi.mock('@/pages/Settings', () => ({ default: () => <p>Settings content</p> }))

afterEach(() => { cleanup(); window.history.replaceState(null, '') })

describe('Settings (plan PR 7, Task 4)', () => {
  it('opens in a large sheet on a phone instead of the centred dialog', async () => {
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentNode } })
    window.matchMedia = vi.fn((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
    render(<SettingsOverlay open phone onClose={() => {}} />)
    const sheet = screen.getByRole('dialog', { name: 'Settings' })
    expect(sheet).toHaveClass('phone-sheet', 'phone-sheet-large')
    expect(await screen.findByText('Settings content')).toBeInTheDocument()
  })

  it('keeps the 85vh centred dialog with its close button on desktop', async () => {
    const onClose = vi.fn()
    render(<SettingsOverlay open phone={false} onClose={onClose} />)
    const dialog = screen.getByRole('dialog', { name: 'Settings' })
    expect(dialog).toHaveClass('h-[85vh]')
    screen.getByRole('button', { name: 'Close settings' }).click()
    expect(onClose).toHaveBeenCalled()
  })

  it('renders nothing on desktop while closed', () => {
    render(<SettingsOverlay open={false} phone={false} onClose={() => {}} />)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
