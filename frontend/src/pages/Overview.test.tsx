// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiError, checkBillsNow, getOverview, getProfile, RETRY_FAILED_MESSAGE, retryDocumentProcessing, type Document, type Overview as OverviewData } from '@/lib/api'
import { attentionFixture, overviewFixture, statusFixture } from '@/lib/overviewFixture'
import { ToastProvider } from '@/components/Toast'
import { endSession } from '@/lib/session'
import Overview from './Overview'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    getOverview: vi.fn(),
    getProfile: vi.fn(async () => ({ display_name: 'Hayden', email: 'hayden@example.com' })),
    checkBillsNow: vi.fn(),
    retryDocumentProcessing: vi.fn(),
  }
})
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ accountId: 'a1' }) }))

// The toasts' own hidden live regions (Toast.tsx), not any region the page keeps for itself.
const toastStatus = () => document.querySelector('div.sr-only[role="status"]')
const toastAlert = () => document.querySelector('div.sr-only[role="alert"]')

let reduced = false
function setViewport(width: number, reducedMotion = false) {
  reduced = reducedMotion
  window.matchMedia = vi.fn((query: string) => {
    const min = /min-width:\s*(\d+)(px|rem)/.exec(query)
    const matched = query.includes('reduced-motion')
      ? reduced
      : min
        ? width >= Number(min[1]) * (min[2] === 'rem' ? 16 : 1)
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

function DocumentCapture() {
  const location = useLocation()
  const state = location.state as { from?: string } | null
  return (
    <div>
      <p data-testid="doc-path">{location.pathname + location.search + location.hash}</p>
      <p data-testid="doc-from">{state?.from ?? ''}</p>
    </div>
  )
}

function UploadCapture() {
  const location = useLocation()
  const files = (location.state as { files?: File[] } | null)?.files ?? []
  return (
    <div>
      <p data-testid="upload-count">{files.length}</p>
      <p data-testid="upload-names">{files.map(f => f.name).join(',')}</p>
    </div>
  )
}

function renderOverview() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/app']}>
            <Routes>
              <Route path="/app" element={<Overview />} />
              <Route path="/app/ask" element={<AskCapture />} />
              <Route path="/app/documents/:id" element={<DocumentCapture />} />
              <Route path="/app/upload" element={<UploadCapture />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    ),
  }
}

beforeEach(() => {
  setViewport(1366, false)
  vi.mocked(getProfile).mockResolvedValue({ display_name: 'Hayden', email: 'hayden@example.com' } as never)
})

afterEach(() => {
  cleanup()
  vi.mocked(getOverview).mockReset()
  vi.clearAllMocks()
})

describe('Overview (4b-1)', () => {
  it.each([['bottom', '64px'], ['top', '']])('leaves room at its end on a phone only for messages at the bottom (%s)', (place, room) => {
    setViewport(390)
    let resized!: ResizeObserverCallback
    vi.stubGlobal('ResizeObserver', class { constructor(notify: ResizeObserverCallback) { resized = notify } observe() {} disconnect() {} })
    onTestFinished(() => { vi.unstubAllGlobals() })
    vi.mocked(getOverview).mockResolvedValue(overviewFixture())
    renderOverview()
    const stack = document.querySelector<HTMLElement>('.toast-stack')!
    const page = document.querySelector<HTMLElement>('.vault-canvas')!
    const show = (height: number) => resized([{ target: stack, contentRect: { height } } as unknown as ResizeObserverEntry], {} as ResizeObserver)
    stack.dataset.place = place
    show(52)
    expect(page.style.paddingBottom).toBe(room)
    show(0)
    expect(page.style.paddingBottom).toBe('')
  })

  it('caps wide phone layouts at the normal desktop width', () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture())
    renderOverview()
    expect(document.querySelector('.overview-page')).toHaveClass('max-w-[72rem]', 'max-lg:max-w-[1152px]')
  })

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
    const line1 = screen.getByText('October broadband bill to confirm, and 1 more.')
    expect(line1).toBeVisible()
    expect(line1.textContent).toContain('1\u00A0more')
    const line2 = screen.getByText(/Next: October broadband bill on /)
    expect(line2).toBeVisible()
    expect(line2.textContent).toContain('on\u00A0')
    expect(container.querySelector('.vault-ledger')).toHaveClass('whitespace-nowrap')
    expect(container.querySelector('h1')).toHaveClass('break-words')
    expect(screen.getByText('October broadband bill to confirm, and 1 more.').parentElement).toHaveClass('break-words', 'vault-brief-enter')
  })

  it('hands a typed question to /app/ask via router state and never in the URL', async () => {
    const user = userEvent.setup()
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      attention: [attentionFixture('bill_unconfirmed', 'b1', 'Broadband bill')],
    }))
    const { container } = renderOverview()
    await screen.findByText('1 needs your yes')

    expect(container.querySelector('form')).toHaveClass('vault-well', 'rounded-2xl')
    expect(container.querySelector('form')?.parentElement).not.toHaveClass('pb-6')
    expect(container.querySelector('form')?.parentElement).not.toHaveClass('py-6')
    const input = screen.getByLabelText('Ask DocBot')
    expect(input).toHaveAttribute('placeholder', 'Ask DocBot…')
    expect(input).toHaveAttribute('data-focus-ring', 'container')
    const send = screen.getByRole('button', { name: 'Send to DocBot' })
    expect(send).toBeDisabled()
    expect(send).toHaveClass('rounded-full', 'vault-send', 'size-11', 'lg:size-9')
    expect(send.querySelector('.vault-send-dot')).toHaveClass('rounded-full', 'size-9')

    await user.type(input, 'When is the gas bill due?')
    expect(send).toBeEnabled()
    await user.click(send)

    expect(await screen.findByTestId('ask-path')).toHaveTextContent('/app/ask')
    expect(screen.getByTestId('ask-question')).toHaveTextContent('When is the gas bill due?')
  })

  it("sends a suggestion's full question to /app/ask, and offers only what the server suggests", async () => {
    const user = userEvent.setup()
    const question = 'When is Synthetic broadband bill for the flat in Athlone due?'
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      counts: { total: 1 },
      suggestions: [{ label: 'When is Synthetic broadband bill for the flat i… due?', question }],
    }))
    renderOverview()
    await user.click(await screen.findByRole('button', { name: 'When is Synthetic broadband bill for the flat i… due?' }))
    expect(await screen.findByTestId('ask-path')).toHaveTextContent('/app/ask')
    expect(screen.getByTestId('ask-question')).toHaveTextContent(question)
  })

  it('offers no suggestions when the documents give it none', async () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 1 } }))
    renderOverview()
    await screen.findByText('All caught up')
    expect(screen.queryByRole('group', { name: 'Suggestions' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'When is my next bill due?' })).toBeNull()
  })

  it('shows Checking… and aria-busy skeletons inside the brief slot while loading, with no spinner', () => {
    vi.mocked(getOverview).mockReturnValue(new Promise(() => {}))
    const { container } = renderOverview()
    expect(screen.getByText('Checking…')).toBeVisible()
    expect(screen.getByLabelText('Ask DocBot')).toBeVisible()
    const busy = screen.getByRole('status', { name: 'Loading overview' })
    expect(busy).toHaveAttribute('aria-busy', 'true')
    expect(busy.closest('header')).not.toBeNull()
    expect(busy.querySelectorAll('.skeleton')).toHaveLength(2)
    for (const name of ['Coming up', 'Recent activity', 'Vault index']) {
      const section = screen.getByRole('region', { name })
      expect(section.querySelectorAll('[aria-busy="true"] .skeleton')).toHaveLength(3)
    }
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
    expect(screen.queryByText('Nothing needs your yes.')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Coming up' })).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('All caught up')).toBeVisible()
    expect(getOverview).toHaveBeenCalledTimes(2)
  })

  it('keeps an already-loaded brief visible when a background refetch fails', async () => {
    vi.mocked(getOverview)
      .mockResolvedValueOnce(overviewFixture({
        attention: [attentionFixture('bill_unconfirmed', 'b1', 'Broadband bill')],
      }))
      .mockRejectedValueOnce(new Error('transient'))
    const { client } = renderOverview()
    expect(await screen.findByText('1 needs your yes')).toBeVisible()
    expect(screen.getByText('Broadband bill to confirm.')).toBeVisible()

    await act(async () => { await client.refetchQueries({ queryKey: ['overview'] }) })

    expect(screen.getByText('1 needs your yes')).toBeVisible()
    expect(screen.getByText('Broadband bill to confirm.')).toBeVisible()
    expect(screen.queryByText('Status unavailable')).toBeNull()
    expect(screen.queryByText('Could not load your overview.')).toBeNull()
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

describe('Overview (4b-2): Needs your yes, EmptyVault and calm state', () => {
  const live = () => document.querySelector('p[aria-live="polite"]')

  it('shows all unconfirmed bill strips with ledger dates, verbatim source lines and Confirm bill links carrying from: overview', async () => {
    const user = userEvent.setup()
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      attention: [
        attentionFixture('bill_unconfirmed', 'b1', 'Linkline Broadband', {
          amount_due: '45.00',
          date: '2026-11-20',
          source: { line: 6, text: 'Payment due date: 20 November 2026' },
        }),
        attentionFixture('bill_unconfirmed', 'b2', 'Example Energy', {
          amount_due: '123.47',
          date: '2026-11-23',
          source: { line: 8, text: 'Payment due date: 23 November 2026' },
        }),
        attentionFixture('bill_unconfirmed', 'b3', 'Mystery bill', {
          amount_due: null,
          date: null,
          source: null,
        }),
        attentionFixture('bill_unconfirmed', 'b4', 'Water charges', {
          amount_due: '61.30',
          date: null,
          source: null,
        }),
      ],
    }))
    renderOverview()

    const section = (await screen.findByRole('heading', { level: 2, name: 'Needs your yes' })).closest('section')!
    expect(section).toHaveAttribute('aria-labelledby', 'needs-your-yes-heading')
    const items = await within(section).findAllByRole('listitem')
    expect(items).toHaveLength(4)

    expect(items[0]).toHaveClass('vault-well', 'list-enter')
    expect(items[0]).toHaveTextContent('Linkline Broadband · €45.00 due 20 Nov')
    expect(items[0].textContent).toContain('due\u00A020 Nov')
    // Amount and due date stay together in one nowrap span; title uses vault-ink while connectors use vault-ink-2.
    expect(within(items[0]).getByText('Linkline Broadband')).toHaveClass('font-medium', 'text-[var(--vault-ink)]')
    expect(within(items[0]).getByText('€45.00').parentElement).toHaveClass('whitespace-nowrap')
    expect(within(items[0]).getByText('€45.00').parentElement).toHaveTextContent('€45.00 due 20 Nov')
    const source = within(items[0]).getByText('L6 Payment due date: 20 November 2026')
    expect(source).toHaveClass('vault-ledger', 'truncate')
    expect(source).toHaveAttribute('title', 'L6 Payment due date: 20 November 2026')

    expect(items[2]).toHaveTextContent('Mystery bill')
    expect(items[2].textContent).not.toContain('€')
    expect(items[2].textContent).not.toContain('due')
    expect(items[3]).toHaveTextContent('Water charges · €61.30')
    expect(items[3].textContent).not.toContain('due')

    const confirm = within(items[0]).getByRole('link', { name: 'Confirm bill' })
    expect(confirm).toHaveAttribute('href', '/app/documents/b1?tab=info#bill-review-heading')
    expect(confirm).toHaveClass('min-h-11', 'w-full', 'lg:w-auto', 'rounded-[6px]', 'press')

    await user.click(confirm)
    expect(await screen.findByTestId('doc-path')).toHaveTextContent('/app/documents/b1?tab=info#bill-review-heading')
    expect(screen.getByTestId('doc-from')).toHaveTextContent('overview')
  })

  it.each([-1, 0, 1])('marks only passed reminder dates (today plus %i days)', async offset => {
    vi.stubEnv('TZ', 'Asia/Singapore')
    vi.setSystemTime(new Date('2026-11-22T00:30:00+08:00'))
    onTestFinished(() => { vi.useRealTimers(); vi.unstubAllEnvs() })
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      attention: [attentionFixture('reminder_pending', 'b1', 'Water', { date: '2026-11-' + (21 + offset) })],
    }))
    renderOverview()
    await screen.findByRole('link', { name: 'Approve reminder' })
    const warning = screen.queryByText('date has passed')
    if (offset < 0) expect(warning).toHaveClass('text-attention')
    else expect(warning).toBeNull()
  })

  it('shows reminder_pending with remind date, amount, bill due date and Approve reminder link — never an approve button', async () => {
    vi.setSystemTime(new Date(2026, 10, 19, 12))
    onTestFinished(() => { vi.useRealTimers() })
    const user = userEvent.setup()
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      attention: [
        attentionFixture('reminder_pending', 'b1', 'Linkline Broadband', {
          date: '2026-11-18',
          amount_due: '45.00',
          proposal_id: 'p1',
          source: { line: 6, text: 'Payment due date: 20 November 2026' },
        }),
      ],
      statuses: {
        b1: {
          ...statusFixture('Reminder awaiting approval', 'attention'),
          bill: { amount_due: '45.00', due_date: '2026-11-20', confirmed: true },
        },
      },
    }))
    renderOverview()

    const section = (await screen.findByRole('heading', { level: 2, name: 'Needs your yes' })).closest('section')!
    const strip = await within(section).findByRole('listitem')
    expect(strip).toHaveTextContent('Linkline Broadband · remind 18 Nov · date has passed · €45.00 due 20 Nov')
    expect(screen.queryByRole('button', { name: /approve/i })).toBeNull()

    const link = within(strip).getByRole('link', { name: 'Approve reminder' })
    expect(link).toHaveAttribute('href', '/app/documents/b1?tab=info#bill-reminder-heading')
    await user.click(link)
    expect(await screen.findByTestId('doc-path')).toHaveTextContent('/app/documents/b1?tab=info#bill-reminder-heading')
    expect(screen.getByTestId('doc-from')).toHaveTextContent('overview')
  })

  it('shows split_stale with Update split link to #bill-split-heading and state from: overview', async () => {
    const user = userEvent.setup()
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      attention: [
        attentionFixture('split_stale', 'b2', 'Example Energy', { amount_due: '123.47' }),
      ],
    }))
    renderOverview()

    const section = (await screen.findByRole('heading', { level: 2, name: 'Needs your yes' })).closest('section')!
    const strip = await within(section).findByRole('listitem')
    expect(strip).toHaveTextContent('Example Energy · €123.47 · the bill changed after the split')
    const link = within(strip).getByRole('link', { name: 'Update split' })
    expect(link).toHaveAttribute('href', '/app/documents/b2#bill-split-heading')
    await user.click(link)
    expect(await screen.findByTestId('doc-path')).toHaveTextContent('/app/documents/b2#bill-split-heading')
    expect(screen.getByTestId('doc-from')).toHaveTextContent('overview')
  })

  it('names the failed file in Try again, retries it and announces the result', async () => {
    const user = userEvent.setup()
    let finish!: () => void
    vi.mocked(retryDocumentProcessing).mockReturnValueOnce(new Promise<Document>(resolve => {
      finish = () => resolve({ id: 'x1', processing_status: 'pending' } as Document)
    }))
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      attention: [attentionFixture('processing_failed', 'x1', 'Blurry scan')],
    }))
    const { client } = renderOverview()
    const invalidate = vi.spyOn(client, 'invalidateQueries')

    const section = (await screen.findByRole('heading', { level: 2, name: 'Needs your yes' })).closest('section')!
    const button = await within(section).findByRole('button', { name: 'Try again: Blurry scan' })
    expect(button).toHaveTextContent('Try again')
    expect(section).toHaveTextContent('Blurry scan · could not be read')

    await user.click(button)
    expect(retryDocumentProcessing).toHaveBeenCalledWith('x1')
    expect(button).toBeDisabled()
    expect(button).toHaveTextContent('Reading again…')

    finish()
    await waitFor(() => expect(button).toBeEnabled())
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['overview'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['documents'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['document', 'x1'] })
    expect(live()).toHaveTextContent('Reading Blurry scan again.')

    vi.mocked(retryDocumentProcessing).mockRejectedValueOnce(new Error('offline'))
    await user.click(button)
    await waitFor(() => expect(live()).toHaveTextContent(RETRY_FAILED_MESSAGE))
    expect(document.querySelector('.toast-stack')).toHaveTextContent(RETRY_FAILED_MESSAGE)
    expect(toastStatus()).toBeEmptyDOMElement()
    expect(toastAlert()).toBeEmptyDOMElement()
  })

  it('announces the server message when another read has already started', async () => {
    const message = 'This document is already being read.'
    vi.mocked(retryDocumentProcessing).mockRejectedValueOnce(new ApiError(409, message, 'already_processing'))
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      attention: [attentionFixture('processing_failed', 'x1', 'Blurry scan')],
    }))
    const { client } = renderOverview()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const button = await screen.findByRole('button', { name: 'Try again: Blurry scan' })
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ attention: [] }))
    await userEvent.click(button)
    await waitFor(() => expect(live()).toHaveTextContent(message))
    expect(document.querySelector('.toast-stack')).toHaveTextContent(message)
    await waitFor(() => expect(button).not.toBeInTheDocument())
    for (const queryKey of [['documents'], ['overview'], ['document', 'x1']]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey })
    }
  })

  it('shows warranty_ending with View document link carrying from: overview', async () => {
    const user = userEvent.setup()
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      attention: [
        attentionFixture('warranty_ending', 'w1', 'Washer-dryer', { date: '2026-11-20' }),
        attentionFixture('warranty_ending', 'w2', 'Kettle', { date: null }),
      ],
    }))
    renderOverview()

    const section = (await screen.findByRole('heading', { level: 2, name: 'Needs your yes' })).closest('section')!
    const items = await within(section).findAllByRole('listitem')
    expect(items[0]).toHaveTextContent('Washer-dryer · warranty ends 20 Nov 2026')
    expect(items[1]).toHaveTextContent('Kettle · warranty ending')

    const link = within(items[0]).getByRole('link', { name: 'View document' })
    expect(link).toHaveAttribute('href', '/app/documents/w1')
    await user.click(link)
    expect(await screen.findByTestId('doc-path')).toHaveTextContent('/app/documents/w1')
    expect(screen.getByTestId('doc-from')).toHaveTextContent('overview')
  })

  it('says and refreshes nothing when the session ends while Check now is running', async () => {
    let finish!: (value: never) => void
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 1 } }))
    vi.mocked(checkBillsNow).mockReturnValueOnce(new Promise<never>(resolve => { finish = resolve }))
    const { client } = renderOverview()
    await userEvent.click(await screen.findByRole('button', { name: 'Check now' }))
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    endSession()
    await act(async () => { finish({ proposed: [{}], skipped: [], warranties_ending: [] } as never) })
    expect(invalidate).not.toHaveBeenCalled()
    expect(screen.queryByText(/DocBot checked your bills/)).toBeNull()
  })

  it('moves Check now to Needs your yes, announces and toasts outcomes, invalidates queries and guards concurrent clicks', async () => {
    const user = userEvent.setup()
    const nothing = { proposed: [], skipped: [], warranties_ending: [] }
    const proposed = (n: number) => ({
      ...nothing,
      proposed: Array.from({ length: n }, (_, i) => ({
        document_id: 'd' + i, title: 'Bill ' + i, proposal_number: 1, remind_on: '2026-11-20',
      })),
    })
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 1 } }))
    const { client } = renderOverview()
    const invalidate = vi.spyOn(client, 'invalidateQueries')

    const button = await screen.findByRole('button', { name: 'Check now' })
    expect(button).toHaveClass('min-h-11')

    vi.mocked(checkBillsNow).mockResolvedValueOnce(proposed(1))
    await user.click(button)
    expect((await screen.findAllByText('DocBot checked your bills: 1 reminder proposed.')).length).toBeGreaterThan(0)
    expect(live()).toHaveTextContent('DocBot checked your bills: 1 reminder proposed.')
    expect(toastStatus()).toBeEmptyDOMElement()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['documents'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['overview'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['document'] })

    vi.mocked(checkBillsNow).mockResolvedValueOnce(proposed(2))
    await user.click(button)
    await waitFor(() => expect(live()).toHaveTextContent('DocBot checked your bills: 2 reminders proposed.'))

    vi.mocked(checkBillsNow).mockRejectedValueOnce(new ApiError(409, "DocBot's daily check is switched off in Settings.", 'routines_off'))
    await user.click(button)
    await waitFor(() => expect(live()).toHaveTextContent("DocBot's daily check is switched off in Settings."))

    vi.mocked(checkBillsNow).mockRejectedValueOnce(new ApiError(429, 'Too many requests.', 'RATE_LIMITED'))
    await user.click(button)
    await waitFor(() => expect(live()).toHaveTextContent('DocBot has checked several times this hour. Try again later.'))

    vi.mocked(checkBillsNow).mockRejectedValueOnce(new ApiError(500, 'Server error'))
    await user.click(button)
    await waitFor(() => expect(live()).toHaveTextContent('DocBot could not check your bills. Try again.'))

    expect(document.querySelectorAll('.toast-stack .text-destructive')).toHaveLength(3)
    expect(toastStatus()).toBeEmptyDOMElement()
    expect(toastAlert()).toBeEmptyDOMElement()

    // Clearing the live region before repeating an identical result, and guarding double clicks.
    vi.mocked(checkBillsNow).mockResolvedValueOnce(nothing)
    await user.click(button)
    await waitFor(() => expect(live()).toHaveTextContent('DocBot checked your bills: no new reminders.'))

    let finish!: () => void
    vi.mocked(checkBillsNow).mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(nothing) }))
    await user.click(button)
    await user.click(button)
    expect(button).toBeDisabled()
    expect(live()).toHaveTextContent(/^$/)
    finish()
    await waitFor(() => expect(button).toBeEnabled())
    await waitFor(() => expect(live()).toHaveTextContent('DocBot checked your bills: no new reminders.'))
  })

  it('shows the calm state with emerald All caught up, extra bottom CommandBar spacing and emerald Nothing needs your yes', async () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 2 } }))
    const { container } = renderOverview()

    expect(await screen.findByText('All caught up')).toBeVisible()
    expect(container.querySelector('form')?.parentElement).toHaveClass('pb-6')
    expect(container.querySelector('form')?.parentElement).not.toHaveClass('py-6')
    const section = screen.getByRole('heading', { level: 2, name: 'Needs your yes' }).closest('section')!
    const line = within(section).getByText('Nothing needs your yes.')
    expect(line).toBeVisible()
    expect(line.querySelector('[data-part="led-tick"]')).toBeInTheDocument()
  })

  it('shows EmptyVault drop zone on an empty vault, announces drag-over and hands dropped or chosen files to /app/upload', async () => {
    const user = userEvent.setup()
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 0 } }))
    const { container } = renderOverview()

    expect(await screen.findByText('Vault empty')).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Upload' })).toBeNull()
    expect(screen.queryByLabelText('Ask DocBot')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Needs your yes' })).toBeNull()

    const status = screen.getByText('DocBot reads due dates, renewals and warranty end dates automatically.')
    expect(status).toHaveClass('vault-ledger')
    expect(screen.getByText('Drop a bill, receipt or policy here')).toBeVisible()
    const choose = screen.getByRole('button', { name: 'Choose files' })
    expect(choose).toHaveClass('vault-key', 'min-h-11', 'press')
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(input).toHaveAttribute('accept', 'application/pdf,image/jpeg,image/png,image/webp,.pdf')
    expect(input).toHaveAttribute('multiple')

    const zone = choose.closest('section')!
    expect(zone).toHaveClass('vault-well', 'min-h-[200px]', 'lg:min-h-[240px]')

    fireEvent.dragOver(zone, { dataTransfer: { files: [] } })
    expect(zone).toHaveAttribute('data-dragging', 'true')
    expect(within(zone).getByText('Release to add files')).toBeVisible()
    expect(live()).toHaveTextContent('Release to add files')

    const f1 = new File(['a'], 'bill.pdf', { type: 'application/pdf' })
    const f2 = new File(['b'], 'receipt.png', { type: 'image/png' })
    fireEvent.drop(zone, { dataTransfer: { files: [f1, f2] } })
    expect(await screen.findByTestId('upload-count')).toHaveTextContent('2')
    expect(screen.getByTestId('upload-names')).toHaveTextContent('bill.pdf,receipt.png')

    // Choosing files via the hidden file input also hands off to /app/upload.
    cleanup()
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 0 } }))
    const view2 = renderOverview()
    await screen.findByRole('button', { name: 'Choose files' })
    const input2 = view2.container.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(input2, f1)
    expect(await screen.findByTestId('upload-count')).toHaveTextContent('1')
    expect(screen.getByTestId('upload-names')).toHaveTextContent('bill.pdf')
  })

  it('shows two strip-shaped aria-busy skeletons in Needs your yes while loading, with no spinner (Revision 6)', () => {
    vi.mocked(getOverview).mockReturnValue(new Promise(() => {}))
    const { container } = renderOverview()

    const section = screen.getByRole('heading', { level: 2, name: 'Needs your yes' }).closest('section')!
    const busy = within(section).getByRole('status')
    expect(busy).toHaveAttribute('aria-busy', 'true')
    const rows = busy.querySelectorAll('.vault-well')
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row).toHaveClass('min-h-[72px]')
      expect(row.querySelectorAll('.skeleton')).toHaveLength(4)
      expect(row.querySelector('.lg\\:hidden')).not.toBeNull()
    }
    expect(container.querySelector('.animate-spin')).toBeNull()
  })

  it('does not animate approval strips under prefers-reduced-motion', async () => {
    setViewport(1366, true)
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      attention: [attentionFixture('bill_unconfirmed', 'b1', 'Linkline Broadband', { amount_due: '45.00', date: '2026-11-20' })],
    }))
    renderOverview()

    const section = (await screen.findByRole('heading', { level: 2, name: 'Needs your yes' })).closest('section')!
    expect(await within(section).findByRole('listitem')).not.toHaveClass('list-enter')
  })
})

