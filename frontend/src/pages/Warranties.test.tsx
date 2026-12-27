// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { getWarranties } from '@/lib/api'
import Warranties from './Warranties'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, getWarranties: vi.fn() }
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

function renderWarranties() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <Warranties />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('Warranties', () => {
  it('has one h1, shown on desktop and read out but not shown on a phone (plan PR 7, Task 5)', async () => {
    vi.mocked(getWarranties).mockResolvedValue([])
    renderWarranties()
    const heading = await screen.findByRole('heading', { level: 1, name: 'Warranties' })
    expect(heading).toHaveClass('max-lg:sr-only')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('shows content-shaped skeletons with the soft pulse while loading, never Tailwind pulse', () => {
    vi.mocked(getWarranties).mockImplementation(() => new Promise(() => {}))
    renderWarranties()
    expect(document.querySelectorAll('.skeleton').length).toBeGreaterThan(0)
    expect(document.querySelector('.animate-pulse')).toBeNull()
  })

  it('shows an expiry date as a calendar date in Irish format', async () => {
    // A browser set to US English: a page that leaves the locale to the browser would read "June 12, 2028".
    const toLocaleDateString = Date.prototype.toLocaleDateString
    vi.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (this: Date, locale, options) {
      return toLocaleDateString.call(this, locale ?? 'en-US', options)
    })
    vi.mocked(getWarranties).mockResolvedValue([
      {
        id: 'w1',
        document_id: 'd1',
        document_title: 'Washer-dryer warranty card',
        purchase_date: '2026-06-12',
        expiry_date: '2028-06-12',
        notes: null,
      },
    ])
    renderWarranties()

    expect(await screen.findByText('Expires 12 June 2028')).toBeInTheDocument()
  })
})

describe('Warranties on a phone (PR 7b design review round 2)', () => {
  const card = { id: 'w1', document_id: 'd1', document_title: 'Washer-dryer warranty card', purchase_date: '2026-06-12', expiry_date: '2028-06-12', notes: null }

  it('keeps the chevrons in one column at the right edge once the status wraps under the title', async () => {
    vi.mocked(getWarranties).mockResolvedValue([card])
    renderWarranties()
    await screen.findByText('Washer-dryer warranty card')
    const chevron = document.querySelector('.lucide-chevron-right')!
    expect(chevron).toHaveClass('max-sm:ml-auto', 'shrink-0')
    expect(chevron.parentElement).toHaveClass('max-sm:flex-1')
    // At 320 px the status pill keeps its text on one line (PR 7b proof, round 3).
    expect(screen.getByText(/Active/).closest('div')).toHaveClass('whitespace-nowrap')
    expect(chevron.parentElement).toHaveClass('min-[360px]:max-sm:ml-15', 'max-sm:min-w-0', 'max-sm:gap-3')
    // The card is a grid item: without min-w-0 it grows to its content and spills past a 320 px screen.
    expect(chevron.closest('.border-b')).toHaveClass('min-w-0')
  })

  it('shapes the loading rows like the wrapped rows, so they do not reflow when they load', () => {
    vi.mocked(getWarranties).mockImplementation(() => new Promise(() => {}))
    renderWarranties()
    const row = document.querySelector('[role="status"] > div')!
    expect(row).toHaveClass('flex-wrap')
    expect(row.children[1]).toHaveClass('max-sm:basis-[calc(100%-3.75rem)]')
    expect(row.children[2]).toHaveClass('min-[360px]:max-sm:ml-15')
  })
})

describe('Warranties loading keeps its header height (PR 7b design review round 3)', () => {
  it('holds the calendar button row open on phones while loading, so the list does not drop when it loads', () => {
    vi.mocked(getWarranties).mockImplementation(() => new Promise(() => {}))
    renderWarranties()
    expect(screen.getByRole('heading', { level: 1, name: 'Warranties' }).parentElement).toHaveClass('max-lg:min-h-11')
  })
})

describe('Warranties at 320 px (PR 7b design review round 4)', () => {
  it('puts the note on its own line under the date on phones, so it is never cut off', async () => {
    vi.mocked(getWarranties).mockResolvedValue([{ id: 'w1', document_id: 'd1', document_title: 'Boiler warranty card', purchase_date: '2023-03-14', expiry_date: '2028-03-14', notes: 'Five-year cover' }])
    renderWarranties()
    const note = await screen.findByText('Five-year cover')
    expect(note).toHaveClass('max-sm:basis-full', 'sm:truncate')
    expect(note).not.toHaveClass('truncate')
    expect(note.parentElement).toHaveClass('max-sm:flex-wrap')
    expect(note.previousElementSibling).toHaveClass('max-sm:hidden')
  })

  it('shapes the loading rows as filled cards with the calendar row height', () => {
    vi.mocked(getWarranties).mockImplementation(() => new Promise(() => {}))
    renderWarranties()
    const row = document.querySelector('[role="status"] > div')!
    expect(row).toHaveClass('bg-card')
    expect(row.children[2]).toHaveClass('h-8', 'max-lg:my-1.5')
  })
})

it.each([
  ['2026-07-09T23:30:00+01:00', '2026-07-10', 'Expires in 1 day'],
  ['2026-07-10T00:30:00+01:00', '2026-07-10', 'Expires today'],
  ['2026-07-11T00:30:00+01:00', '2026-07-10', 'Expired'],
  ['2026-01-10T00:30:00Z', '2026-01-10', 'Expires today'],
])('counts the warranty by Irish calendar date at %s', async (now, expiry, label) => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse(now))
  vi.mocked(getWarranties).mockResolvedValue([{
    id: 'w', document_id: 'd', document_title: 'Kettle', purchase_date: null, expiry_date: expiry, notes: null,
  }])
  renderWarranties()
  expect(await screen.findByText(label)).toBeVisible()
})

it.each([[0, 'Expires today'], [1, 'Expires in 1 day'], [2, 'Expires in 2 days']] as const)('labels a warranty with %i days left', async (days, label) => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-10T12:00:00Z'))
  vi.mocked(getWarranties).mockResolvedValue([{
    id: 'w', document_id: 'd', document_title: 'Kettle', purchase_date: null, expiry_date: '2026-11-' + (10 + days), notes: null,
  }])
  renderWarranties()
  expect(await screen.findByText(label)).toBeVisible()
})
