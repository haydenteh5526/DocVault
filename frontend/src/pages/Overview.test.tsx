// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { getOverview, getProfile, type Overview as OverviewData } from '@/lib/api'
import { attentionFixture, overviewFixture } from '@/lib/overviewFixture'
import Overview from './Overview'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    getOverview: vi.fn(),
    getProfile: vi.fn(async () => ({ display_name: 'Hayden', email: 'hayden@example.com' })),
  }
})
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ accountId: 'a1' }) }))

let reduced = false
function setViewport(width: number, reducedMotion = false) {
  reduced = reducedMotion
  window.matchMedia = vi.fn((query: string) => {
    const min = /min-width:\s*(\d+)px/.exec(query)
    const matched = query.includes('reduced-motion')
      ? reduced
      : min
        ? width >= Number(min[1])
        : false
    return {
      matches: query.startsWith('not all and') ? !matched : matched,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      onchange: null,
      dispatchEvent: vi.fn(),
    }
  }) as unknown as typeof window.matchMedia
}

function AskCapture() {
  const location = useLocation()
  const state = location.state as { question?: string } | null
  return (
    <div>
      <p data-testid="ask-path">{location.pathname + location.search}</p>
      <p data-testid="ask-question">{state?.question ?? ''}</p>
    </div>
  )
}

