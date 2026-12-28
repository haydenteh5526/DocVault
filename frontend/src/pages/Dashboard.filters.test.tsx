// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { getDocuments, getOverview, deleteDocument, setFavourite, renameDocument, getDocument, type Document, type DocumentStatusInfo } from '@/lib/api'
import { attentionFixture, overviewFixture, statusFixture } from '@/lib/overviewFixture'
import { ToastProvider } from '@/components/Toast'
import { DocumentStatus, statusLabel } from '@/components/DocumentStatus'
import Dashboard from './Dashboard'
import DocumentDetail from './DocumentDetail'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    getDocuments: vi.fn(),
    getOverview: vi.fn(),
    getWarranties: vi.fn(async () => []),
    searchDocuments: vi.fn(async () => ({ results: [] })),
    getCategories: vi.fn(async () => []),
    deleteDocument: vi.fn(async () => undefined),
    setFavourite: vi.fn(async (_id: string, is_favourite: boolean) => ({ is_favourite })),
    renameDocument: vi.fn(),
    getDocument: vi.fn(),
    getTags: vi.fn(async () => []),
    findSimilarDocuments: vi.fn(async () => ({ similar: [] })),
  }
})
vi.mock('@/lib/auth', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/auth')>(), useAuth: () => ({ accountId: 'a1' }),
}))

const review = {
  amount_due: { value: '123.47', sources: [] },
  due_date: { value: '2026-11-23', sources: [] },
  billing_period: { value: '2026-10-01/2026-10-31', sources: [] },
}
const confirmed = {
  id: 'rev-1', document_id: 'b2', revision_number: 1, amount_due: '98.10', due_date: '2026-12-01',
  billing_period_start: '2026-11-01', billing_period_end: '2026-11-30', evidence: review, created_at: '2026-11-11T10:00:00',
}
const pendingProposal = { id: 'p1', status: 'pending', inputs_changed: null }

function doc(id: string, title: string, type: string, extra: Record<string, unknown> = {}): Document {
  return {
    id, title, brand: null, model: null, document_type: type, category_id: null, raw_text: title, summary: null,
    file_size: 2048, image_url: null, processing_status: 'complete', tags: [], created_at: '2026-11-11T10:00:00',
    bill_review: null, bill_split: null, confirmed_bill: null, ...extra,
  } as unknown as Document
}

// The eight-document fixture: two bills (one needs confirming, one has a reminder awaiting approval), a lease, a manual, two warranty cards and two receipts.
const records = {
  b1: doc('b1', 'October electricity bill', 'bill', { bill_review: review }),
  b2: doc('b2', 'November gas bill', 'bill', { confirmed_bill: confirmed, bill_review: review, reminder_proposals: [pendingProposal] }),
  l1: doc('l1', 'Tenancy agreement 2026-27', 'lease'),
  m1: doc('m1', 'Washer-dryer manual', 'manual'),
  w1: doc('w1', 'Washer-dryer warranty card', 'warranty'),
  w2: doc('w2', 'Kettle warranty card', 'warranty'),
  r1: doc('r1', 'Kettle receipt', 'receipt'),
  r2: doc('r2', 'Groceries receipt', 'receipt'),
}
const eight = Object.values(records)
// What the server says about the same eight documents.
const overview = overviewFixture({
  attention: [
    attentionFixture('reminder_pending', 'b2', 'November gas bill'),
    attentionFixture('bill_unconfirmed', 'b1', 'October electricity bill'),
  ],
  statuses: Object.fromEntries(eight.map(d => [d.id, statusFixture('Ready')])),
})
overview.statuses.b1 = statusFixture('Needs confirming', 'attention')
overview.statuses.b2 = statusFixture('Reminder awaiting approval', 'attention')

function mediaAt(width: number) {
  window.matchMedia = vi.fn((query: string) => {
    const min = /min-width:\s*(\d+)(px|rem)/.exec(query)
    const wide = min ? width >= Number(min[1]) * (min[2] === 'rem' ? 16 : 1) : false
    return {
      matches: query.startsWith('not all and') ? !wide : wide, media: query,
      addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
      onchange: null, dispatchEvent: vi.fn(),
    }
  }) as unknown as typeof window.matchMedia
}

function renderDashboard() {
  localStorage.setItem('docvault-analytics', 'hidden')
  localStorage.setItem('docvault-view', 'list')
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/app/documents']}>
          <main><Dashboard /></main>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
}

const rows = () => screen.getAllByRole('row').slice(1)
const trigger = (name: string) => screen.getByRole('button', { name: new RegExp('^Filter by ' + name) })

async function choose(user: ReturnType<typeof userEvent.setup>, facet: string, option: RegExp) {
  await user.click(trigger(facet))
  await user.click(await screen.findByRole('menuitemcheckbox', { name: option }))
  await user.keyboard('{Escape}')
}

