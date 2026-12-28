// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach, onTestFinished } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, cleanup, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiError, createCategory, deleteCategory, renameCategory, getCategories, moveToCategory, bulkDeleteDocuments, deleteDocument, sendDeletesOnClose, keepSignInFresh, getDocuments, getDocument, getOverview, getWarranties, searchDocuments, renameDocument, retryDocumentProcessing, type Document, type Overview } from '@/lib/api'
import { attentionFixture, overviewFixture, statusFixture } from '@/lib/overviewFixture'
import { ToastProvider } from '@/components/Toast'
import { endSession } from '@/lib/session'
import Dashboard from './Dashboard'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, retryDocumentProcessing: vi.fn(), createCategory: vi.fn(), deleteCategory: vi.fn(async () => undefined), renameCategory: vi.fn(), moveToCategory: vi.fn(), getDocuments: vi.fn(), getDocument: vi.fn(async () => doc()), searchDocuments: vi.fn(async () => ({results:[]})), getCategories: vi.fn(async () => []), renameDocument: vi.fn(), deleteDocument: vi.fn(async () => undefined), sendDeletesOnClose: vi.fn(async () => true), keepSignInFresh: vi.fn(async () => undefined), bulkDeleteDocuments: vi.fn(async () => undefined), getWarranties: vi.fn(async () => []), getOverview: vi.fn() }
})
vi.mock('@/lib/auth', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/auth')>(), useAuth: () => ({ accountId: 'a1' }),
}))
const token = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`

const ready = (extra: Partial<Overview> = {}) => overviewFixture({ statuses: { d1: statusFixture('Ready') }, counts: { total: 1 }, ...extra })
const unconfirmed = attentionFixture('bill_unconfirmed', 'd1', 'October electricity bill', { amount_due: '123.47' })

const fallbackSummary = JSON.stringify({
  overview: 'EXAMPLE ENERGY electricity bill for October 2026',
  key_topics: [],
  specifications: [],
  safety_warnings: [],
  quick_facts: [],
})

function doc(overrides: Partial<Document> = {}): Document {
  return {
    id: 'd1',
    title: 'October electricity bill',
    brand: null,
    model: null,
    document_type: 'bill',
    category_id: null,
    raw_text: 'EXAMPLE ENERGY',
    summary: fallbackSummary,
    file_size: 2048,
    image_url: null,
    processing_status: 'complete',
    tags: [],
    created_at: '2026-11-11T10:00:00',
    ...overrides,
  } as Document
}

function renderDashboard(at = '/app/documents') {
  localStorage.setItem('docvault-analytics', 'hidden')
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>
        <MemoryRouter initialEntries={[at]}>
          <Dashboard />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  localStorage.setItem('token', token('a1'))
  vi.mocked(getDocuments).mockResolvedValue({ documents: [doc()], total: 1 })
  vi.mocked(getOverview).mockResolvedValue(ready())
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.clearAllMocks()
})

describe('Dashboard rows', () => {
  it('keeps the name on failed creation and reports failed folder drops without claiming success', async () => {
    const user = userEvent.setup()
    vi.mocked(createCategory).mockRejectedValueOnce(new Error('offline'))
    vi.mocked(moveToCategory).mockRejectedValueOnce(new Error('offline'))
    renderDashboard()
    const row = (await screen.findByText('October electricity bill')).closest('[draggable]')!
    await user.click(screen.getByText('Folders'))
    await user.click(screen.getByText('New Folder'))
    const name = screen.getByLabelText('Folder name')
    await user.type(name, 'Bills{Enter}')
    expect(await screen.findByText('Could not create folder. Try again.', { selector: 'p' })).toBeVisible()
    expect(name).toHaveValue('Bills')
    fireEvent.dragStart(row)
    fireEvent.drop(screen.getByText('All Documents'))
    expect(await screen.findByText('Could not move document. Try again.', { selector: 'p' })).toBeVisible()
    expect(screen.queryByText(/Moved to/)).toBeNull()
  })

  it.each(['grid', 'list'])('a row shows no summary text in %s view', async view => {
    localStorage.setItem('docvault-view', view)
    const { container } = renderDashboard()
    await screen.findByText('October electricity bill')
    expect(container.textContent).not.toContain('{"')
    expect(container.textContent).not.toContain('overview')
    expect(container.textContent).not.toContain('EXAMPLE ENERGY electricity bill')
  })

  it('a grid card shows the type once', async () => {
    localStorage.setItem('docvault-view', 'grid')
    renderDashboard()
    await screen.findByText('October electricity bill')
    expect(screen.getAllByText('bill')).toHaveLength(1)
  })

  it('has one h1, read out but not shown on phones where the top bar carries the title (plan PR 7 Revision 3)', async () => {
    renderDashboard()
    await screen.findByText('October electricity bill')
    expect(document.querySelectorAll('h1')).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1, name: 'Documents' })).toHaveClass('max-lg:sr-only', 'lg:text-3xl')
  })
})

describe('folders', () => {
  const TAKEN = 'You already have a folder with that name.'
  async function openFolders(documents: Document[] = [doc({ category_id: 'f1' })]) {
    vi.mocked(getCategories).mockResolvedValueOnce([{ id: 'f1', name: 'Energy' }, { id: 'f2', name: 'Old' }])
    vi.mocked(getDocuments).mockResolvedValue({ documents, total: documents.length })
    renderDashboard()
    const user = userEvent.setup()
    await screen.findByText('October electricity bill')
    await user.click(screen.getByText('Folders'))
    return user
  }
  const question = () => screen.findByRole('alertdialog')

  it.each([
    [0, 'f1', 'Delete the folder Energy?'],
    [1, 'f1', 'Delete the folder Energy? Its 1 document stays in your library.'],
    [2, 'f1', 'Delete the folder Energy? Its 2 documents stay in your library.'],
  ])('asks before deleting one with %i documents', async (count, _, text) => {
    const user = await openFolders([doc({ id: 'other' }), ...Array.from({ length: count }, (_, i) => doc({ id: 'in' + i, title: 'Bill ' + i, category_id: 'f1' }))])
    await user.click(screen.getByRole('button', { name: 'Delete folder Energy' }))
    expect(within(await question()).getByRole('heading')).toHaveTextContent(new RegExp('^' + text.replace(/[?.]/g, '\\$&') + '$'))
    await user.click(within(await question()).getByRole('button', { name: 'Cancel' }))
    expect(deleteCategory).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Delete folder Energy' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Delete folder Energy' }))
    await user.click(within(await question()).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete folder Energy' })).toBeNull())
    expect(document.querySelector('.toast-stack')).toBeEmptyDOMElement()
    expect(vi.mocked(deleteCategory).mock.calls).toEqual([['f1']])
    expect(screen.getAllByRole('listitem')).toHaveLength(count + 1)
  })

  it('shows two lines of a very long name at most, and keeps the whole of it to read out and on hover', async () => {
    const long = 'F'.repeat(100)
    onTestFinished(() => { vi.mocked(getCategories).mockReset().mockResolvedValue([]) })
    vi.mocked(getCategories).mockReset().mockResolvedValue([{ id: 'f1', name: long }])
    renderDashboard()
    await screen.findByText('October electricity bill')
    await userEvent.click(screen.getByText('Folders'))
    const folder = await screen.findByRole('button', { name: long })
    expect(folder).toHaveAttribute('title', long)
    expect(within(folder).getByText(long)).toHaveClass('line-clamp-2', 'min-w-0')
  })

  it('changes nothing and says so when the delete fails', async () => {
    vi.mocked(deleteCategory).mockRejectedValueOnce(new Error('offline'))
    const user = await openFolders()
    await user.click(screen.getByRole('button', { name: 'Delete folder Energy' }))
    await user.click(within(await question()).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Could not delete the folder. Try again.', { selector: 'p' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Delete folder Energy' })).toBeVisible()
  })

  it('says when a name is taken, and keeps what was typed', async () => {
    const taken = new ApiError(409, TAKEN, 'folder_exists')
    vi.mocked(renameCategory).mockRejectedValueOnce(taken).mockRejectedValueOnce(new ApiError(500, 'x'))
    vi.mocked(createCategory).mockRejectedValueOnce(taken)
    const user = await openFolders()
    await user.click(screen.getByRole('button', { name: 'Rename folder Energy' }))
    expect(screen.getByLabelText('Folder name')).toHaveAttribute('maxlength', '100')
    await user.clear(screen.getByLabelText('Folder name'))
    await user.type(screen.getByLabelText('Folder name'), 'old{Enter}')
    expect(await screen.findByText(TAKEN, { selector: 'p' })).toBeVisible()
    expect(screen.getByLabelText('Folder name')).toHaveValue('old')
    await user.type(screen.getByLabelText('Folder name'), '{Enter}')
    expect(await screen.findByText('Could not rename folder. Try again.', { selector: 'p' })).toBeVisible()
    await user.click(screen.getByText('New Folder'))
    expect(screen.getByPlaceholderText('Folder name...')).toHaveAttribute('maxlength', '100')
    await user.type(screen.getByPlaceholderText('Folder name...'), 'energy{Enter}')
    // It takes the place of the message about the rename.
    expect(await screen.findByText(TAKEN, { selector: 'p' })).toBeVisible()
    expect(screen.queryByText('Could not rename folder. Try again.', { selector: 'p' })).toBeNull()
    expect(screen.getByPlaceholderText('Folder name...')).toHaveValue('energy')
  })
})

describe('Documents motion (plan PR 7, Revision 2)', () => {
  const media = window.matchMedia
  beforeEach(() => {
    window.matchMedia = vi.fn((query: string) => ({ matches: ['(min-width: 48rem)', '(min-width: 64rem)'].includes(query), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
  })
  afterEach(() => { window.matchMedia = media })

  it('reserves the count while loading and hides attention even when the overview arrives first', async () => {
    vi.mocked(getDocuments).mockImplementation(() => new Promise(() => {}))
    vi.mocked(getOverview).mockResolvedValue(ready({ attention: [unconfirmed] }))
    renderDashboard()
    await waitFor(() => expect(getOverview).toHaveBeenCalled())
    expect(document.querySelector('header .skeleton')).toBeInTheDocument()
    expect(screen.queryByText(/0 documents/)).toBeNull()
    expect(screen.queryByRole('link', { name: /your yes/ })).toBeNull()
  })

  it('shows row-shaped skeletons while the list loads, keeping the status for screen readers', () => {
    vi.mocked(getDocuments).mockImplementation(() => new Promise(() => {}))
    renderDashboard()
    expect(screen.getByText('Loading your files...').closest('[role="status"]')).toBeVisible()
    expect(document.querySelectorAll('.skeleton').length).toBeGreaterThanOrEqual(3)
  })

  it('fades the rows up on the first load and not when a background refetch adds one', async () => {
    localStorage.setItem('docvault-view', 'list')
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    clientRender(client)
    const first = (await screen.findByText('October electricity bill')).closest('tr, li')!
    expect(first.tagName).toBe('TR')
    expect(first).toHaveClass('list-enter')
    vi.mocked(getDocuments).mockResolvedValue({ documents: [doc({ id: 'd2', title: 'November gas bill' }), doc()], total: 2 })
    await client.invalidateQueries({ queryKey: ['documents'] })
    const added = (await screen.findByText('November gas bill')).closest('tr, li')!
    expect(added).not.toHaveClass('list-enter')
  })
})

describe('renaming a document', () => {
  it('shows the API message when the title is rejected', async () => {
    localStorage.setItem('docvault-view', 'grid')
    vi.mocked(renameDocument).mockRejectedValue(new Error('Title cannot be blank.'))
    renderDashboard()
    await userEvent.dblClick(await screen.findByText('October electricity bill'))
    const input = screen.getByDisplayValue('October electricity bill')
    await userEvent.clear(input)
    await userEvent.type(input, ' x ')
    await userEvent.keyboard('{Enter}')

    await waitFor(() => expect(screen.getByText('Title cannot be blank.', { selector: 'p' })).toBeInTheDocument())
    expect(screen.queryByText('Document renamed')).not.toBeInTheDocument()
  })

  it('announces a rename through the toast, as the page has no line of its own for it', async () => {
    localStorage.setItem('docvault-view', 'grid')
    vi.mocked(renameDocument).mockResolvedValue(doc({ title: 'Renamed' }))
    renderDashboard()
    await userEvent.dblClick(await screen.findByText('October electricity bill'))
    const input = screen.getByDisplayValue('October electricity bill')
    expect(input).toHaveAttribute('maxlength', '255')
    await userEvent.clear(input)
    await userEvent.type(input, 'Renamed{Enter}')
    await waitFor(() => expect(document.querySelector('div.sr-only[role="status"]')).toHaveTextContent(/^Document renamed$/))
    expect(document.querySelector('div.sr-only[role="alert"]')).toBeEmptyDOMElement()
  })

  it('says so when the new title is blank, without calling the API', async () => {
    localStorage.setItem('docvault-view', 'grid')
    renderDashboard()
    await userEvent.dblClick(await screen.findByText('October electricity bill'))
    const input = screen.getByDisplayValue('October electricity bill')
    await userEvent.clear(input)
    await userEvent.type(input, '   ')
    await userEvent.keyboard('{Enter}')

    await waitFor(() => expect(screen.getByText('Title cannot be blank.', { selector: 'p' })).toBeInTheDocument())
    expect(renameDocument).not.toHaveBeenCalled()
  })
})

describe('finding and reviewing household documents', () => {
  it('searches titles and retrieved text, marks matches and clears an empty result', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.startsWith('(min-width:'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    }))
    onTestFinished(() => { vi.unstubAllGlobals() })
    const documents = Array.from({length:12}, (_, i) => doc({id:String(i), title:i === 1 ? 'October 2026.pdf' : 'Record ' + i, raw_text:null}))
    vi.mocked(getDocuments).mockResolvedValue({documents,total:12})
    vi.mocked(searchDocuments).mockImplementation(async q => ({results:q === 'october' ? [{document_id:'3',document_title:'Record 3',chunk_text:'Read in October',similarity:.95}] : []}))
    renderDashboard()
    const input = await screen.findByPlaceholderText("Search by name or by what's on the page")
    await userEvent.type(input, 'october')
    expect(await screen.findByText('2 of 12 documents')).toBeVisible()
    expect(screen.getByTitle('October 2026.pdf')).toBeVisible()
    await userEvent.clear(input)
    await userEvent.type(input,'zzzz')
    expect(await screen.findByText(/No documents match/)).toBeVisible()
    await userEvent.click(screen.getByRole('button',{name:'Clear search'}))
    expect(input).toHaveValue('')
  })

  it('reports the filtered count alongside the whole vault attention count', async () => {
    const documents = Array.from({ length: 12 }, (_, i) => doc({ id: String(i), document_type: i < 2 ? 'Receipt' : 'Bill' }))
    vi.mocked(getDocuments).mockResolvedValue({ documents, total: 12 })
    vi.mocked(getOverview).mockResolvedValue(ready({ attention: [unconfirmed] }))
    renderDashboard('/app/documents?type=Receipt')
    expect(await screen.findByText('2 of 12 documents')).toBeVisible()
    expect(await screen.findByRole('link', { name: '1 needs your yes' })).toHaveAttribute('href', '/app')
  })
  it('offers an upload in an empty collection', async () => {
    vi.mocked(getDocuments).mockResolvedValue({documents:[],total:0})
    renderDashboard()
    expect(await screen.findByRole('button',{name:'Upload a bill'})).toBeVisible()
  })
})

describe('Dashboard search field', () => {
  it('keeps the spaces typed in a multi-word search, even after a pause', async () => {
    const user = userEvent.setup()
    renderDashboard()
    await screen.findByText('October electricity bill')
    const field = screen.getByRole('textbox', { name: 'Search documents' })
    await user.type(field, 'when does ')
    await new Promise(resolve => setTimeout(resolve, 450))
    expect(field).toHaveValue('when does ')
    await user.type(field, 'the tenancy end')
    expect(field).toHaveValue('when does the tenancy end')
    await waitFor(() => expect(searchDocuments).toHaveBeenCalledWith('when does the tenancy end'))
  })
})

function clientRender(client: QueryClient) {
  localStorage.setItem('docvault-analytics', 'hidden')
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/app/documents']}>
          <Dashboard />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
}

describe('statuses and attention come from the overview (acceptance check 3)', () => {
  it('shows a bill needing confirmation only in its row, with no per-document request', async () => {
    localStorage.setItem('docvault-view', 'list')
    const fetches = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in tests'))
    vi.mocked(getOverview).mockResolvedValue(ready({ attention: [unconfirmed], statuses: { d1: statusFixture('Needs confirming', 'attention') } }))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const first = clientRender(client)
    const row = await screen.findByRole('listitem')
    expect(await within(row).findByText('Needs confirming')).toBeVisible()
    expect(screen.getAllByText('October electricity bill')).toHaveLength(1)
    first.unmount()
    clientRender(client)
    await screen.findAllByText('October electricity bill')
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(getDocument).not.toHaveBeenCalled()
    expect(fetches.mock.calls.map(call => String(call[0])).filter(url => /\/documents\/[^/?]+$/.test(url))).toEqual([])
    fetches.mockRestore()
  })

  it('links to all four items on the Overview without repeating them', async () => {
    vi.mocked(getOverview).mockResolvedValue(ready({ attention: [
      attentionFixture('reminder_pending', 'b2', 'November gas bill'),
      unconfirmed,
      attentionFixture('split_stale', 'b3', 'Water bill'),
      attentionFixture('processing_failed', 'x1', 'Blurry scan'),
    ] }))
    renderDashboard()
    expect(await screen.findByRole('link', { name: '4 need your yes' })).toHaveAttribute('href', '/app')
    expect(screen.queryByText('November gas bill')).toBeNull()
    expect(screen.queryByText('Blurry scan')).toBeNull()
  })

  it('hides attention when the list fails', async () => {
    vi.mocked(getDocuments).mockRejectedValueOnce(new Error('offline'))
    vi.mocked(getOverview).mockResolvedValue(ready({ attention: [unconfirmed] }))
    renderDashboard()
    await screen.findByRole('alert')
    expect(screen.queryByText(/0 documents/)).toBeNull()
    expect(screen.queryByRole('link', { name: /your yes/ })).toBeNull()
  })

  it('hides attention when the overview fails', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.mocked(getOverview).mockResolvedValueOnce(ready({ attention: [unconfirmed] }))
    clientRender(client)
    expect(await screen.findByRole('link', { name: '1 needs your yes' })).toBeVisible()
    vi.mocked(getOverview).mockRejectedValueOnce(new Error('network'))
    await client.invalidateQueries({ queryKey: ['overview'] })
    await waitFor(() => expect(screen.queryByRole('link', { name: /your yes/ })).toBeNull())
    expect(screen.getByText('Ready')).toBeVisible()
  })

  it('distinguishes an unavailable status from a pending overview', async () => {
    let fail!: (reason: Error) => void
    vi.mocked(getOverview).mockImplementationOnce(() => new Promise((_, reject) => { fail = reject }))
    renderDashboard()
    expect(await screen.findByText('Checking status')).toBeVisible()
    fail(new Error('network'))
    expect(await screen.findByText('Status unavailable')).toBeVisible()
    expect(screen.queryByText('Checking status')).toBeNull()
  })
})

describe('an upload turning into a document in the list (R7)', () => {
  it('goes from "Reading the text" to "Needs confirming" and announces it, with no animation class', async () => {
    localStorage.setItem('docvault-view', 'list')
    vi.mocked(getDocuments).mockResolvedValueOnce({ documents: [doc({ processing_status: 'processing' })], total: 1 })
    vi.mocked(getOverview).mockResolvedValueOnce(ready({ statuses: { d1: statusFixture('Reading the text') }, processing: 1 }))
    vi.mocked(getOverview).mockResolvedValue(ready({ attention: [unconfirmed], statuses: { d1: statusFixture('Needs confirming', 'attention') } }))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = clientRender(client)
    expect(await screen.findByText('Reading the text')).toBeInTheDocument()

    vi.mocked(getDocuments).mockResolvedValue({ documents: [doc({ processing_status: 'complete' })], total: 1 })
    await client.invalidateQueries({ queryKey: ['documents'] })

    await waitFor(() => expect(screen.getAllByText('Needs confirming').length).toBeGreaterThan(0))
    expect(screen.queryByText('Reading the text')).not.toBeInTheDocument()
    await waitFor(() => expect(container.querySelector('[aria-live="polite"]')).toHaveTextContent('October electricity bill is ready to review.'))
    const row = screen.getAllByRole('listitem').find(item => item.textContent?.includes('October electricity bill'))!
    expect(row.className).not.toMatch(/animate-|row-ready|row-sweep/)
  })

  it('says "No text found" for a file with nothing to read, in the row, the filter and the announcement', async () => {
    localStorage.setItem('docvault-view', 'list')
    vi.mocked(getDocuments).mockResolvedValueOnce({ documents: [doc({ processing_status: 'processing', raw_text: null })], total: 1 })
    vi.mocked(getDocuments).mockResolvedValue({ documents: [doc({ raw_text: null, has_text: false })], total: 1 })
    vi.mocked(getOverview).mockResolvedValue(ready({ statuses: { d1: statusFixture('No text found') } }))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = clientRender(client)
    await screen.findByText('Reading the text')
    await client.invalidateQueries({ queryKey: ['documents'] })
    expect(await within(await screen.findByRole('listitem')).findByText('No text found')).toBeVisible()
    await waitFor(() => expect(container.querySelector('[aria-live="polite"]')).toHaveTextContent('October electricity bill: No text found'))
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Filter by status' }))
    expect(screen.getByRole('menuitemcheckbox', { name: /No text found/ })).toBeVisible()
  })

  it('shows "Could not read this file" for a failed upload', async () => {
    vi.mocked(getDocuments).mockResolvedValue({ documents: [doc({ processing_status: 'failed' })], total: 1 })
    renderDashboard()
    expect((await screen.findAllByText('Could not read this file')).length).toBeGreaterThan(0)
  })

  it('shows the conflict and refetches the list and attention count when a read is in progress', async () => {
    const message = 'This document is already being read.'
    vi.mocked(retryDocumentProcessing).mockRejectedValueOnce(new ApiError(409, message, 'already_processing'))
    vi.mocked(getOverview).mockResolvedValueOnce(ready({
      attention: [attentionFixture('processing_failed', 'd1', doc().title)],
    }))
    vi.mocked(getDocuments)
      .mockResolvedValueOnce({ documents: [doc({ processing_status: 'failed' })], total: 1 })
      .mockResolvedValue({ documents: [doc({ processing_status: 'pending' })], total: 1 })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    client.setQueryData(['document', 'd1'], doc({ processing_status: 'failed' }))
    clientRender(client)
    const attention = await screen.findByRole('link', { name: '1 needs your yes' })
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(retryDocumentProcessing).toHaveBeenCalledWith('d1')
    expect(await screen.findByText(message, { selector: 'p' })).toBeVisible()
    expect(await screen.findByText('Reading the text')).toBeVisible()
    await waitFor(() => expect(attention).not.toBeInTheDocument())
    expect(getOverview).toHaveBeenCalledTimes(2)
    expect(getDocuments).toHaveBeenCalledTimes(2)
    expect(client.getQueryState(['document', 'd1'])?.isInvalidated).toBe(true)
  })
})

describe('the page head (plan 0R-4, R13)', () => {
  it('has the title and counts on the left and Upload alone on the right (Ask moved to the menu)', async () => {
    renderDashboard()
    const heading = await screen.findByRole('heading', { level: 1, name: 'Documents' })
    expect(await screen.findByText('1 document · 0 folders')).toBeVisible()
    const head = heading.closest('header')!
    const buttons = Array.from(head.querySelectorAll('button')).map(button => button.textContent?.trim())
    expect(buttons).toEqual(['Upload'])
  })

  it('has no select for the document type any more', async () => {
    renderDashboard()
    await screen.findByText('October electricity bill')
    expect(screen.queryByRole('combobox', { name: 'Document type' })).not.toBeInTheDocument()
  })
})

describe('deleting selected documents', () => {
  async function selectBoth() {
    const documents = [doc(), doc({ id: 'd2', title: 'Kettle receipt', document_type: 'Receipt' })]
    vi.mocked(getDocuments).mockResolvedValue({ documents, total: 2 })
    renderDashboard()
    const user = userEvent.setup()
    for (const row of documents) await user.click(await screen.findByRole('checkbox', { name: 'Select ' + row.title }))
    return user
  }

  it('deletes nothing when the owner signs out and in again with the question open', async () => {
    const user = await selectBoth()
    await user.click(screen.getByRole('button', { name: 'Delete selected' }))
    const ask = await screen.findByRole('alertdialog')
    endSession()
    await user.click(within(ask).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await act(() => new Promise(resolve => setTimeout(resolve, 20)))
    expect(bulkDeleteDocuments).not.toHaveBeenCalled()
  })

  it('cancels without deleting anything', async () => {
    const user = await selectBoth()
    await user.click(screen.getByRole('button', { name: 'Delete selected' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 2 documents? This cannot be undone.' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(bulkDeleteDocuments).not.toHaveBeenCalled()
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2)
  })

  it('excludes a hidden selection from the count, request and local removal', async () => {
    const user = await selectBoth()
    await user.click(screen.getByRole('button', { name: 'Filter by type' }))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: /Receipt/ }))
    await user.keyboard('{Escape}')
    expect(screen.getByText('1 selected')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Delete selected' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 1 document? This cannot be undone.' })
    // Keep the post-delete refresh pending so the assertions check local removal.
    vi.mocked(getDocuments).mockImplementation(() => new Promise(() => {}))
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(bulkDeleteDocuments).toHaveBeenCalledWith(['d2'])
    await user.click(await screen.findByRole('button', { name: 'Clear search' }))
    expect(screen.getByText('October electricity bill')).toBeVisible()
    expect(screen.queryByText('Kettle receipt')).toBeNull()
  })

  it('does not delete if a pending search hides a row during confirmation', async () => {
    const user = await selectBoth()
    fireEvent.change(screen.getByRole('textbox', { name: 'Search documents' }), { target: { value: 'Kettle' } })
    await user.click(screen.getByRole('button', { name: 'Delete selected' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete 2 documents? This cannot be undone.' })
    await screen.findByText('1 of 2 documents')
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('The list changed. Check your selection and try again.', { selector: 'p' })).toBeVisible()
    expect(bulkDeleteDocuments).not.toHaveBeenCalled()
  })

  it('ignores a late list response after a successful delete', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    clientRender(client)
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select October electricity bill' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete selected' }))
    let respond!: (result: Awaited<ReturnType<typeof getDocuments>>) => void
    vi.mocked(getDocuments).mockImplementationOnce(() => new Promise(resolve => { respond = resolve }))
    const refresh = client.invalidateQueries({ queryKey: ['documents'] })
    vi.mocked(getDocuments).mockResolvedValue({ documents: [], total: 0 })
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('1 document deleted', { selector: 'p' })).toBeVisible()
    respond({ documents: [doc()], total: 1 })
    await refresh
    expect(client.getQueryData(['documents'])).toEqual([])
    expect(screen.queryByText('October electricity bill')).toBeNull()
  })

  it('replaces an in-flight refresh after deleting so a new upload appears', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    clientRender(client)
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select October electricity bill' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete selected' }))
    vi.mocked(getDocuments).mockImplementationOnce(() => new Promise(() => {}))
    const interrupted = client.invalidateQueries({ queryKey: ['documents'] })
    expect(getDocuments).toHaveBeenCalledTimes(2)
    const upload = doc({ id: 'd2', title: 'New upload' })
    vi.mocked(getDocuments).mockResolvedValue({ documents: [upload], total: 1 })

    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    await interrupted
    expect(await screen.findByText('New upload')).toBeVisible()
    expect(getDocuments).toHaveBeenCalledTimes(3)
    expect(screen.queryByText('October electricity bill')).toBeNull()
  })

  it('finishes the bulk refresh while away so a quick return shows the new upload', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })
    const view = clientRender(client)
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select October electricity bill' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete selected' }))
    let finish!: () => void
    vi.mocked(getDocuments).mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ documents: [doc({ id: 'new', title: 'New upload' })], total: 1 })
    }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('1 document deleted', { selector: 'p' })).toBeVisible()
    view.unmount()
    finish()
    await waitFor(() => expect(client.isFetching()).toBe(0))
    clientRender(client)
    expect(await screen.findByText('New upload')).toBeVisible()
    expect(getDocuments).toHaveBeenCalledTimes(2)
  })

  it('says when some could not be deleted, and shows which are left', async () => {
    const user = await selectBoth()
    const message = "Some documents couldn't be deleted. Try again."
    vi.mocked(bulkDeleteDocuments).mockRejectedValueOnce(new ApiError(503, message, 'delete_incomplete'))
    vi.mocked(getDocuments).mockResolvedValue({ documents: [doc({ id: 'd2', title: 'Kettle receipt', document_type: 'Receipt' })], total: 1 })
    await user.click(screen.getByRole('button', { name: 'Delete selected' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText(message, { selector: 'p' })).toBeVisible()
    await waitFor(() => expect(screen.queryByText('October electricity bill')).toBeNull())
    expect(screen.getByText('1 selected')).toBeVisible()
  })

  it('keeps both rows selected when the delete fails', async () => {
    const user = await selectBoth()
    vi.mocked(bulkDeleteDocuments).mockRejectedValueOnce(new Error('Storage error'))
    await user.click(screen.getByRole('button', { name: 'Delete selected' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Could not delete the documents. Try again.', { selector: 'p' })).toBeVisible()
    expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(2)
    expect(screen.getByText('2 selected')).toBeVisible()
  })
})

describe('row deletion during list refreshes', () => {
  const bill = doc()
  const receipt = doc({ id: 'd2', title: 'Kettle receipt' })
  const advance = (ms = 10) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  const rows = () => screen.queryAllByRole('checkbox').map(box => box.getAttribute('aria-label'))

  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  async function openList(second = receipt) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.mocked(getDocuments).mockResolvedValue({ documents: [bill, second], total: 2 })
    const view = clientRender(client)
    await advance()
    async function remove(row: Document) {
      fireEvent.keyDown(screen.getByRole('button', { name: 'Actions for ' + row.title }), { key: 'Enter' })
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
      await advance()
    }
    return { client, remove, view }
  }

  it('ends Undo at five seconds even while the delete is still in flight', async () => {
    const { remove } = await openList()
    vi.mocked(deleteDocument).mockImplementationOnce(() => new Promise(() => {}))
    await remove(bill)
    await advance(4989) // remove already advanced 10 ms
    expect(deleteDocument).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible()
    await advance(1)
    expect(deleteDocument).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it.each([new ApiError(500, 'refused'), new TypeError('offline')])('restores only the latest row on %s', async error => {
    const { client, remove } = await openList()
    await remove(bill)
    const updated = [doc({ title: 'New title' }), { ...receipt, is_favourite: true }]
    vi.mocked(getDocuments).mockResolvedValueOnce({ documents: updated, total: 2 })
    await client.invalidateQueries({ queryKey: ['documents'] })
    vi.mocked(getDocuments).mockImplementationOnce(() => new Promise(() => {}))
    vi.mocked(deleteDocument).mockRejectedValueOnce(error)
    await advance(5000)
    expect(screen.getByText('Failed to delete document', { selector: 'p' })).toBeVisible()
    expect(client.getQueryData(['documents'])).toEqual([updated[1], updated[0]])
    expect(getDocuments).toHaveBeenCalledTimes(3)
  })

  it('reports a 404 and refreshes without restoring either pending row', async () => {
    const { client, remove } = await openList()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    await remove(bill)
    await advance(1000)
    await remove(receipt)
    vi.mocked(deleteDocument).mockRejectedValueOnce(new ApiError(404, 'gone'))
    await advance(4000)
    for (const queryKey of [['overview'], ['warranties'], ['document', bill.id], ['document-search']]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey })
    }
    expect(screen.getByText('This document has already been deleted.', { selector: 'p' })).toBeVisible()
    expect(getDocuments).toHaveBeenCalledTimes(2)
    expect(rows()).toEqual([])
    expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible()
  })

  it.each(['logout', 'switch'])('does not send a delayed delete after %s', async change => {
    const { client, remove, view } = await openList()
    await remove(bill)
    view.unmount()
    if (change === 'logout') client.clear()
    else localStorage.setItem('token', token('a2'))
    await advance(5000)
    expect(deleteDocument).not.toHaveBeenCalled()
  })

  describe('when the page is closed or reloaded', () => {
    const close = () => act(async () => { window.dispatchEvent(new Event('pagehide')) })

    it('sends every delete still waiting, in one request, and none of them again', async () => {
      const { remove } = await openList()
      await remove(bill)
      await advance(1000)
      await remove(receipt)
      await close()
      expect(vi.mocked(sendDeletesOnClose).mock.calls.map(([ids]) => [...ids].sort())).toEqual([[bill.id, receipt.id]])
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
      // A page the browser kept can carry on, and can be closed again.
      await close()
      await advance(5000)
      expect(sendDeletesOnClose).toHaveBeenCalledTimes(1)
      expect(deleteDocument).not.toHaveBeenCalled()
    })

    it('sends a delete made before the owner moved to another page', async () => {
      const { remove, view } = await openList()
      await remove(bill)
      view.unmount()
      await close()
      expect(sendDeletesOnClose).toHaveBeenCalledWith([bill.id])
    })

    it('sends nothing that was undone', async () => {
      const { remove } = await openList()
      await remove(bill)
      await advance(4000)
      await remove(receipt)
      fireEvent.click(screen.getAllByRole('button', { name: 'Undo' })[0])
      await close()
      expect(vi.mocked(sendDeletesOnClose).mock.calls).toEqual([[[receipt.id]]])
      expect(rows()).toEqual(['Select ' + bill.title])
      await advance(5000)
      expect(deleteDocument).not.toHaveBeenCalled()
    })

    it('sends nothing when nothing waits, or when the delete has already gone', async () => {
      const { remove } = await openList()
      await close()
      vi.mocked(deleteDocument).mockImplementationOnce(() => new Promise(() => {}))
      await remove(bill)
      await advance(5000)
      expect(deleteDocument).toHaveBeenCalledOnce()
      await close()
      expect(sendDeletesOnClose).not.toHaveBeenCalled()
    })

    it.each(['logout', 'switch', 'the same person signs in again'])('sends nothing after %s', async change => {
      const { client, remove } = await openList()
      await remove(bill)
      endSession()
      if (change === 'logout') { client.clear(); localStorage.removeItem('token') }
      else localStorage.setItem('token', token(change === 'switch' ? 'a2' : 'a1'))
      await close()
      await advance(5000)
      expect(sendDeletesOnClose).not.toHaveBeenCalled()
      expect(deleteDocument).not.toHaveBeenCalled()
    })

    it.each([
      ['refused', async () => false],
      ['cut off', async () => { throw new TypeError('offline') }],
    ])('shows the document again if the owner comes back and the delete was %s', async (_, outcome) => {
      const { remove } = await openList()
      await remove(bill)
      vi.mocked(sendDeletesOnClose).mockImplementationOnce(outcome)
      await close()
      await advance()
      expect(rows()).toEqual(['Select ' + bill.title, 'Select ' + receipt.title])
    })

    it('carries on without Undo when the browser kept the page and the owner comes back', async () => {
      const { remove } = await openList()
      await remove(bill)
      let answer!: (deleted: boolean) => void
      vi.mocked(sendDeletesOnClose).mockImplementationOnce(() => new Promise(resolve => { answer = resolve }))
      act(() => { window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })) })
      act(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })) })
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
      expect(rows()).toEqual(['Select ' + receipt.title])
      // The answer comes only now, and a list read before it must not bring the row back.
      vi.mocked(getDocuments).mockResolvedValue({ documents: [receipt], total: 1 })
      await act(async () => { answer(true) })
      await advance(5000)
      expect(rows()).toEqual(['Select ' + receipt.title])
      expect(deleteDocument).not.toHaveBeenCalled()
      // The page works as before: another delete waits, and can be undone.
      await remove(receipt)
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
      expect(rows()).toEqual(['Select ' + receipt.title])
    })

    it('renews a sign-in that is about to end when the delete starts, as a closing page cannot', async () => {
      const { remove } = await openList()
      await remove(bill)
      expect(keepSignInFresh).toHaveBeenCalledOnce()
    })
  })

  it('does not refill a cleared cache from Undo', async () => {
    const { client, remove } = await openList()
    await remove(bill)
    client.clear()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(client.getQueryData(['documents'])).toBeUndefined()
  })

  it('ignores a refusal after logout without recreating the list', async () => {
    const { client, remove } = await openList()
    let fail!: (error: Error) => void
    vi.mocked(deleteDocument).mockImplementationOnce(() => new Promise((_, reject) => { fail = reject }))
    await remove(bill)
    await advance(5000)
    client.clear()
    localStorage.removeItem('token')
    fail(new Error('offline'))
    await advance()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(screen.queryByText('Failed to delete document')).toBeNull()
    expect(client.getQueryData(['documents'])).toBeUndefined()
  })

  it('invalidates list, detail and search on success after leaving Documents', async () => {
    const { client, remove, view } = await openList()
    client.setQueryData(['document', bill.id], bill)
    client.setQueryData(['document-search', 'bill'], { results: [{ document_id: bill.id }] })
    await remove(bill)
    view.unmount()
    await advance(5000)
    for (const key of [['documents'], ['document', bill.id], ['document-search', 'bill']]) {
      expect(client.getQueryState(key)?.isInvalidated).toBe(true)
    }
  })

  async function removeBillThenBulkDeleteReceipt() {
    const { client, remove } = await openList()
    await remove(bill)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Kettle receipt' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete selected' }))
    const updated = doc({ title: 'Updated bill' })
    vi.mocked(getDocuments).mockResolvedValue({ documents: [updated], total: 1 })
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    await advance()
    expect(bulkDeleteDocuments).toHaveBeenCalledWith([receipt.id])
    expect(getDocuments).toHaveBeenCalledTimes(2)
    expect(deleteDocument).not.toHaveBeenCalled()
    return { client, updated }
  }

  it('keeps the bill hidden through bulk refresh and a response arriving after deletion', async () => {
    const { client, updated } = await removeBillThenBulkDeleteReceipt()
    expect.soft(rows()).toEqual([])
    let respond!: () => void
    vi.mocked(getDocuments).mockImplementationOnce(() => new Promise(resolve => {
      respond = () => resolve({ documents: [updated], total: 1 })
    }))
    const late = client.invalidateQueries({ queryKey: ['documents'] })
    await advance(5000)
    expect(deleteDocument).toHaveBeenCalledWith(bill.id)
    expect.soft(rows()).toEqual([])
    respond()
    await late
    await advance()
    expect(rows()).toEqual([])
  })

  it('ignores a cancelled response when restoring the latest copy on Undo', async () => {
    const { client, remove } = await openList()
    await remove(bill)
    let finish!: () => void
    vi.mocked(getDocuments).mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ documents: [bill], total: 1 })
    }))
    const old = client.invalidateQueries({ queryKey: ['documents'] })
    vi.mocked(getDocuments).mockResolvedValueOnce({ documents: [doc({ title: 'Updated bill' })], total: 1 })
    await client.invalidateQueries({ queryKey: ['documents'] })
    finish()
    await old
    await advance(4989)
    expect(screen.getByText('Deleting "October electricity bill"', { selector: 'p' })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await advance()
    expect(rows()).toEqual(['Select Updated bill'])
    expect(deleteDocument).not.toHaveBeenCalled()
  })

  it('restores exactly the refreshed bill on Undo after the bulk delete', async () => {
    const { client, updated } = await removeBillThenBulkDeleteReceipt()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await advance(5000)
    expect(rows()).toEqual(['Select Updated bill'])
    expect(client.getQueryData(['documents'])).toEqual([updated])
    expect(deleteDocument).not.toHaveBeenCalled()
  })

  it('keeps a bill out of a poll started before its row was deleted', async () => {
    const { remove } = await openList(doc({ ...receipt, processing_status: 'processing' }))
    let respond!: () => void
    vi.mocked(getDocuments).mockImplementationOnce(() => new Promise(resolve => {
      respond = () => resolve({ documents: [bill, receipt], total: 2 })
    }))
    await advance(3000)
    expect(getDocuments).toHaveBeenCalledTimes(2)
    await remove(bill)
    respond()
    await advance()
    expect(rows()).toEqual(['Select Kettle receipt'])
    expect(screen.queryByText('Reading the text')).toBeNull()
    expect(deleteDocument).not.toHaveBeenCalled()
  })

  it('restores only the chosen row when two deletes are pending', async () => {
    const { client, remove } = await openList()
    await remove(bill)
    await remove(receipt)
    await client.invalidateQueries({ queryKey: ['documents'] })
    await advance()
    const toast = screen.getByText('Deleting "Kettle receipt"', { selector: 'p' }).parentElement!
    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }))
    await advance()
    expect(rows()).toEqual(['Select Kettle receipt'])
    await advance(5000)
    expect(deleteDocument).toHaveBeenCalledTimes(1)
    expect(deleteDocument).toHaveBeenCalledWith(bill.id)
  })
})

describe('a warranty row follows its document', () => {
  const warrantiesRefreshed = (invalidate: ReturnType<typeof vi.spyOn>) =>
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['warranties'] })

  it('is refreshed after a delete, once the delay for Undo has passed', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    clientRender(client)
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for October electricity bill' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))

    await waitFor(() => expect(deleteDocument).toHaveBeenCalledWith('d1'), { timeout: 8000 })

    await waitFor(() => warrantiesRefreshed(invalidate))
  }, 15_000)

  it('is not refreshed when the delete is undone, because nothing was deleted', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    clientRender(client)
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for October electricity bill' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    expect(document.querySelector('div.sr-only[role="status"]')).toHaveTextContent('Deleting "October electricity bill"')
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(await screen.findByRole('button', { name: 'Actions for October electricity bill' })).toBeVisible()

    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['warranties'] })
  })

  it('is refreshed after a bulk delete', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    clientRender(client)
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select October electricity bill' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete selected' }))

    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(bulkDeleteDocuments).toHaveBeenCalledWith(['d1']))

    await waitFor(() => warrantiesRefreshed(invalidate))
  })

  it('is refreshed after a rename', async () => {
    localStorage.setItem('docvault-view', 'grid')
    vi.mocked(renameDocument).mockResolvedValue(doc({ title: 'Renamed' }))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    clientRender(client)
    await userEvent.dblClick(await screen.findByText('October electricity bill'))
    const input = screen.getByDisplayValue('October electricity bill')
    await userEvent.clear(input)
    await userEvent.type(input, 'Renamed')
    await userEvent.keyboard('{Enter}')

    await waitFor(() => expect(renameDocument).toHaveBeenCalledWith('d1', 'Renamed'))

    await waitFor(() => warrantiesRefreshed(invalidate))
  })
})

describe('warranties in the attention count', () => {
  const ending = (id: string, title: string, date: string) => attentionFixture('warranty_ending', 'wd-' + id, title, { date })

  it('counts warranties together with bills without fetching them separately', async () => {
    vi.mocked(getOverview).mockResolvedValue(ready({ attention: [unconfirmed, ending('fridge', 'Fridge', '2026-11-12'), ending('washer', 'Washing machine', '2026-11-25')] }))
    renderDashboard()

    expect(await screen.findByRole('link', { name: '3 need your yes' })).toHaveAttribute('href', '/app')
    expect(screen.queryByText('Fridge')).toBeNull()
    expect(getWarranties).not.toHaveBeenCalled()
  })

  it('does not say nothing needs attention when only a warranty does', async () => {
    vi.mocked(getOverview).mockResolvedValue(ready({ attention: [ending('kettle', 'Kettle', '2026-11-20')] }))
    renderDashboard()

    expect(await screen.findByRole('link', { name: '1 needs your yes' })).toHaveAttribute('href', '/app')
    expect(screen.queryByText('Nothing needs your attention.')).not.toBeInTheDocument()
  })

  it('does not offer warranty rows as Status filter options', async () => {
    vi.mocked(getOverview).mockResolvedValue(ready({ attention: [ending('kettle', 'Kettle', '2026-11-20')] }))
    renderDashboard()
    await screen.findByRole('link', { name: '1 needs your yes' })

    await userEvent.click(screen.getByRole('button', { name: /^Filter by status/ }))

    const options = screen.getAllByRole('menuitemcheckbox').map(option => option.textContent ?? '')
    expect(options.length).toBeGreaterThan(0)
    expect(options.some(option => /warrant/i.test(option))).toBe(false)
  })

  it('omits the link at zero', async () => {
    renderDashboard()

    await screen.findByText('Ready')
    expect(screen.queryByRole('link', { name: /your yes/ })).toBeNull()
  })
})

describe('Documents after the Overview became home', () => {
  it('has no Ask button and keeps Upload', async () => {
    renderDashboard()
    await screen.findByText('October electricity bill')
    expect(screen.queryByRole('button', { name: 'Ask' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload' })).toBeInTheDocument()
  })

  it('opens /app/documents?type=Bill with the Bill type selected, from the Vault index', async () => {
    vi.mocked(getDocuments).mockResolvedValue({ documents: [doc({ id: 'b', title: 'Linkline bill', document_type: 'Bill' }), doc({ id: 'r', title: 'Kettle receipt', document_type: 'Receipt' })], total: 2 })
    renderDashboard('/app/documents?type=Bill')
    expect(await screen.findByText('Linkline bill')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Filter by type: Bill' })).toBeInTheDocument()
    expect(screen.queryByText('Kettle receipt')).not.toBeInTheDocument()
  })

  it('shows an older label under the kind the Vault index counts it as', async () => {
    vi.mocked(getDocuments).mockResolvedValue({ documents: [
      doc({ id: 'r', title: 'Kettle receipt', document_type: 'Receipt' }),
      doc({ id: 's', title: 'Laptop receipt', document_type: 'Sales Receipt' }),
      doc({ id: 'b', title: 'Linkline bill', document_type: 'Bill' }),
      doc({ id: 'm', title: 'Drill booklet', document_type: 'User Manual' }),
    ], total: 4 })
    renderDashboard('/app/documents?type=Receipt')
    expect(await screen.findByText('Laptop receipt')).toBeInTheDocument()
    expect(screen.getByText('Kettle receipt')).toBeInTheDocument()
    expect(screen.queryByText('Linkline bill')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Filter by type: Receipt' }))
    expect(screen.getAllByRole('menuitemcheckbox').map(option => option.textContent)).toEqual(['Bill1', 'Receipt2', 'User Manual1'])
  })

  it('leaves Check now and attention items on the Overview', async () => {
    renderDashboard()
    await screen.findByText('Ready')
    expect(screen.queryByRole('heading', { name: 'Needs attention' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Check now' })).not.toBeInTheDocument()
  })

  it('ignores a type that is not one of the seven kinds', async () => {
    renderDashboard('/app/documents?type=Nonsense')
    await screen.findByText('October electricity bill')
    expect(screen.getByRole('button', { name: 'Filter by type' })).toBeInTheDocument()
  })
})
