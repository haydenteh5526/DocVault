// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { act, render, screen, cleanup, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { getDocuments, getOverview, type Overview } from '@/lib/api'
import { attentionFixture, overviewFixture, statusFixture } from '@/lib/overviewFixture'
import { ToastProvider } from './Toast'
import { AppNav } from './AppNav'
import { NotificationCenter } from './NotificationCenter'
import Dashboard from '@/pages/Dashboard'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    getOverview: vi.fn(),
    getDocuments: vi.fn(async () => ({ documents: [], total: 0 })),
    getExpiringWarranties: vi.fn(async () => []),
    getCategories: vi.fn(async () => []),
    getProfile: vi.fn(async () => ({ display_name: 'Test', email: 'test@example.com' })),
    getHousemates: vi.fn(async () => []),
    searchDocuments: vi.fn(async () => ({ results: [] })),
  }
})
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ accountId: 'a1', logout: vi.fn() }) }))

const broadband = attentionFixture('bill_unconfirmed', 'bb', 'October broadband bill', { amount_due: '45.00' })
const gas = attentionFixture('reminder_pending', 'gas', 'November gas bill', { proposal_id: 'p1', date: '2026-11-28' })
const recent: Overview['recent'] = [
  { id: 'bb', title: 'October broadband bill', kind: 'Bill', processing_status: 'complete', created_at: new Date(Date.now() - 5 * 60_000).toISOString(), outcome: 'due_date_flagged', outcome_label: 'Due date flagged' },
  { id: 'scan', title: 'Blurry scan', kind: null, processing_status: 'processing', created_at: new Date(Date.now() - 60 * 60_000).toISOString(), outcome: 'processing', outcome_label: 'Reading' },
  { id: 'bad', title: 'Broken file', kind: 'Other', processing_status: 'failed', created_at: new Date(Date.now() - 2 * 60 * 60_000).toISOString(), outcome: 'failed', outcome_label: 'Could not read' },
  { id: 'blank', title: 'Blank page', kind: null, processing_status: 'complete', created_at: new Date(Date.now() - 3 * 60 * 60_000).toISOString(), outcome: 'no_text', outcome_label: 'No text found' },
]

let reducedMotion = false
function mediaAt(width: number) {
  window.matchMedia = vi.fn((query: string) => {
    const min = /min-width:\s*(\d+)(px|rem)/.exec(query)
    const wide = min ? width >= Number(min[1]) * (min[2] === 'rem' ? 16 : 1) : false
    return {
      matches: query.startsWith('not all and') ? !wide : query.includes('reduced-motion') ? reducedMotion : wide, media: query,
      addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
      onchange: null, dispatchEvent: vi.fn(),
    }
  }) as unknown as typeof window.matchMedia
}

function Where() {
  const { pathname, hash } = useLocation()
  return <p data-testid="where">{pathname + hash}</p>
}

function renderBell() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/app/documents']}>
        <NotificationCenter />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => mediaAt(1366))

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('one count everywhere (acceptance check 1)', () => {
  it('shows the same count in the nav status, the Documents header and the bell badge', async () => {
    localStorage.setItem('docvault-analytics', 'hidden')
    vi.mocked(getDocuments).mockResolvedValue({ documents: [], total: 0 })
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      attention: [gas, broadband],
      statuses: { bb: statusFixture('Needs confirming', 'attention'), gas: statusFixture('Reminder awaiting approval', 'attention') },
    }))
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/app/documents']}>
            <AppNav openSettings={() => {}} openSearch={() => {}} />
            <Routes><Route path="/app/documents" element={<Dashboard />} /></Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    )
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(await within(nav).findByRole('button', { name: 'DocBot, 2 need your yes' })).toBeVisible()
    expect(await screen.findByRole('link', { name: '2 need your yes' })).toHaveAttribute('href', '/app')
    const bell = screen.getByRole('button', { name: 'Notifications, 2 need your yes' })
    expect(bell).toHaveTextContent('2')
  })
})