beforeEach(() => {
  mediaAt(1024)
  vi.mocked(getDocuments).mockResolvedValue({ documents: eight, total: 8 })
  vi.mocked(getOverview).mockResolvedValue(overview)
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.clearAllMocks()
})

describe('the Documents worklist', () => {
  it('puts the Overview link above the toolbar', async () => {
    renderDashboard()
    const attention = await screen.findByRole('link', { name: '2 need your yes' })
    const search = screen.getByRole('textbox', { name: 'Search documents' })
    expect(attention.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('has exactly one "Upload" button in main, and it is the primary one', async () => {
    renderDashboard()
    await screen.findByRole('link', { name: 'Kettle receipt' })
    const uploads = within(screen.getByRole('main')).getAllByRole('button', { name: 'Upload' })
    expect(uploads).toHaveLength(1)
    expect(uploads[0]).toHaveClass('bg-primary')
    expect(within(screen.getByRole('main')).queryByRole('button', { name: 'Ask' })).not.toBeInTheDocument()
  })

  it('narrows to the documents with one status and reports how many are selected', async () => {
    const user = userEvent.setup()
    renderDashboard()
    await screen.findByRole('link', { name: 'Kettle receipt' })
    await screen.findByText('Reminder awaiting approval', { selector: 'td *' })
    expect(rows()).toHaveLength(8)
    await choose(user, 'status', /Needs confirming/)
    expect(rows()).toHaveLength(1)
    expect(within(rows()[0]).getByRole('link')).toHaveTextContent('October electricity bill')
    expect(screen.getByRole('button', { name: /^Filter by status: Needs confirming$/ })).toBeInTheDocument()
  })

  it('keeps Ready plain and Needs confirming in a single-line badge', async () => {
    renderDashboard()
    const ready = (await screen.findAllByText('Ready'))[0]
    expect(ready).toHaveClass('text-sm', 'text-muted-foreground')
    expect(ready).not.toHaveClass('rounded-md')
    expect(screen.getByText('Needs confirming')).toHaveClass('rounded-md', 'whitespace-nowrap')
  })

  it('labels the sort choices', async () => {
    renderDashboard()
    await userEvent.click(screen.getByText('List options'))
    const sort = screen.getByRole('combobox', { name: 'Sort by' })
    expect(within(sort).getAllByRole('option').map(o => o.textContent)).toEqual(['Date added', 'Name', 'Size', 'Type'])
  })

  it('narrows by type', async () => {
    const user = userEvent.setup()
    renderDashboard()
    await screen.findByRole('link', { name: 'Kettle receipt' })
    await choose(user, 'type', /^Bill/)
    expect(rows()).toHaveLength(2)
  })

  it('combines the two facets with AND, offers counts, and hides options with none', async () => {
    const user = userEvent.setup()
    renderDashboard()
    await screen.findByRole('link', { name: 'Kettle receipt' })
    await screen.findByText('Reminder awaiting approval', { selector: 'td *' })
    await choose(user, 'type', /^Bill/)
    await choose(user, 'status', /Reminder awaiting approval/)
    expect(rows()).toHaveLength(1)
    expect(within(rows()[0]).getByRole('link')).toHaveTextContent('November gas bill')

    await user.click(trigger('status'))
    const needs = await screen.findByRole('menuitemcheckbox', { name: /Needs confirming/ })
    expect(needs).toHaveTextContent('1')
    expect(screen.queryByRole('menuitemcheckbox', { name: /Split out of date/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitemcheckbox', { name: /Checking status/ })).not.toBeInTheDocument()
  })

  it('combines options inside one facet with OR', async () => {
    const user = userEvent.setup()
    renderDashboard()
    await screen.findByRole('link', { name: 'Kettle receipt' })
    await choose(user, 'type', /^Contract/)
    await choose(user, 'type', /^Manual/)
    expect(trigger('type')).toHaveAccessibleName('Filter by type, 2 selected')
    expect(rows()).toHaveLength(2)
  })

  it('"Clear filter" restores all eight', async () => {
    const user = userEvent.setup()
    renderDashboard()
    await screen.findByRole('link', { name: 'Kettle receipt' })
    await choose(user, 'type', /^Receipt/)
    expect(rows()).toHaveLength(2)
    expect(trigger('type')).toHaveAccessibleName('Filter by type: Receipt')
    expect(trigger('type')).toHaveTextContent('Receipt')
    await user.click(trigger('type'))
    await user.click(await screen.findByRole('menuitem', { name: 'Clear filter' }))
    await user.keyboard('{Escape}')
    expect(rows()).toHaveLength(8)
  })

  it('"Clear search" in the empty state also clears both facets', async () => {
    const user = userEvent.setup()
    renderDashboard()
    await screen.findByRole('link', { name: 'Kettle receipt' })
    await choose(user, 'type', /^Contract/)
    await choose(user, 'type', /^Manual/)
    await user.type(screen.getByRole('textbox', { name: 'Search documents' }), 'zzzz')
    await user.click(await screen.findByRole('button', { name: 'Clear search' }))
    await waitFor(() => expect(rows()).toHaveLength(8))
    expect(trigger('type')).toHaveAccessibleName('Filter by type')
  })

  it('gives each row one link, its full title', async () => {
    renderDashboard()
    await screen.findByRole('link', { name: 'Kettle receipt' })
    for (const row of rows()) {
      const link = within(row).getByRole('link')
      expect(within(row).getAllByRole('link')).toHaveLength(1)
      expect(link).toHaveAttribute('title', link.textContent!)
    }
  })

  it('stacks a row under 768 px: title link, type and date, status and a menu', async () => {
    mediaAt(390)
    renderDashboard()
    await screen.findByRole('link', { name: 'Kettle receipt' })
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    const item = screen.getAllByRole('listitem').find(entry => entry.textContent?.includes('Kettle receipt'))!
    expect(within(item).getAllByRole('link')).toHaveLength(1)
    expect(item).toHaveTextContent('receipt · 11 Nov 2026')
    expect(within(item).getByRole('button', { name: 'Actions for Kettle receipt' })).toBeInTheDocument()
  })
})

describe('the row menu', () => {
  async function openMenu(user: ReturnType<typeof userEvent.setup>, title: string) {
    await user.click(await screen.findByRole('button', { name: 'Actions for ' + title }))
  }

  it('lists Open, Preview, Rename, Star, Read details again and Delete, in that order', async () => {
    const user = userEvent.setup()
    renderDashboard()
    await openMenu(user, 'Kettle receipt')
    expect((await screen.findAllByRole('menuitem')).map(item => item.textContent)).toEqual(['Open', 'Preview', 'Rename', 'Star', 'Read details again', 'Delete'])
  })

  it('offers "Remove star" for a starred document and toggles it', async () => {
    const user = userEvent.setup()
    vi.mocked(getDocuments).mockResolvedValue({ documents: [{ ...records.r1, is_favourite: true } as Document], total: 1 })
    renderDashboard()
    await openMenu(user, 'Kettle receipt')
    await user.click(await screen.findByRole('menuitem', { name: 'Remove star' }))
    await waitFor(() => expect(setFavourite).toHaveBeenCalledWith('r1', false))
  })

  it('puts the star back and says so when the change fails', async () => {
    const user = userEvent.setup()
    vi.mocked(getDocuments).mockResolvedValue({ documents: [records.r1], total: 1 })
    vi.mocked(setFavourite).mockRejectedValueOnce(new Error('offline'))
    renderDashboard()
    await openMenu(user, 'Kettle receipt')
    await user.click(await screen.findByRole('menuitem', { name: 'Star' }))
    expect(await screen.findByText('Could not update favourites. Try again.', { selector: 'p' })).toBeVisible()
    expect(screen.queryByText('Starred')).toBeNull()
  })

  describe('and the document page', () => {
    let saved: Document
    function renderBoth(at: string) {
      saved = records.r1
      vi.mocked(getDocuments).mockImplementation(async () => ({ documents: [saved], total: 1 }))
      vi.mocked(getDocument).mockImplementation(async () => saved)
      vi.mocked(setFavourite).mockImplementation(async (_, is_favourite) => { saved = { ...saved, is_favourite }; return { is_favourite } })
      vi.mocked(renameDocument).mockImplementation(async (_, title) => { saved = { ...saved, title }; return saved })
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })}>
          <ToastProvider>
            <MemoryRouter initialEntries={[at]}>
              <Link to="/app/documents">to the list</Link><Link to="/app/documents/r1">to the page</Link>
              <Routes>
                <Route path="/app/documents" element={<Dashboard />} />
                <Route path="/app/documents/:id" element={<DocumentDetail />} />
              </Routes>
            </MemoryRouter>
          </ToastProvider>
        </QueryClientProvider>,
      )
      const user = userEvent.setup()
      return { user, go: (where: 'list' | 'page') => user.click(screen.getByRole('link', { name: 'to the ' + where })) }
    }

    it('agree about a star and a name changed in the list', async () => {
      const { user, go } = renderBoth('/app/documents/r1')
      await screen.findByRole('heading', { level: 1, name: 'Kettle receipt' })
      await go('list')
      await openMenu(user, 'Kettle receipt')
      await user.click(await screen.findByRole('menuitem', { name: 'Star' }))
      await openMenu(user, 'Kettle receipt')
      await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
      await user.clear(screen.getByLabelText('Document title'))
      await user.type(screen.getByLabelText('Document title'), 'Kettle, 2026{Enter}')
      await screen.findByRole('link', { name: 'Kettle, 2026' })
      await go('page')
      // Straight away, not only once the page has loaded again.
      expect(screen.getByRole('heading', { level: 1, name: 'Kettle, 2026' })).toBeVisible()
      expect(screen.getByRole('button', { name: 'Remove from favourites' })).toBeVisible()
    })

    it('agree about a star changed on the page', async () => {
      const { user, go } = renderBoth('/app/documents')
      await screen.findByRole('link', { name: 'Kettle receipt' })
      await go('page')
      await user.click(await screen.findByRole('button', { name: 'Add to favourites' }))
      expect(await screen.findByText('Added to favourites', { selector: 'p' })).toBeVisible()
      expect(setFavourite).toHaveBeenCalledWith('r1', true)
      await go('list')
      expect(screen.getByText('Starred')).toBeInTheDocument()
    })

    it('put a star back on the page and say so when the change fails', async () => {
      const { user } = renderBoth('/app/documents/r1')
      vi.mocked(setFavourite).mockRejectedValueOnce(new Error('offline'))
      await user.click(await screen.findByRole('button', { name: 'Add to favourites' }))
      expect(await screen.findByText('Could not update favourites. Try again.', { selector: 'p' })).toBeVisible()
      expect(screen.getByRole('button', { name: 'Add to favourites' })).toBeVisible()
    })
  })

  it('removes the row on Delete and offers Undo, as it did before', async () => {
    localStorage.setItem('token', `h.${btoa(JSON.stringify({ sub: 'a1' }))}.s`)
    const user = userEvent.setup()
    renderDashboard()
    await screen.findByRole('link', { name: 'Kettle receipt' })
    await openMenu(user, 'Kettle receipt')
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByText('Kettle receipt')).not.toBeInTheDocument())
    expect(rows()).toHaveLength(7)
    await user.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(await screen.findByText('Kettle receipt')).toBeInTheDocument()
    expect(deleteDocument).not.toHaveBeenCalled()
  })

  it('renames in place from the menu, with the cursor in the field', async () => {
    const user = userEvent.setup()
    renderDashboard()
    await openMenu(user, 'Kettle receipt')
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    const field = await screen.findByRole('textbox', { name: 'Document title' })
    expect(field).toHaveValue('Kettle receipt')
    await waitFor(() => expect(field).toHaveFocus())
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('textbox', { name: 'Document title' })).not.toBeInTheDocument()
  })

  it('gives focus back to the menu button after Preview, so the keyboard keeps its place', async () => {
    const user = userEvent.setup()
    renderDashboard()
    await openMenu(user, 'Kettle receipt')
    await user.click(await screen.findByRole('menuitem', { name: 'Preview' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Actions for Kettle receipt' })).toHaveFocus())
  })
})

describe('statusLabel', () => {
  const states: [string, Document, DocumentStatusInfo | undefined][] = [
    ['failed', doc('x', 'x', 'bill', { processing_status: 'failed' }), undefined],
    ['reading', doc('x', 'x', 'bill', { processing_status: 'processing' }), undefined],
    ['checking', doc('x', 'x', 'bill'), undefined],
    ['reminder', doc('x', 'x', 'bill'), statusFixture('Reminder awaiting approval', 'attention')],
    ['split out of date', doc('x', 'x', 'bill'), statusFixture('Split out of date', 'attention')],
    ['needs confirming', doc('x', 'x', 'bill'), statusFixture('Needs confirming', 'attention')],
    ['confirmed', doc('x', 'x', 'bill'), statusFixture('Confirmed · revision 3')],
    ['ready', doc('x', 'x', 'lease'), statusFixture('Ready')],
  ]

  it.each(states)('matches what DocumentStatus shows: %s', (_name, document, status) => {
    const { container } = render(<DocumentStatus doc={document} status={status} />)
    expect(container.textContent).toBe(statusLabel(document, status))
    cleanup()
  })

  it('prints the label the server gives, and the list state while a file is being read', () => {
    expect(statusLabel(states[3][1], states[3][2])).toBe('Reminder awaiting approval')
    expect(statusLabel(states[6][1], states[6][2])).toBe('Confirmed · revision 3')
    expect(statusLabel(states[2][1], states[2][2])).toBe('Checking status')
    expect(statusLabel(states[1][1], statusFixture('Ready'))).toBe('Reading the text')
    expect(statusLabel(states[0][1], statusFixture('Ready'))).toBe('Could not read this file')
  })
})
