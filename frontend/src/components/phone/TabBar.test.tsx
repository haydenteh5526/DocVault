// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FileText, House, Upload } from 'lucide-react'
import { TabBar } from './TabBar'

const items = [
  { label: 'Overview', path: '/app', icon: House },
  { label: 'Documents', path: '/app/documents', icon: FileText },
  { label: 'Upload', path: '/app/upload', icon: Upload },
  { label: 'DocBot', path: '/app/ask', icon: null },
]

let reduced = false
beforeEach(() => {
  reduced = false
  window.matchMedia = vi.fn((query: string) => ({
    matches: query.includes('reduced-motion') ? reduced : false,
    media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia
})
afterEach(cleanup)

function renderBar(current = '/app/documents', led: 'clear' | 'attention' = 'clear', status = 'All caught up') {
  const go = vi.fn()
  render(<TabBar items={items} isCurrent={path => path === current} go={go} activity={{ led, status }} />)
  return { go, nav: screen.getByRole('navigation', { name: 'Main navigation' }) }
}

describe('TabBar', () => {
  it('renders the primary items in order, each a pressable tab', () => {
    const { nav } = renderBar()
    expect(within(nav).getAllByRole('button').map(b => b.getAttribute('aria-label'))).toEqual(['Overview', 'Documents', 'Upload', 'DocBot, All caught up'])
    for (const button of within(nav).getAllByRole('button')) expect(button).toHaveClass('phone-tab', 'press')
  })

  it("marks the current item in the desktop menu's colours: a muted layer under a foreground layer that the selected tab fades in", () => {
    const { nav } = renderBar('/app/upload')
    const upload = within(nav).getByRole('button', { name: 'Upload' })
    expect(upload).toHaveAttribute('aria-current', 'page')
    for (const tab of within(nav).getAllByRole('button').slice(0, 3)) {
      expect(tab.querySelector('.phone-tab-off')).toHaveClass('text-muted-foreground')
      expect(tab.querySelector('.phone-tab-on')).toHaveAttribute('aria-hidden', 'true')
    }
    expect(within(nav).getByRole('button', { name: 'Documents' })).not.toHaveAttribute('aria-current')
  })

  it('slides one marker under the selected item, and hides it where no tab is current', () => {
    const { nav } = renderBar('/app/ask')
    const marker = nav.querySelector('.phone-tab-marker') as HTMLElement
    expect(marker.style.getPropertyValue('--tabs')).toBe('4')
    expect(marker.style.transform).toBe('translateX(300%)')
    expect(marker).toHaveAttribute('data-motion', 'slide')
    cleanup()
    const { nav: none } = renderBar('/app/profile')
    expect(none.querySelector('.phone-tab-marker')).toHaveStyle({ opacity: '0' })
  })

  it('moves the marker without sliding under reduced motion', () => {
    reduced = true
    const { nav } = renderBar()
    expect(nav.querySelector('.phone-tab-marker')).toHaveAttribute('data-motion', 'none')
  })

  it("carries DocBot's status in its label on /app/ask, with a 24 px mascot and the light as a corner badge", () => {
    const { nav } = renderBar('/app/ask', 'attention', '1 needs your yes')
    const overview = within(nav).getByRole('button', { name: 'Overview' })
    expect(overview.querySelector('svg[data-variant="head"]')).toBeNull()
    const docBot = within(nav).getByRole('button', { name: 'DocBot, 1 needs your yes' })
    const mark = docBot.querySelector('svg[data-variant="head"]')
    expect(mark).toHaveAttribute('width', '24')
    expect(mark).toHaveAttribute('data-state', 'needs-approval')
    expect(docBot.querySelector('svg.absolute [data-part="led-bar"]')).toBeInTheDocument()
  })

  it('moves to the chosen page', async () => {
    const { go, nav } = renderBar()
    await userEvent.click(within(nav).getByRole('button', { name: 'Upload' }))
    expect(go).toHaveBeenCalledWith('/app/upload')
  })
})