describe('the bell', () => {
  it('hides the badge with nothing to do, and says so when opened', async () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture())
    renderBell()
    const bell = await screen.findByRole('button', { name: 'Notifications' })
    expect(bell).toHaveTextContent('')
    await userEvent.click(bell)
    expect(screen.getByText('All caught up')).toBeVisible()
    expect(screen.getByText('DocBot tells you here when a bill, renewal or warranty needs you.')).toBeVisible()
    expect(screen.queryByText('Mark all read')).not.toBeInTheDocument()
  })

  it('caps the badge at 9+', async () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      attention: Array.from({ length: 12 }, (_, i) => attentionFixture('bill_unconfirmed', 'd' + i, 'Bill ' + i)),
    }))
    renderBell()
    expect(await screen.findByRole('button', { name: 'Notifications, 12 need your yes' })).toHaveTextContent('9+')
  })

  it('lists what needs you and recent documents, and opens the exact place on a click', async () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ attention: [gas, broadband], recent }))
    renderBell()
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications, 2 need your yes' }))

    const needs = screen.getByRole('region', { name: 'Needs you' })
    const items = within(needs).getAllByRole('button')
    expect(items.map(item => item.textContent)).toEqual([
      'November gas billReminder awaiting approval',
      'October broadband billNeeds confirming',
    ])
    expect(within(needs).queryByRole('button', { name: /Dismiss/ })).not.toBeInTheDocument()

    const latest = within(screen.getByRole('region', { name: 'Recent' })).getAllByRole('listitem').map(item => item.textContent)
    expect(latest).toEqual([
      'October broadband billBill · 5m agoReady',
      'Blurry scan1h agoReading the text',
      'Broken fileOther · 2h agoCould not read this file',
      'Blank page3h agoNo text found',
    ])

    await userEvent.click(items[1])
    expect(screen.getByTestId('where')).toHaveTextContent('/app/documents/bb#bill-review-heading')
    expect(screen.queryByRole('region', { name: 'Needs you' })).not.toBeInTheDocument()
  })

  it('clears the old local feed and does not poll (acceptance check 4)', async () => {
    localStorage.setItem('docvault-notifications', JSON.stringify([{ id: 'x', title: 'Document ready' }]))
    sessionStorage.setItem('docvault-warranty-checked', '1')
    const interval = vi.spyOn(window, 'setInterval')
    vi.mocked(getOverview).mockResolvedValue(overviewFixture())
    renderBell()
    // A plain wait, not findBy: testing-library's own polling would register an interval.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument()
    expect(localStorage.getItem('docvault-notifications')).toBeNull()
    expect(sessionStorage.getItem('docvault-warranty-checked')).toBeNull()
    expect(interval).not.toHaveBeenCalled()
    expect(getDocuments).not.toHaveBeenCalled()
  })
})

describe('the bell on a phone (plan PR 7, Task 4)', () => {
  beforeEach(() => {
    mediaAt(390)
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentNode } })
  })
  afterEach(() => window.history.replaceState(null, ''))

  it('opens a large sheet labelled Notifications, with the panel sections as grouped lists', async () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ attention: [gas, broadband], recent }))
    renderBell()
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications, 2 need your yes' }))
    const sheet = screen.getByRole('dialog', { name: 'Notifications' })
    expect(sheet).toHaveClass('phone-sheet', 'phone-sheet-large')
    const headers = [...sheet.querySelectorAll('section.phone-section h2')].map(h => h.textContent)
    expect(headers).toEqual(['Needs you', 'Recent'])
    await userEvent.click(within(sheet).getByRole('button', { name: /November gas bill/ }))
    await waitFor(() => expect(screen.getByTestId('where').textContent).toMatch(/gas/))
  })

  it('says all caught up in the sheet when nothing needs you', async () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture())
    renderBell()
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications' }))
    expect(within(screen.getByRole('dialog', { name: 'Notifications' })).getByText('All caught up')).toBeInTheDocument()
  })
})

describe('the bell badge pop (plan PR 7, Revision 2 motion)', () => {
  afterEach(() => { reducedMotion = false })

  async function countRises() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ attention: [gas] }))
    render(<QueryClientProvider client={client}><MemoryRouter><NotificationCenter /></MemoryRouter></QueryClientProvider>)
    const first = await screen.findByRole('button', { name: /^Notifications, 1 / })
    const before = first.querySelector('[data-badge]')
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ attention: [gas, broadband] }))
    await act(() => client.invalidateQueries({ queryKey: ['overview'] }))
    const after = (await screen.findByRole('button', { name: /^Notifications, 2 / })).querySelector('[data-badge]')
    return { before, after, client }
  }

  it('does not pop on the first load, and pops when the count rises', async () => {
    const { before, after } = await countRises()
    expect(before).not.toHaveClass('bell-badge-pop')
    expect(after).toHaveClass('bell-badge-pop')
  })

  it('does not pop when the count falls', async () => {
    const { client } = await countRises()
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ attention: [gas] }))
    await act(() => client.invalidateQueries({ queryKey: ['overview'] }))
    const badge = (await screen.findByRole('button', { name: /^Notifications, 1 / })).querySelector('[data-badge]')
    expect(badge).not.toHaveClass('bell-badge-pop')
  })

  it('never pops under reduced motion', async () => {
    reducedMotion = true
    const { after } = await countRises()
    expect(after).not.toHaveClass('bell-badge-pop')
  })
})

it.each([['Asia/Singapore', 1366], ['Europe/Dublin', 390]] as const)('shows an upload a minute ago in %s', async (zone, width) => {
  vi.stubEnv('TZ', zone)
  try {
    mediaAt(width)
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-07-01T12:01:00Z'))
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ recent: [{ ...recent[0], created_at: '2026-07-01T12:00:00' }] }))
    renderBell()
    await userEvent.click(screen.getByRole('button', { name: /^Notifications/ }))
    expect(await screen.findByText(/1m ago/)).toBeVisible()
  } finally {
    vi.unstubAllEnvs()
  }
})

it('closes the desktop panel on Escape and returns focus to the bell', async () => {
  vi.mocked(getOverview).mockResolvedValue(overviewFixture({ attention: [gas] }))
  renderBell()
  const user = userEvent.setup()
  const bell = await screen.findByRole('button', { name: /Notifications,/ })
  await user.click(bell)
  await user.tab()
  expect(bell).not.toHaveFocus()
  await user.keyboard('{Escape}')
  expect(bell).toHaveAttribute('aria-expanded', 'false')
  expect(bell).toHaveFocus()
})