function renderOverview() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/app']}>
        <Routes>
          <Route path="/app" element={<Overview />} />
          <Route path="/app/ask" element={<AskCapture />} />
          <Route path="/app/upload" element={<p>Upload destination</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  setViewport(1366, false)
  vi.mocked(getProfile).mockResolvedValue({ display_name: 'Hayden', email: 'hayden@example.com' } as never)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Overview (4b-1)', () => {
  it('shows the LED pill per state: attention, processing, clear and empty', async () => {
    const cases: [OverviewData, string, string, string][] = [
      [
        overviewFixture({ attention: [attentionFixture('bill_unconfirmed', 'b1', 'Broadband bill')] }),
        '1 needs your yes',
        'needs-approval',
        '[data-part="led-bar"]',
      ],
      [
        overviewFixture({ counts: { total: 1 }, processing: 2 }),
        'Reading 2 documents',
        'working',
        '.vault-led-pulse',
      ],
      [
        overviewFixture({ counts: { total: 2 } }),
        'All caught up',
        'idle',
        '[data-part="led-tick"]',
      ],
      [
        overviewFixture({ counts: { total: 0 } }),
        'Vault empty',
        'idle',
        'circle[fill="var(--vault-led-idle)"]',
      ],
    ]
    for (const [data, pill, face, ledSelector] of cases) {
      vi.mocked(getOverview).mockResolvedValueOnce(data)
      const { container } = renderOverview()
      expect(await screen.findByText(pill)).toBeVisible()
      const headerMark = container.querySelector('header svg[data-variant="head"]')
      expect(headerMark).toHaveAttribute('width', '28')
      expect(headerMark).toHaveAttribute('data-state', face)
      expect(container.querySelector(`header ${ledSelector}`)).toBeInTheDocument()
      cleanup()
    }
  })

  it('shows the visible greeting h1 at 390 px, with no Upload button in the header', async () => {
    setViewport(390)
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 1 } }))
    renderOverview()
    const heading = await screen.findByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), Hayden$/ })
    expect(heading).toBeVisible()
    expect(heading).not.toHaveClass('sr-only')
    expect(heading).not.toHaveClass('max-lg:sr-only')
    expect(screen.queryByRole('link', { name: 'Upload' })).toBeNull()
  })

  it('shows the desktop Upload vault-key button and deterministic brief with ledger spans', async () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      attention: [
        attentionFixture('bill_unconfirmed', 'b1', 'October broadband bill'),
        attentionFixture('bill_unconfirmed', 'b2', 'Electricity bill'),
      ],
      upcoming: [{
        kind: 'bill_due',
        document_id: 'b1',
        title: 'October broadband bill',
        date: '2099-01-15',
        amount_due: '45.00',
        confirmed: false,
        source: null,
      }],
    }))
    const { container } = renderOverview()
    expect(await screen.findByText('2 need your yes')).toBeVisible()
    const upload = screen.getByRole('link', { name: 'Upload' })
    expect(upload).toHaveAttribute('href', '/app/upload')
    expect(upload).toHaveClass('vault-key')
    expect(screen.getByText('2 need your yes: October broadband bill to confirm, and 1 more.')).toBeVisible()
    expect(screen.getByText(/Next: October broadband bill on /)).toBeVisible()
    expect(container.querySelector('.vault-ledger')).toHaveClass('whitespace-nowrap')
  })

  it('hands a typed question to /app/ask via router state and never in the URL', async () => {
    const user = userEvent.setup()
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 1 } }))
    renderOverview()
    await screen.findByText('All caught up')

    const input = screen.getByLabelText('Ask DocBot')
    expect(input).toHaveAttribute('placeholder', 'Ask DocBot…')
    const send = screen.getByRole('button', { name: 'Send to DocBot' })
    expect(send).toBeDisabled()

    await user.type(input, 'When is the gas bill due?')
    expect(send).toBeEnabled()
    await user.click(send)

    expect(await screen.findByTestId('ask-path')).toHaveTextContent('/app/ask')
    expect(screen.getByTestId('ask-question')).toHaveTextContent('When is the gas bill due?')
  })

  it('hands each prompt chip to /app/ask with its exact text', async () => {
    const chips = [
      'When is my next bill due?',
      'Which warranties end this year?',
      'What does my insurance cover?',
    ]
    for (const chip of chips) {
      const user = userEvent.setup()
      vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 1 } }))
      renderOverview()
      await screen.findByText('All caught up')
      await user.click(screen.getByRole('button', { name: chip }))
      expect(await screen.findByTestId('ask-path')).toHaveTextContent('/app/ask')
      expect(screen.getByTestId('ask-question')).toHaveTextContent(chip)
      cleanup()
    }
  })

  it('shows Checking… and aria-busy skeletons while loading, with no spinner', () => {
    vi.mocked(getOverview).mockReturnValue(new Promise(() => {}))
    const { container } = renderOverview()
    expect(screen.getByText('Checking…')).toBeVisible()
    expect(screen.getByLabelText('Ask DocBot')).toBeVisible()
    const busy = screen.getByRole('status', { name: 'Loading overview' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(busy.querySelectorAll('.skeleton')).toHaveLength(3)
    expect(container.querySelector('.animate-spin')).toBeNull()
  })

  it('shows Status unavailable, the error line and a Try again button that refetches', async () => {
    const user = userEvent.setup()
    vi.mocked(getOverview)
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(overviewFixture({ counts: { total: 1 } }))
    renderOverview()
    expect(await screen.findByText('Status unavailable')).toBeVisible()
    expect(screen.getByText('Could not load your overview.')).toBeVisible()
    expect(screen.getByLabelText('Ask DocBot')).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('All caught up')).toBeVisible()
    expect(getOverview).toHaveBeenCalledTimes(2)
  })

  it('shows the interim empty vault copy, link and no brief, command bar or desktop Upload', async () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 0 } }))
    renderOverview()
    expect(await screen.findByText('Vault empty')).toBeVisible()
    expect(screen.getByText('Nothing in the vault yet.')).toBeVisible()
    const cta = screen.getByRole('link', { name: 'Upload your first document' })
    expect(cta).toHaveAttribute('href', '/app/upload')
    expect(cta).toHaveClass('vault-key')
    expect(screen.queryByRole('link', { name: 'Upload' })).toBeNull()
    expect(screen.queryByLabelText('Ask DocBot')).toBeNull()
    expect(screen.queryByText(/Nothing needs/)).toBeNull()
  })

  it('stops motion under prefers-reduced-motion', async () => {
    setViewport(1366, true)
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 1 }, processing: 1 }))
    const { container } = renderOverview()
    expect(await screen.findByText('Reading 1 document')).toBeVisible()
    expect(container.querySelector('.vault-led-pulse')).toBeNull()
    expect(container.querySelector('.docbot-bob')).toBeNull()
    expect(container.querySelector('.docbot-blink')).toBeNull()
  })
})