describe('Overview (4b-3)', () => {
  const bill = { kind: 'bill_due', document_id: 'b', title: 'Broadband', date: '2026-11-22', amount_due: '45.00',
    confirmed: false, source: { line: 6, text: 'Payment due date: 22 November 2026' } } as const
  const recent = (id: string, outcome: OverviewData['recent'][number]['outcome'], outcome_label: string) =>
    ({ id, title: 'Document ' + id, outcome, outcome_label, kind: null, created_at: '', processing_status: 'complete' })
  beforeEach(() => vi.setSystemTime(new Date(2026, 10, 22, 16)))
  afterEach(() => vi.useRealTimers())

  it('groups local calendar dates across Sunday, preserves evidence and links back from each document', async () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 4 }, upcoming: [
      bill,
      { ...bill, document_id: 'e', date: '2026-11-23', confirmed: true, source: null },
      { ...bill, kind: 'warranty_end', title: 'Laptop', date: '2026-11-29', confirmed: true, amount_due: null, source: null },
      { ...bill, kind: 'renewal', title: 'Home', date: '2026-11-30', amount_due: null, source: { line: 3, text: 'Renews 30 November' } },
      { ...bill, kind: 'contract_end', title: 'Lease', date: '2026-12-01', amount_due: null, source: { line: 2, text: 'Ends 1 December' } },
    ] }))
    renderOverview()
    const ledger = within(await screen.findByRole('region', { name: 'Coming up' }))
    const week = await ledger.findByRole('list', { name: 'This week' })
    const row = within(week).getByRole('link')
    expect(row).toHaveTextContent(/Sun 22 Nov.*Broadband.*€45.00.*Due.*From document.*L6 Payment due date: 22 November/)
    expect(row.closest('li')).toHaveClass('list-enter')
    expect(ledger.getByRole('list', { name: 'Next week' })).toHaveTextContent(/Mon 23 Nov.*Confirmed.*Sun 29 Nov.*Warranty ends.*Saved/)
    expect(ledger.getByRole('list', { name: 'Later' })).toHaveTextContent(/Renewal.*From document.*L3 Renews 30 November.*Term ends.*L2 Ends 1 December/)
    expect(getOverview).toHaveBeenCalledTimes(1)
    await userEvent.click(row)
    expect(await screen.findByTestId('doc-path')).toHaveTextContent('/app/documents/b')
    expect(screen.getByTestId('doc-from')).toHaveTextContent('overview')
  })

  it('keeps a date before the browser\'s today in This week, when Dublin is still on the day before', async () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 2 }, upcoming: [
      { ...bill, date: '2026-11-21' }, { ...bill, document_id: 'e', date: '2026-11-22' },
    ] }))
    renderOverview()
    const ledger = within(await screen.findByRole('region', { name: 'Coming up' }))
    expect(await ledger.findByRole('list', { name: 'This week' })).toHaveTextContent(/Sat 21 Nov.*Sun 22 Nov/)
    expect(ledger.queryByRole('list', { name: 'Later' })).toBeNull()
  })

  it('shows the next date outside the window and the nonzero kinds in index order including the full total', async () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      counts: { total: 9, Other: 1, Warranty: 2, Contract: 0, Insurance: 1, Bill: 3 },
      next_after_window: { ...bill, date: '2027-02-01' },
    }))
    renderOverview()
    expect(await screen.findByText('No due dates, renewals or warranty ends in the next 60 days.')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Next: Broadband on 1 Feb 2027' })).toHaveAttribute('href', '/app/documents/b')
    const links = within(screen.getByRole('region', { name: 'Vault index' })).getAllByRole('link')
    expect(links.map(a => a.textContent)).toEqual(['Bills 3', 'Insurance 1', 'Warranties 2', 'Other 1', 'All documents 9'])
    expect(links[0]).toHaveAttribute('href', '/app/documents?type=Bill')
    expect(links[4]).toHaveAttribute('href', '/app/documents')
  })

  it('keeps outcome labels on phone and does not replay the entrance on a refetch', async () => {
    setViewport(390)
    vi.mocked(getOverview).mockResolvedValueOnce(overviewFixture({ counts: { total: 1 }, processing: 1,
      recent: [recent('b', 'processing', 'Processing')] })).mockResolvedValue(overviewFixture({
      counts: { total: 3 }, upcoming: [bill], recent: [recent('b', 'due_date_flagged', 'Due date flagged'),
        recent('w', 'warranty_added', 'Warranty added'), recent('r', 'renewal_found', 'Renewal found')],
    }))
    const { client } = renderOverview()
    await screen.findByText('Reading 1 document')
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['Needs your yes', 'Coming up', 'Recent activity'])
    const activity = within(screen.getByRole('region', { name: 'Recent activity' }))
    expect(activity.getByText('Processing').closest('li')).toHaveClass('list-enter')
    expect(activity.getByRole('listitem').querySelector('.vault-led-pulse')).toBeTruthy()
    await act(async () => { await client.refetchQueries({ queryKey: ['overview'] }) })
    await activity.findByText('Due date flagged')
    expect(activity.getByText('Warranty added').closest('li')).not.toHaveClass('list-enter')
    expect(screen.getByRole('list', { name: 'This week' }).querySelector('.list-enter')).toBeNull()
    expect(screen.queryByRole('list', { name: 'Later' })).toBeNull()
    await userEvent.click(activity.getByRole('link', { name: /Renewal found/ }))
    expect(await screen.findByTestId('doc-from')).toHaveTextContent('overview')
  })

  it('keeps ledger rows and processing chips still under reduced motion', async () => {
    setViewport(390, true)
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 2 }, processing: 1,
      upcoming: [bill], recent: [recent('p', 'processing', 'Processing')] }))
    const { container } = renderOverview()
    await screen.findByText('Processing')
    expect(container.querySelector('.list-enter, .vault-led-pulse')).toBeNull()
  })
})
