// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FileText, Upload } from 'lucide-react'
import { TabBar } from './TabBar'

const items = [
  { label: 'DocBot', path: '/app', icon: null },
  { label: 'Documents', path: '/app/documents', icon: FileText },
  { label: 'Upload', path: '/app/upload', icon: Upload },
]

afterEach(cleanup)

function renderBar(current = '/app/documents', led: 'clear' | 'attention' = 'clear', status = 'All caught up') {
  const go = vi.fn()
  render(<TabBar items={items} isCurrent={path => path === current} go={go} activity={{ led, status }} />)
  return { go, nav: screen.getByRole('navigation', { name: 'Main navigation' }) }
}

describe('TabBar', () => {
  it('renders the primary items in order with icon above label', () => {
    const { nav } = renderBar()
    expect(within(nav).getAllByRole('button').map(b => b.textContent)).toEqual(['DocBot', 'Documents', 'Upload'])
    for (const button of within(nav).getAllByRole('button')) expect(button).toHaveClass('ios-tab')
  })

  it('marks the current item with aria-current and the tint, and no other', () => {
    const { nav } = renderBar('/app/upload')
    const upload = within(nav).getByRole('button', { name: 'Upload' })
    expect(upload).toHaveAttribute('aria-current', 'page')
    expect(upload).toHaveClass('ios-tab-selected')
    const documents = within(nav).getByRole('button', { name: 'Documents' })
    expect(documents).not.toHaveAttribute('aria-current')
    expect(documents).not.toHaveClass('ios-tab-selected')
  })

  it("carries DocBot's status in its label, with a 24 px mascot and the light as a corner badge", () => {
    const { nav } = renderBar('/app', 'attention', '1 needs your yes')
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
