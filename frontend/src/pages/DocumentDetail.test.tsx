// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach, onTestFinished } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { act, fireEvent, render, screen, cleanup, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Link, Routes, Route, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider } from '@/lib/auth'
import { ToastProvider } from '@/components/Toast'
import {
  addTagToDocument,
  createCategory,
  createTag,
  removeTagFromDocument,
  deleteDocument,
  ApiError,
  getCategories,
  getConversation,
  getDocument,
  getHousemates,
  getTags,
  listConversations,
  moveToCategory,
  previewBillSplit,
  removeHousemate,
  RETRY_FAILED_MESSAGE,
  retryDocumentProcessing,
  saveBillSplit,
  sendMessage,
  type BillSplit,
  type BillSplitPreview,
  type Document,
  type Housemate,
  type ReminderProposal,
  askQuestion,
  createConversation,
  confirmBill,
  findSimilarDocuments,
  shareDocument,
} from '@/lib/api'
import { endSession } from '@/lib/session'
import { forgetWaitingReplies } from '@/lib/waitingReplies'
import DocumentDetail from './DocumentDetail'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    getDocument: vi.fn(),
    retryDocumentProcessing: vi.fn(),
    deleteDocument: vi.fn(async () => undefined),
    shareDocument: vi.fn(async () => ({ share_url: 'https://example.test/s/abc' })),
    getHousemates: vi.fn(),
    previewBillSplit: vi.fn(),
    saveBillSplit: vi.fn(),
    addHousemate: vi.fn(),
    removeHousemate: vi.fn(),
    getCategories: vi.fn(async () => []),
    createCategory: vi.fn(),
    moveToCategory: vi.fn(async () => undefined),
    getTags: vi.fn(async () => []),
    createTag: vi.fn(async (name: string) => ({ id: 't-' + name, name, color: null })),
    addTagToDocument: vi.fn(async () => undefined),
    removeTagFromDocument: vi.fn(async () => undefined),
    findSimilarDocuments: vi.fn(async () => []),
    listConversations: vi.fn(async () => []),
    getConversation: vi.fn(async () => ({ messages: [] })),
    createConversation: vi.fn(async () => ({ id: 'c1' })),
    sendMessage: vi.fn(),
    askQuestion: vi.fn(),
    confirmBill: vi.fn(),
  }
})

const token = `h.${btoa(JSON.stringify({ sub: 'a1' }))}.s`

function person(id: string, label: string, position: number): Housemate {
  return { id, label, position, created_at: '2026-11-12T10:00:00' }
}
const four = [person('h1', 'Aoife', 1), person('h2', 'Ben', 2), person('h3', 'Chidi', 3), person('h4', 'Dara', 4)]

function bill(id: string, amount: string): Document {
  const evidence = {
    amount_due: { value: amount, sources: [] },
    due_date: { value: '2026-11-23', sources: [] },
    billing_period: { value: '2026-10-01/2026-10-31', sources: [] },
  }
  return {
    id,
    title: `Bill ${id}`,
    brand: null,
    model: null,
    document_type: 'bill',
    category_id: null,
    raw_text: 'Electricity bill',
    summary: null,
    file_size: null,
    image_url: null,
    processing_status: 'complete',
    tags: [],
    created_at: '2026-11-11T10:00:00',
    bill_review: null,
    bill_split: null,
    confirmed_bill: {
      id: `rev-${id}`,
      document_id: id,
      revision_number: 1,
      amount_due: amount,
      due_date: '2026-11-23',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      evidence,
      created_at: '2026-11-11T10:00:00',
    },
  } as Document
}

function previewFor(total: string): BillSplitPreview {
  return {
    bill_revision: 1,
    rule: 'equal',
    total,
    period_days: 31,
    remainder_cents: 0,
    shares: four.map(h => ({ housemate_id: h.id, label: h.label, amount: '30.87' })),
  }
}

function savedFor(documentId: string, total: string): BillSplit {
  return {
    ...previewFor(total),
    id: `split-${documentId}`,
    document_id: documentId,
    split_number: 1,
    stale: false,
    created_at: '2026-11-12T10:00:00',
  }
}

// The toasts' own hidden live regions (Toast.tsx), not any region the page keeps for itself.
const toastStatus = () => document.querySelector('div.sr-only[role="status"]')
const toastAlert = () => document.querySelector('div.sr-only[role="alert"]')

function DocumentsLocation() {
  const { pathname, search } = useLocation()
  return <p>{pathname + search}</p>
}

function renderPage(startAt: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })
  localStorage.setItem('token', token)
  render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={[startAt]}>
            <Link to="/app/documents/x">go to x</Link>
            <Link to="/app/documents/y">go to y</Link>
            <Routes>
              <Route path="/app/documents" element={<DocumentsLocation />} />
              <Route path="/app/documents/:id" element={<DocumentDetail />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </ToastProvider>
    </QueryClientProvider>,
  )
  return queryClient
}

const region = () => screen.getByRole('region', { name: 'Bill split' })
const click = (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(within(region()).getByRole('button', { name }))

beforeEach(() => {
  vi.mocked(getHousemates).mockResolvedValue(four)
})

afterEach(() => {
  cleanup()
  forgetWaitingReplies()
  localStorage.clear()
  // The page keeps its open tab in the address, which the next test would open on.
  window.history.replaceState({}, '', '/')
  vi.clearAllMocks()
})

async function splitAndSave(user: ReturnType<typeof userEvent.setup>) {
  await click(user, 'Split this bill')
  await waitFor(() => expect(within(region()).getAllByRole('checkbox')).toHaveLength(4))
  await click(user, 'Calculate shares')
  await click(user, 'Save split')
}

describe('a document with no readable text', () => {
  const blank = { ...bill('x', '0'), title: 'Blank page', raw_text: null, has_text: false, document_type: null, confirmed_bill: null }
  const message = "No text was found in this file. You can view and download it, but search and DocBot can't use it. If it is a scan, try a clearer one."

  it.each([null, '', ' \n '])('says so, with nothing to try again (%j)', async raw_text => {
    vi.mocked(getDocument).mockResolvedValue({ ...blank, raw_text })
    renderPage('/app/documents/x')
    expect(await screen.findByText(message)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(screen.queryByText('Extracted Text')).toBeNull()
  })

  it.each([
    ['with text', { raw_text: 'Readable', has_text: true }],
    ['still being read', { processing_status: 'processing' }],
    ['that failed', { processing_status: 'failed' }],
  ])('says nothing about a document %s', async (_, extra) => {
    vi.mocked(getDocument).mockResolvedValue({ ...blank, ...extra })
    renderPage('/app/documents/x')
    await screen.findByRole('heading', { level: 1, name: 'Blank page' })
    expect(screen.queryByText(message)).toBeNull()
  })
})

describe('tags', () => {
  const tagged = { ...bill('x', '0'), tags: [{ id: 't1', name: 'Gas', color: null }] }
  const field = () => screen.getByPlaceholderText('Tag name…')

  it('takes 50 characters, and keeps what was typed when a tag cannot be saved', async () => {
    vi.mocked(getDocument).mockResolvedValue(tagged)
    vi.mocked(createTag).mockRejectedValueOnce(new Error('offline'))
    vi.mocked(addTagToDocument).mockRejectedValueOnce(new Error('offline'))
    renderPage('/app/documents/x')
    await userEvent.click(await screen.findByRole('button', { name: 'Add tag' }))
    expect(field()).toHaveAttribute('maxlength', '50')
    await userEvent.type(field(), 'Rent{Enter}')
    expect(await screen.findByText('Could not add the tag. Try again.', { selector: 'p' })).toBeVisible()
    await userEvent.type(field(), '{Enter}')
    await waitFor(() => expect(addTagToDocument).toHaveBeenCalledOnce())
    expect(screen.getAllByText('Could not add the tag. Try again.', { selector: 'p' })).toHaveLength(1)
    expect(field()).toHaveValue('Rent')
    expect(screen.queryByRole('button', { name: 'Remove Rent' })).toBeNull()
    vi.mocked(getDocument).mockResolvedValue({ ...tagged, tags: [...tagged.tags, { id: 't-Rent', name: 'Rent', color: null }] })
    await userEvent.type(field(), '{Enter}')
    expect(await screen.findByRole('button', { name: 'Remove Rent' })).toBeVisible()
    expect(screen.queryByText('Could not add the tag. Try again.', { selector: 'p' })).toBeNull()
  })

  it('is not hidden by an older read of the document that ends after it was saved', async () => {
    const rent = { id: 't-Rent', name: 'Rent', color: null }
    vi.mocked(getDocument).mockResolvedValueOnce(tagged)
    const client = renderPage('/app/documents/x')
    await userEvent.click(await screen.findByRole('button', { name: 'Add tag' }))
    let finish!: () => void
    vi.mocked(getDocument).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(tagged) }))
      .mockResolvedValue({ ...tagged, tags: [...tagged.tags, rent] })
    void client.invalidateQueries({ queryKey: ['document', 'x'] })
    await userEvent.type(field(), 'Rent{Enter}')
    await screen.findByRole('button', { name: 'Remove Rent' })
    await act(async () => { finish() })
    await waitFor(() => expect(client.isFetching({ queryKey: ['document', 'x'] })).toBe(0))
    expect(screen.getByRole('button', { name: 'Remove Rent' })).toBeVisible()
  })

  it('wraps the longest name without spaces, on the document and in the choices', async () => {
    const long = 'x'.repeat(50)
    vi.mocked(getDocument).mockResolvedValue({ ...tagged, tags: [{ id: 't2', name: long, color: null }] })
    vi.mocked(getTags).mockResolvedValueOnce([{ id: 't3', name: 'y'.repeat(50), color: null }])
    renderPage('/app/documents/x')
    expect(await screen.findByText(long)).toHaveClass('min-w-0', '[overflow-wrap:anywhere]')
    await userEvent.click(screen.getByRole('button', { name: 'Add tag' }))
    expect(screen.getByRole('button', { name: 'y'.repeat(50) })).toHaveClass('max-w-full', '[overflow-wrap:anywhere]')
  })

  it('keeps a tag that could not be removed', async () => {
    vi.mocked(getDocument).mockResolvedValue(tagged)
    vi.mocked(removeTagFromDocument).mockRejectedValueOnce(new Error('offline'))
    renderPage('/app/documents/x')
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Gas' }))
    expect(await screen.findByText('Could not remove the tag. Try again.', { selector: 'p' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Remove Gas' })).toBeVisible()
  })
})

describe('opening the original', () => {
  const NOTHING = 'Could not open the original. Try again.'
  const at = (minutes: number, version: string, file = 'x.png') => ({
    ...bill('x', '0'), confirmed_bill: null, document_type: 'manual', links_at: Date.now() - minutes * 60_000,
    image_url: `https://storage.test/${file}?v=${version}`, download_url: `https://storage.test/${file}?download&v=${version}`,
  }) as Document
  let opened: string[]
  beforeEach(() => {
    opened = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { opened.push(this.href) })
  })
  afterEach(() => {
    vi.mocked(HTMLAnchorElement.prototype.click).mockRestore()
    vi.mocked(getDocument).mockReset()
    window.history.replaceState(null, '', '/') // the page keeps its open tab in the address
  })
  const preview = () => userEvent.click(screen.getByRole('button', { name: 'Preview' }))
  const download = async () => userEvent.click(await screen.findByRole('button', { name: 'Download' }))

  it('uses a link younger than 10 minutes as it is', async () => {
    vi.mocked(getDocument).mockResolvedValue(at(9, 'first'))
    renderPage('/app/documents/x')
    await download()
    expect(opened).toEqual(['https://storage.test/x.png?download&v=first'])
    await preview()
    expect(screen.getByRole('img', { name: 'Bill x' })).toHaveAttribute('src', 'https://storage.test/x.png?v=first')
    expect(getDocument).toHaveBeenCalledTimes(1)
  })

  it('asks for a new link when the one it has is older, and keeps the rest of the page', async () => {
    vi.mocked(getDocument).mockResolvedValueOnce(at(11, 'first')).mockResolvedValue(at(0, 'second'))
    const client = renderPage('/app/documents/x')
    await screen.findByRole('button', { name: 'Download' })
    client.setQueryData<Document>(['document', 'x'], old => old && { ...old, is_favourite: true })
    await download()
    await waitFor(() => expect(opened).toEqual(['https://storage.test/x.png?download&v=second']))
    await preview()
    expect(await screen.findByRole('img', { name: 'Bill x' })).toHaveAttribute('src', 'https://storage.test/x.png?v=second')
    // The new link is kept, so the second use needs no request of its own.
    expect(getDocument).toHaveBeenCalledTimes(2)
    expect(client.getQueryData<Document>(['document', 'x'])?.is_favourite).toBe(true)
  })

  it('does not reload a preview that is already on screen', async () => {
    vi.mocked(getDocument).mockResolvedValueOnce(at(9, 'first')).mockResolvedValue(at(0, 'second'))
    const client = renderPage('/app/documents/x')
    await screen.findByRole('button', { name: 'Download' })
    await preview()
    const image = screen.getByRole('img', { name: 'Bill x' })
    await act(() => client.invalidateQueries({ queryKey: ['document', 'x'] }))
    expect(client.getQueryData<Document>(['document', 'x'])?.image_url).toContain('second')
    expect(screen.getByRole('img', { name: 'Bill x' })).toBe(image)
    expect(image).toHaveAttribute('src', 'https://storage.test/x.png?v=first')
  })

  it('says so when a new link cannot be had, and tries again on request', async () => {
    vi.mocked(getDocument).mockResolvedValueOnce(at(11, 'first')).mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline')).mockResolvedValue(at(0, 'second'))
    renderPage('/app/documents/x')
    await download()
    expect(await screen.findByText(NOTHING, { selector: 'p' })).toBeVisible()
    expect(opened).toEqual([])
    expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled()
    await preview()
    const problem = await screen.findByText(NOTHING, { selector: '[role=alert] p' })
    // The preview says it in place, so the message over it goes.
    expect(document.querySelector('.toast-stack')).toBeEmptyDOMElement()
    await userEvent.click(within(problem.closest<HTMLElement>('[role=alert]')!).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('img', { name: 'Bill x' })).toHaveAttribute('src', 'https://storage.test/x.png?v=second')
    // The original is open, so the message from the failed download is no longer true.
    expect(screen.queryByText(NOTHING, { selector: 'p' })).toBeNull()
  })

  it('takes the message away once a download works', async () => {
    vi.mocked(getDocument).mockResolvedValueOnce(at(11, 'first')).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(at(0, 'second'))
    renderPage('/app/documents/x')
    await download()
    expect(await screen.findByText(NOTHING, { selector: 'p' })).toBeVisible()
    await download()
    await waitFor(() => expect(opened).toHaveLength(1))
    expect(screen.queryByText(NOTHING, { selector: 'p' })).toBeNull()
  })

  it('shows a PDF stored with a capital extension as a PDF', async () => {
    vi.mocked(getDocument).mockResolvedValue(at(0, 'first', 'x.PDF'))
    renderPage('/app/documents/x')
    await screen.findByRole('button', { name: 'Download' })
    await preview()
    expect(screen.getByTitle('Bill x')).toHaveAttribute('src', expect.stringContaining('x.PDF?v=first#page=1'))
  })
})

describe('a failed read', () => {
  const failed = { ...bill('x', '0'), title: 'Blurry scan', raw_text: null, document_type: null, confirmed_bill: null, processing_status: 'failed' }
  const pending = { ...failed, processing_status: 'pending' }
  const complete = { ...failed, title: 'Clear scan', raw_text: 'Readable text', processing_status: 'complete' }
  const tryAgain = () => screen.findByRole('button', { name: 'Try again' })
  const retryStatus = () => document.querySelector('p.sr-only[role="status"]')

  beforeEach(() => {
    vi.mocked(getDocument).mockResolvedValue(failed)
  })

  it('explains what is unavailable and offers a retry instead of a reading banner', async () => {
    renderPage('/app/documents/x')
    const panel = await screen.findByRole('region', { name: 'Could not read this file' })
    expect(within(panel).getByRole('heading', { level: 2 })).toHaveTextContent('Could not read this file')
    expect(panel).toHaveTextContent('DocVault could not get any text from it, so search, DocBot and the summary cannot use it yet.')
    expect(panel).not.toHaveTextContent('It failed again')
    expect(await tryAgain()).toBeEnabled()
    expect(screen.queryByText('Reading the text…')).toBeNull()
  })

  it('disables the button until the retry starts, focuses the banner and announces the read', async () => {
    let finish!: (doc: Document) => void
    vi.mocked(retryDocumentProcessing).mockReturnValueOnce(new Promise<Document>(resolve => { finish = resolve }))
    const client = renderPage('/app/documents/x')
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const button = await tryAgain()
    await userEvent.click(button)
    expect(retryDocumentProcessing).toHaveBeenCalledWith('x')
    expect(button).toBeDisabled()
    expect(button).toHaveTextContent('Reading again…')
    vi.mocked(getDocument).mockResolvedValue(pending)
    finish(pending)
    expect((await screen.findByText('Reading the text…')).closest('[role=status]')).toHaveFocus()
    expect(screen.queryByText('Could not read this file')).toBeNull()
    expect(await screen.findByText('Reading Blurry scan again.')).toHaveAttribute('role', 'status')
    for (const queryKey of [['documents'], ['overview'], ['document', 'x']]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey })
    }
    vi.mocked(getDocument).mockResolvedValue(failed)
    await client.invalidateQueries({ queryKey: ['document', 'x'] })
    expect(await screen.findByText('Still could not read Blurry scan.')).toHaveAttribute('role', 'status')
    expect(await tryAgain()).toHaveFocus()
  })

  it('focuses the updated title and announces completion when polling finishes a retry', async () => {
    vi.mocked(retryDocumentProcessing).mockResolvedValueOnce(pending)
    renderPage('/app/documents/x')
    const button = await tryAgain()
    vi.mocked(getDocument).mockResolvedValueOnce(pending).mockResolvedValue(complete)
    await userEvent.click(button)
    expect((await screen.findByText('Reading the text…')).closest('[role=status]')).toHaveFocus()
    expect(await screen.findByText('Finished reading Clear scan.', {}, { timeout: 4500 })).toHaveAttribute('role', 'status')
    expect(screen.getByRole('heading', { level: 1, name: complete.title })).toHaveFocus()
  })

  it('keeps focus in the question input and announces completion when polling finishes a retry', async ({ onTestFinished }) => {
    const url = window.location.href
    const scroll = Element.prototype.scrollIntoView
    onTestFinished(() => {
      window.history.replaceState({}, '', url)
      Element.prototype.scrollIntoView = scroll
    })
    Element.prototype.scrollIntoView = vi.fn()
    vi.mocked(retryDocumentProcessing).mockResolvedValueOnce(pending)
    renderPage('/app/documents/x')
    const button = await tryAgain()
    vi.mocked(getDocument).mockResolvedValueOnce(pending).mockResolvedValue(complete)
    await userEvent.click(button)
    expect((await screen.findByText('Reading the text…')).closest('[role=status]')).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Ask AI' }))
    const input = screen.getByPlaceholderText('Ask a question about this document...')
    await userEvent.type(input, 'When is')
    expect(input).toHaveFocus()
    expect(await screen.findByText('Finished reading Clear scan.', {}, { timeout: 4500 })).toHaveAttribute('role', 'status')
    expect(input).toHaveFocus()
    expect(input).toHaveValue('When is')
  })

  it('announces only completion and focuses the title when the retry finishes inline', async () => {
    vi.mocked(retryDocumentProcessing).mockResolvedValueOnce(complete)
    renderPage('/app/documents/x')
    const button = await tryAgain()
    vi.mocked(getDocument).mockResolvedValue(complete)
    await userEvent.click(button)
    expect(screen.queryByText('Reading Clear scan again.')).toBeNull()
    expect(await screen.findByText('Finished reading Clear scan.')).toHaveAttribute('role', 'status')
    expect(screen.getByRole('heading', { level: 1, name: complete.title })).toHaveFocus()
  })

  it.each(['success', 'error'])('refreshes the original queries on %s after leaving the document', async outcome => {
    let settle!: () => void
    vi.mocked(retryDocumentProcessing).mockReturnValueOnce(new Promise<Document>((resolve, reject) => {
      settle = () => outcome === 'success' ? resolve(pending) : reject(new Error('offline'))
    }))
    const client = renderPage('/app/documents/x')
    await userEvent.click(await tryAgain())
    vi.mocked(getDocument).mockResolvedValue({ ...complete, id: 'y' })
    await userEvent.click(screen.getByText('go to y'))
    const heading = await screen.findByRole('heading', { level: 1, name: complete.title })
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    await act(async () => settle())
    for (const queryKey of [['documents'], ['overview'], ['document', 'x']]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey })
    }
    expect(heading).toBeVisible()
    expect(screen.queryByText(RETRY_FAILED_MESSAGE)).toBeNull()
    expect(screen.queryByText('Reading Blurry scan again.')).toBeNull()
  })

  it('clears the previous announcement so identical inline failures are announced twice', async () => {
    let finish!: (doc: Document) => void
    vi.mocked(retryDocumentProcessing).mockResolvedValueOnce(failed)
      .mockReturnValueOnce(new Promise<Document>(resolve => { finish = resolve }))
    renderPage('/app/documents/x')
    const button = await tryAgain()
    await userEvent.click(button)
    const live = await screen.findByText('Still could not read Blurry scan.')
    await userEvent.click(button)
    expect(live).toBeEmptyDOMElement()
    finish(failed)
    await waitFor(() => expect(live).toHaveTextContent('Still could not read Blurry scan.'))
    expect(button).toHaveFocus()
  })

  it('keeps focus and explains a second failure, only on the retried document', async () => {
    vi.mocked(retryDocumentProcessing).mockResolvedValueOnce(failed)
    renderPage('/app/documents/x')
    const button = await tryAgain()
    await userEvent.click(button)
    expect(await screen.findByText(/It failed again, so the file itself may be damaged. Try uploading a clearer copy./)).toBeVisible()
    expect(button).toHaveFocus()
    expect(screen.getByText('Still could not read Blurry scan.')).toHaveAttribute('role', 'status')
    vi.mocked(getDocument).mockResolvedValue({ ...failed, id: 'y', title: 'Another file' })
    await userEvent.click(screen.getByText('go to y'))
    await screen.findByRole('heading', { name: 'Another file' })
    expect(screen.queryByText(/It failed again/)).toBeNull()
  })

  it('reports a conflict and loads the read already in progress', async () => {
    const message = 'This document is already being read.'
    vi.mocked(retryDocumentProcessing).mockRejectedValueOnce(new ApiError(409, message, 'already_processing'))
    renderPage('/app/documents/x')
    const button = await tryAgain()
    vi.mocked(getDocument).mockResolvedValue({ ...pending, processing_status: 'processing' })
    await userEvent.click(button)
    expect(await screen.findByText('Reading the text…')).toBeVisible()
    expect(document.querySelector('.toast-stack')).toHaveTextContent(message)
    expect(retryStatus()).toHaveTextContent(message)
    expect(getDocument).toHaveBeenCalledWith('x')
  })

  it('re-enables Try again after a network error', async () => {
    vi.mocked(retryDocumentProcessing).mockRejectedValueOnce(new TypeError('offline'))
    renderPage('/app/documents/x')
    const button = await tryAgain()
    await userEvent.click(button)
    expect(document.querySelector('.toast-stack')).toHaveTextContent(RETRY_FAILED_MESSAGE)
    expect(retryStatus()).toHaveTextContent(RETRY_FAILED_MESSAGE)
    expect(toastStatus()).toBeEmptyDOMElement()
    expect(toastAlert()).toBeEmptyDOMElement()
    expect(button).toBeEnabled()
    expect(button).toHaveFocus()
  })

  it('announces the same retry error again after clearing the status while the next request runs', async () => {
    const message = 'The file is temporarily unavailable.'
    const error = new ApiError(503, message, 'unavailable')
    let fail!: (reason: Error) => void
    vi.mocked(retryDocumentProcessing).mockRejectedValueOnce(error)
      .mockReturnValueOnce(new Promise<Document>((_, reject) => { fail = reject }))
    renderPage('/app/documents/x')
    const button = await tryAgain()
    const live = retryStatus()
    await userEvent.click(button)
    expect(live).toHaveTextContent(message)
    await userEvent.click(button)
    expect(live).toBeEmptyDOMElement()
    fail(error)
    await waitFor(() => expect(live).toHaveTextContent(message))
    expect(button).toBeEnabled()
  })

  it('announces a first failure during polling', async () => {
    vi.mocked(getDocument).mockResolvedValueOnce(pending)
    renderPage('/app/documents/x')
    await screen.findByText('Reading the text…')
    expect(await screen.findByText('Could not read Blurry scan.', {}, { timeout: 4500 })).toHaveAttribute('role', 'status')
    expect(screen.queryByText(/It failed again/)).toBeNull()
  })
})

describe('DocumentDetail bill split', () => {
  it('shows the saved split, not "Document not found", when the reload after a save fails', async () => {
    const user = userEvent.setup()
    vi.mocked(getDocument).mockResolvedValueOnce(bill('x', '123.47'))
    vi.mocked(previewBillSplit).mockResolvedValue(previewFor('123.47'))
    vi.mocked(saveBillSplit).mockResolvedValue(savedFor('x', '123.47'))
    renderPage('/app/documents/x')
    await screen.findByRole('region', { name: 'Bill split' })

    vi.mocked(getDocument).mockRejectedValue(new Error('down'))
    await splitAndSave(user)

    await waitFor(() =>
      expect(within(region()).getByRole('status')).toHaveTextContent(
        'The split was saved. The rest of this page could not be refreshed and may be out of date.',
      ),
    )
    expect(region()).toHaveTextContent('Saved · split 1')
    expect(screen.queryByText('Document not found')).toBeNull()
  })

  it('keeps the selection and offers Load latest when a 409 is followed by a failed reload', async () => {
    const user = userEvent.setup()
    vi.mocked(getDocument).mockResolvedValueOnce(bill('x', '123.47'))
    vi.mocked(previewBillSplit).mockResolvedValue(previewFor('123.47'))
    vi.mocked(saveBillSplit).mockRejectedValue(new ApiError(409, 'changed', 'revision_changed'))
    renderPage('/app/documents/x')
    await screen.findByRole('region', { name: 'Bill split' })

    vi.mocked(getDocument).mockRejectedValue(new Error('down'))
    await splitAndSave(user)

    await waitFor(() =>
      expect(within(region()).getByRole('alert')).toHaveTextContent(
        'The latest version could not be loaded, so your selection has been kept.',
      ),
    )
    expect(within(region()).getByRole('button', { name: 'Load latest' })).toBeInTheDocument()
    expect(within(region()).getByRole('button', { name: 'Save split' })).toBeDisabled()
    expect(screen.queryByText('Document not found')).toBeNull()
  })

  it('finding 6: removing a name another tab already removed drops it without an error', async () => {
    const user = userEvent.setup()
    vi.mocked(getDocument).mockResolvedValue(bill('x', '123.47'))
    vi.mocked(removeHousemate).mockRejectedValue(new ApiError(404, 'Not found'))
    renderPage('/app/documents/x')
    await screen.findByRole('region', { name: 'Bill split' })
    await click(user, 'Split this bill')
    await waitFor(() => expect(within(region()).getAllByRole('checkbox')).toHaveLength(4))
    await click(user, 'Remove Ben')
    await waitFor(() => expect(within(region()).queryByRole('checkbox', { name: 'Ben' })).toBeNull())
    expect(within(region()).queryByRole('alert')).toBeNull()
    expect(removeHousemate).toHaveBeenCalledTimes(1)
  })

  it('other remove failures still show the error and keep the name', async () => {
    const user = userEvent.setup()
    vi.mocked(getDocument).mockResolvedValue(bill('x', '123.47'))
    vi.mocked(removeHousemate).mockRejectedValue(new ApiError(500, 'Server error'))
    renderPage('/app/documents/x')
    await screen.findByRole('region', { name: 'Bill split' })
    await click(user, 'Split this bill')
    await waitFor(() => expect(within(region()).getAllByRole('checkbox')).toHaveLength(4))
    await click(user, 'Remove Ben')
    await waitFor(() =>
      expect(within(region()).getByRole('alert')).toHaveTextContent('Could not remove that name. Try again.'),
    )
    expect(within(region()).getByRole('checkbox', { name: 'Ben' })).toBeInTheDocument()
  })

  it('still shows "Document not found" when the document cannot be loaded at all', async () => {
    vi.mocked(getDocument).mockRejectedValue(new Error('missing'))
    renderPage('/app/documents/x')
    expect(await screen.findByText('Document not found')).toBeInTheDocument()
  })

  it("does not show one bill's saved split on another bill", async () => {
    const user = userEvent.setup()
    vi.mocked(getDocument).mockImplementation(async id => (id === 'x' ? bill('x', '123.47') : bill('y', '80.00')))
    vi.mocked(previewBillSplit).mockResolvedValue(previewFor('123.47'))
    vi.mocked(saveBillSplit).mockResolvedValue(savedFor('x', '123.47'))
    renderPage('/app/documents/y')
    await screen.findByRole('region', { name: 'Bill split' })
    expect(region()).toHaveTextContent('Not split yet')

    await user.click(screen.getByRole('link', { name: 'go to x' }))
    await waitFor(() => expect(getDocument).toHaveBeenCalledWith('x'))
    await waitFor(() => expect(region()).toHaveTextContent('Not split yet'))
    await splitAndSave(user)
    await waitFor(() => expect(region()).toHaveTextContent('Saved · split 1'))

    await user.click(screen.getByRole('link', { name: 'go to y' }))
    await waitFor(() => expect(region()).toHaveTextContent('Not split yet'))
    expect(region()).not.toHaveTextContent('€123.47')
  })
})

describe('DocumentDetail facts', () => {
  const fallbackSummary = JSON.stringify({
    overview: 'EXAMPLE ENERGY electricity bill',
    key_topics: [],
    specifications: [],
    safety_warnings: [],
    quick_facts: [],
  })

  it('shows no empty AI fields for a bill with the fallback summary', async () => {
    vi.mocked(getDocument).mockResolvedValue({
      ...bill('x', '123.47'),
      document_type: null,
      summary: fallbackSummary,
      file_size: 2048,
    } as Document)
    renderPage('/app/documents/x')
    const keyInfo = (await screen.findByText('Key Information')).closest('[class*="p-6"]') as HTMLElement

    expect(screen.queryByText('AI Summary')).toBeNull()
    expect(within(keyInfo).queryByText('—')).toBeNull()
    expect(within(keyInfo).queryByText('Brand')).toBeNull()
    expect(within(keyInfo).queryByText('Model')).toBeNull()
    expect(within(keyInfo).queryByText('Type')).toBeNull()
    expect(within(keyInfo).getByText('File size')).toBeInTheDocument()
    expect(within(keyInfo).getByText('2.0 KB')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Bill review' })).toHaveTextContent('123.47')
  })

  it('shows the fields that have a value, and a real summary', async () => {
    vi.mocked(getDocument).mockResolvedValue({
      ...bill('x', '123.47'),
      brand: 'Example Energy',
      model: 'EE-1',
      document_type: 'bill',
      summary: JSON.stringify({ overview: 'A bill', key_topics: ['Billing'], specifications: [], safety_warnings: [], quick_facts: [] }),
      file_size: 2048,
    } as Document)
    renderPage('/app/documents/x')
    const keyInfo = (await screen.findByText('Key Information')).closest('[class*="p-6"]') as HTMLElement

    expect(screen.getByText('AI Summary')).toBeInTheDocument()
    expect(within(keyInfo).getByText('Brand')).toBeInTheDocument()
    expect(within(keyInfo).getByText('Example Energy')).toBeInTheDocument()
    expect(within(keyInfo).getByText('Model')).toBeInTheDocument()
    expect(within(keyInfo).getByText('Type')).toBeInTheDocument()
  })

  it('describes processing without promising brand and model detection', async () => {
    vi.mocked(getDocument).mockResolvedValue({ ...bill('x', '123.47'), processing_status: 'processing' } as Document)
    renderPage('/app/documents/x')
    expect(await screen.findByText('Extracting the text and indexing it for search.')).toBeInTheDocument()
    expect(screen.queryByText(/detecting brand/)).toBeNull()
  })
})

describe('DocumentDetail original beside the bill', () => {
  const original = () => screen.queryByRole('complementary', { name: 'Original bill' })
  function matchWidth(wide: boolean) {
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
      matches: wide && query === '(min-width: 75rem)',
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })))
  }
  afterEach(() => vi.unstubAllGlobals())

  it('shows the original page beside the bill panels at 75rem and wider', async () => {
    matchWidth(true)
    vi.mocked(getDocument).mockResolvedValue({ ...bill('x', '123.47'), image_url: 'http://example.test/bill.png' })
    renderPage('/app/documents/x')
    const aside = await screen.findByRole('complementary', { name: 'Original bill' })
    expect(within(aside).getByRole('img')).toHaveAttribute('src', 'http://example.test/bill.png')
    expect(screen.getByRole('region', { name: 'Bill review' })).toBeInTheDocument()
  })

  it('does not show it on narrower screens, where "View original bill" opens the preview', async () => {
    matchWidth(false)
    vi.mocked(getDocument).mockResolvedValue({ ...bill('x', '123.47'), image_url: 'http://example.test/bill.png' })
    renderPage('/app/documents/x')
    await screen.findByRole('region', { name: 'Bill review' })
    expect(original()).toBeNull()
  })

  it('does not show it for a document that is not a bill', async () => {
    matchWidth(true)
    vi.mocked(getDocument).mockResolvedValue({
      ...bill('x', '123.47'), confirmed_bill: null, document_type: 'manual', image_url: 'http://example.test/m.png',
    })
    renderPage('/app/documents/x')
    await screen.findByRole('heading', { name: 'Bill x' })
    expect(original()).toBeNull()
  })
})

describe('DocumentDetail page head', () => {
  const switchAccount = () => localStorage.setItem('token', `h.${btoa(JSON.stringify({ sub: 'a2' }))}.s`)
  async function confirmDelete(beforeConfirm?: () => void) {
    await userEvent.click(await screen.findByRole('button', { name: 'Delete document' }))
    const dialog = await screen.findByRole('alertdialog')
    beforeConfirm?.()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
  }

  it('discards a slow list response that predates a detail delete', async () => {
    const doc = bill('x', '123.47')
    vi.mocked(getDocument).mockResolvedValue(doc)
    const client = renderPage('/app/documents/x')
    const queryKey = ['documents']
    client.setQueryData(queryKey, [doc])
    let finish!: () => void
    const old = client.prefetchQuery({ queryKey, staleTime: 0, queryFn: () => new Promise(resolve => {
      finish = () => resolve([doc])
    }) })
    await confirmDelete()
    await screen.findByText('/app/documents')
    finish()
    await old
    const remaining = [bill('y', '12.00')]
    expect(await client.fetchQuery({ queryKey, queryFn: async () => remaining })).toEqual(remaining)
  })

  it('sends nothing if the account changes during delete confirmation', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill('x', '123.47'))
    renderPage('/app/documents/x')
    await confirmDelete(switchAccount)
    expect(deleteDocument).not.toHaveBeenCalled()
  })

  it.each(['success', 'failure'])('ignores delete %s after the account changes in flight', async result => {
    vi.mocked(getDocument).mockResolvedValue(bill('x', '123.47'))
    let finish!: () => void
    vi.mocked(deleteDocument).mockImplementationOnce(() => new Promise((resolve, reject) => {
      finish = () => result === 'success' ? resolve() : reject(new Error('offline'))
    }))
    const client = renderPage('/app/documents/x')
    await confirmDelete()
    expect(deleteDocument).toHaveBeenCalledWith('x')
    switchAccount()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    await act(async () => finish())
    expect(invalidate).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Bill x' })).toBeVisible()
    expect(screen.queryByText('/app/documents')).toBeNull()
    expect(document.querySelector('.toast-stack')).toBeEmptyDOMElement()
  })

  it('refreshes the deleted document and related lists on 404 without leaving the page', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill('x', '123.47'))
    vi.mocked(deleteDocument).mockRejectedValueOnce(new ApiError(404, 'Not found'))
    const client = renderPage('/app/documents/x')
    const cancel = vi.spyOn(client, 'cancelQueries')
    const invalidate = vi.spyOn(client, 'invalidateQueries')

    await confirmDelete()
    expect(await screen.findByText('This document has already been deleted.', { selector: 'p' })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Bill x' })).toBeVisible()
    expect(screen.queryByText('/app/documents')).toBeNull()
    expect(invalidate).toHaveBeenCalledTimes(5)
    expect(invalidate.mock.calls).toEqual(expect.arrayContaining([
      [{ queryKey: ['documents'] }],
      [{ queryKey: ['overview'] }],
      [{ queryKey: ['warranties'] }],
      [{ queryKey: ['document-search'] }],
      [{ queryKey: ['document', 'x'], refetchType: 'none' }],
    ]))
    expect(cancel.mock.calls).toEqual([[{ queryKey: ['documents'] }]])
  })

  it.each([404, 500])('stays on the document after HTTP %i and leaves only on success', async status => {
    const api = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
    vi.mocked(deleteDocument).mockImplementationOnce(api.deleteDocument)
    vi.mocked(getDocument).mockResolvedValue(bill('x', '123.47'))
    const client = renderPage('/app/documents/x')
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status }))
    try { await confirmDelete() } finally { fetch.mockRestore() }
    expect(await screen.findByText(status === 404 ? 'This document has already been deleted.' : 'Failed to delete document', { selector: 'p' })).toBeVisible()
    expect(screen.queryByText('Document deleted')).toBeNull()
    await confirmDelete()
    expect(await screen.findByText('/app/documents')).toBeVisible()
    expect(screen.getByText('Document deleted', { selector: 'p' })).toBeVisible()
    expect(client.getQueryState(['document', 'x'])?.isInvalidated).toBe(true)
  })

  it('names the icon-only delete button for a screen reader', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill('x', '123.47') as Document)
    renderPage('/app/documents/x')
    expect(await screen.findByRole('button', { name: 'Delete document' })).toBeInTheDocument()
  })
  it("asks with the app's own confirmation before deleting, and Cancel keeps the document (Revision 7)", async () => {
    const user = userEvent.setup()
    const browserConfirm = vi.spyOn(window, 'confirm')
    vi.mocked(getDocument).mockResolvedValue(bill('x', '123.47') as Document)
    renderPage('/app/documents/x')
    await user.click(await screen.findByRole('button', { name: 'Delete document' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Are you sure you want to delete this document?' })
    expect(browserConfirm).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(vi.mocked(deleteDocument)).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Delete document' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    expect(vi.mocked(deleteDocument)).toHaveBeenCalledWith('x')
    browserConfirm.mockRestore()
  })
  it('gives Download and Share the same 44 px circle on the smallest phones, and announces a copied link', async () => {
    const user = userEvent.setup()
    vi.mocked(getDocument).mockResolvedValue({ ...bill('x', '123.47'), image_url: 'http://example.test/bill.png' } as Document)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => undefined) } })
    renderPage('/app/documents/x')
    const share = await screen.findByRole('button', { name: 'Share' })
    expect(share).toHaveClass('max-sm:size-11', 'max-sm:p-0')
    expect(screen.getByRole('button', { name: 'Download' })).toHaveClass('max-sm:size-11', 'max-sm:p-0')
    await user.click(share)
    await waitFor(() => expect(screen.getByRole('status', { name: 'Share link' })).toHaveTextContent('Link copied'))
  })

  it('says so when the link cannot be copied', async () => {
    const user = userEvent.setup()
    vi.mocked(getDocument).mockResolvedValue(bill('x', '123.47') as Document)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => { throw new Error('denied') }) } })
    renderPage('/app/documents/x')
    await user.click(await screen.findByRole('button', { name: 'Share' }))
    await waitFor(() => expect(screen.getByRole('status', { name: 'Share link' })).toHaveTextContent('Could not copy the link.'))
    expect(document.querySelector('.toast-stack')).toHaveTextContent('Could not copy the link.')
    expect(toastStatus()).toBeEmptyDOMElement()
    expect(toastAlert()).toBeEmptyDOMElement()
    expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument()
  })

  it('opens the Receipt filter from the Sales Receipt breadcrumb', async () => {
    vi.mocked(getDocument).mockResolvedValue({ ...bill('x', '45.00'), document_type: 'Sales Receipt' })
    renderPage('/app/documents/x')
    await userEvent.click(await screen.findByRole('button', { name: 'Sales Receipt' }))
    expect(await screen.findByText('/app/documents?type=Receipt')).toBeVisible()
  })

  it('renders the unclassified User Manual breadcrumb as plain text', async () => {
    vi.mocked(getDocument).mockResolvedValue({ ...bill('x', '45.00'), document_type: 'User Manual' })
    renderPage('/app/documents/x')
    const crumbs = (await screen.findByRole('button', { name: 'All Documents' })).parentElement!
    expect(within(crumbs).getByText('User Manual')).toBeVisible()
    expect(within(crumbs).queryByRole('button', { name: 'User Manual' })).toBeNull()
  })

  it("has one h1, the document's title, which wraps to two lines on phones and truncates on desktop (plan PR 7)", async () => {
    vi.mocked(getDocument).mockResolvedValue(bill('x', '123.47') as Document)
    renderPage('/app/documents/x')
    await screen.findByRole('button', { name: 'Delete document' })
    expect(document.querySelectorAll('h1')).toHaveLength(1)
    expect(document.querySelector('h1')).toHaveClass('max-lg:line-clamp-2', '[overflow-wrap:anywhere]', 'lg:truncate')
  })
})

describe('the return path to the Overview', () => {
  function openFrom(state: unknown, hash = '#bill-review-heading') {
    Element.prototype.scrollIntoView = vi.fn()
    localStorage.setItem('token', token)
    vi.mocked(getDocument).mockResolvedValue(bill('x', '45.00'))
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AuthProvider>
          <MemoryRouter initialEntries={[{ pathname: '/app/documents/x', search: '?tab=info', hash, state }]}>
            <Routes>
              <Route path="/app/documents/:id" element={<DocumentDetail />} />
              <Route path="/app/documents" element={<p>Documents home</p>} />
              <Route path="/app" element={<p>Overview home</p>} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    )
  }

  it('focuses Bill review and offers an Overview breadcrumb that goes back to /app', async () => {
    const user = userEvent.setup()
    openFrom({ from: 'overview' })
    const heading = await screen.findByRole('heading', { name: 'Bill review' })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.getByRole('button', { name: 'Back to Overview' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'All Documents' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Overview' }))
    expect(await screen.findByText('Overview home')).toBeInTheDocument()
  })

  it('keeps All Documents and Go back when opened from anywhere else', async () => {
    openFrom(null, '')
    await screen.findByRole('heading', { name: 'Bill review' })
    expect(screen.getByRole('button', { name: 'All Documents' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Go back' })).toBeInTheDocument()
  })

  it('redirects to /app/documents after delete normally, and to /app when opened from the Overview', async () => {
    const user = userEvent.setup()
    openFrom(null, '')
    await user.click(await screen.findByRole('button', { name: 'Delete document' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Documents home')).toBeInTheDocument()
    cleanup()
    openFrom({ from: 'overview' }, '')
    await user.click(await screen.findByRole('button', { name: 'Delete document' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Overview home')).toBeInTheDocument()
  })
})

describe('DocBot filing suggestion', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('disables both actions throughout dismissal and leaves the bill mounted', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
    vi.mocked(getDocument).mockResolvedValue(bill('x', '45.00'))
    renderPage('/app/documents/x')
    const dismiss = await screen.findByRole('button', { name: 'Not now' })
    const file = screen.getByRole('button', { name: 'File in bill' })
    const panel = region()
    vi.useFakeTimers()
    fireEvent.click(dismiss)
    expect(dismiss).toBeDisabled()
    expect(file).toBeDisabled()
    fireEvent.click(file)
    expect(getCategories).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(250))
    expect(file).not.toBeInTheDocument()
    expect(region()).toBe(panel)
  })

  async function pendingMove() {
    vi.mocked(getDocument).mockResolvedValue(bill('x', '45.00'))
    vi.mocked(getCategories).mockResolvedValueOnce([{ id: 'cat-1', name: 'bill' }])
    let finish!: () => void
    vi.mocked(moveToCategory).mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
    const client = renderPage('/app/documents/x')
    const file = await screen.findByRole('button', { name: 'File in bill' })
    await act(async () => { fireEvent.click(file) })
    expect(file).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Not now' })).toBeDisabled()
    fireEvent.click(file)
    expect(moveToCategory).toHaveBeenCalledTimes(1)
    expect(client.getQueryData<Document>(['document', 'x'])?.category_id).toBeNull()
    vi.useFakeTimers()
    return { client, finish }
  }

  it('merges immediately into the latest bill and holds confirmation for a second under reduced motion', async () => {
    const { client, finish } = await pendingMove()
    const key = ['document', 'x']
    const latest: Document = { ...bill('x', '46.00'), is_favourite: true, reminder_proposals: [{
      id: 'p1', document_id: 'x', proposal_number: 1, action: 'bill_reminder', source: 'assistant', status: 'saved',
      inputs_changed: null, created_at: '2026-11-12', decided_at: '2026-11-12', history: [],
      details: { ...bill('x', '46.00').confirmed_bill!, bill_revision: 1, days_before_due: 2, remind_on: '2026-11-21', split: null },
      reminder: { id: 'r1', proposal_id: 'p1', remind_on: '2026-11-21', created_at: '2026-11-12' },
    }] }
    client.setQueryData(key, latest)
    await act(async () => finish())
    expect(client.getQueryData(key)).toEqual({ ...latest, category_id: 'cat-1' })
    client.setQueryData<Document>(key, current => ({ ...current!, title: 'Updated again' }))
    act(() => vi.advanceTimersByTime(999))
    expect(screen.getByText('Filed under bill.')).toBeVisible()
    act(() => vi.advanceTimersByTime(1))
    expect(screen.queryByText('Filed under bill.')).toBeNull()
    expect(client.getQueryData<Document>(key)?.title).toBe('Updated again')
  })

  it.each(['cleared', 'switched'])('ignores a late move after the account cache is %s', async change => {
    const { client, finish } = await pendingMove()
    const key = ['document', 'x']
    client.clear()
    if (change === 'switched') {
      localStorage.setItem('token', 'h.' + btoa(JSON.stringify({ sub: 'b2' })) + '.s')
      client.setQueryData(key, bill('x', '72.00'))
    } else {
      // Any render after the clear makes the page refetch. Cause it here, so the late move always meets a refilled cache.
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Preview' })) })
    }
    const before = client.getQueryData<Document>(key)
    expect(before?.category_id).toBeNull()
    await act(async () => finish())
    act(() => vi.advanceTimersByTime(1500))
    expect(client.getQueryData(key)).toBe(before)
    expect(screen.queryByText('Filed under bill.')).toBeNull()
  })

  it('files into the folder of that name whatever its case, as a second one would be refused', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill('x', '45.00'))
    vi.mocked(getCategories).mockResolvedValueOnce([{ id: 'f1', name: 'BILL' }])
    renderPage('/app/documents/x')
    await userEvent.click(await screen.findByRole('button', { name: 'File in bill' }))
    await waitFor(() => expect(moveToCategory).toHaveBeenCalledWith('x', 'f1'))
    expect(createCategory).not.toHaveBeenCalled()
  })

  it('stops before creating a folder if the session changed during category lookup', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill('x', '45.00'))
    vi.mocked(getCategories).mockImplementationOnce(async () => {
      localStorage.removeItem('token')
      return []
    })
    renderPage('/app/documents/x')
    await userEvent.click(await screen.findByRole('button', { name: 'File in bill' }))
    expect(createCategory).not.toHaveBeenCalled()
    expect(moveToCategory).not.toHaveBeenCalled()
  })

  it('renders the calm DocBot suggestion strip with File in {type} and Not now', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill('x', '45.00'))
    renderPage('/app/documents/x')
    expect(await screen.findByText(/I can file this under/)).toBeVisible()
    expect(screen.getByText(/I can file this under/).closest('.vault-well')).not.toBeNull()
    const fileBtn = screen.getByRole('button', { name: 'File in bill' })
    const notNow = screen.getByRole('button', { name: 'Not now' })
    expect(fileBtn).toHaveClass('min-h-11', 'press')
    expect(notNow).toHaveClass('min-h-11', 'press')
    expect(screen.queryByText(/AI suggests moving/)).toBeNull()
  })

  it('dismisses the suggestion on Not now without clearing the document type badge', async () => {
    const user = userEvent.setup()
    vi.mocked(getDocument).mockResolvedValue(bill('x', '45.00'))
    renderPage('/app/documents/x')
    await user.click(await screen.findByRole('button', { name: 'Not now' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'File in bill' })).toBeNull())
    expect(screen.getByRole('button', { name: 'bill' })).toBeInTheDocument()
    expect(screen.getAllByText('bill').length).toBeGreaterThanOrEqual(2)
  })

  it('files the document into the category, shows Filed under {type}, updates the document and invalidates queries', async () => {
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
    try {
      const user = userEvent.setup()
      vi.mocked(getDocument).mockResolvedValue(bill('x', '45.00'))
      vi.mocked(getCategories).mockResolvedValue([])
      vi.mocked(createCategory).mockResolvedValue({ id: 'cat-1', name: 'bill' })
      vi.mocked(moveToCategory).mockResolvedValue(undefined)
      const client = renderPage('/app/documents/x')
      const invalidate = vi.spyOn(client, 'invalidateQueries')

      await user.click(await screen.findByRole('button', { name: 'File in bill' }))
      const filed = await screen.findByText('Filed under bill.')
      expect(filed.closest('[role="status"]')).not.toBeNull()
      expect(createCategory).toHaveBeenCalledWith('bill')
      expect(moveToCategory).toHaveBeenCalledWith('x', 'cat-1')
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['documents'] })
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['categories'] })
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ['overview'] })

      await waitFor(() => expect(screen.queryByText('Filed under bill.')).toBeNull(), { timeout: 3000 })
      expect(screen.getByText('Categorised')).toBeVisible()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps the suggestion open and shows an error toast when filing fails', async () => {
    const user = userEvent.setup()
    vi.mocked(getDocument).mockResolvedValue(bill('x', '45.00'))
    vi.mocked(getCategories).mockResolvedValue([{ id: 'cat-1', name: 'bill' }])
    vi.mocked(moveToCategory).mockRejectedValueOnce(new Error('network'))
    renderPage('/app/documents/x')

    await user.click(await screen.findByRole('button', { name: 'File in bill' }))
    expect(await screen.findByText('Could not file this document. Try again.', { selector: 'p' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'File in bill' })).toBeEnabled()
  })
})

describe("DocBot's cards in the Ask AI panel (chat approvals, PR 1)", () => {
  const proposal: ReminderProposal = {
    id: 'p1', document_id: 'x', proposal_number: 1, action: 'bill_reminder', source: 'assistant', status: 'pending', inputs_changed: null,
    details: { bill_revision: 1, amount_due: '123.47', due_date: '2026-11-23', billing_period_start: '2026-10-01', billing_period_end: '2026-10-31', days_before_due: 2, remind_on: '2026-11-21', split: null },
    reminder: null, history: [], created_at: '2026-11-20T10:00:00', decided_at: null,
  }
  const reply = (documentId = 'x') => ({
    role: 'assistant', content: "I've prepared a reminder.", sources: null,
    action: { kind: 'reminder_proposal', meta: { selector: 'rules', model: null, fallback_reason: null }, document_id: documentId, document_title: `Bill ${documentId}`, proposal: { ...proposal, document_id: documentId } },
  })
  const scroll = Element.prototype.scrollIntoView
  const url = window.location.href
  beforeEach(() => { Element.prototype.scrollIntoView = vi.fn() })
  afterEach(() => {
    Element.prototype.scrollIntoView = scroll
    window.history.replaceState({}, '', url)
  })
  const card = () => screen.findByRole('region', { name: 'Reminder proposal' })
  const reminder = () => screen.getByRole('region', { name: 'Reminder' })

  it('keeps an Irish reminder current after midnight in Singapore', async () => {
    vi.stubEnv('TZ', 'Asia/Singapore')
    vi.setSystemTime(new Date('2026-11-22T00:30:00+08:00'))
    onTestFinished(() => { vi.useRealTimers(); vi.unstubAllEnvs() })
    vi.mocked(getDocument).mockResolvedValue({ ...bill('x', '123.47'), reminder_proposals: [proposal] })
    renderPage('/app/documents/x')
    await screen.findByText('Approve this reminder')
    expect(within(reminder()).queryByText('This date has already passed.')).toBeNull()
  })

  it('shows the card after a proposal, refreshes the bill and Overview, and opens the reminder on Summary', async () => {
    const user = userEvent.setup()
    vi.mocked(getDocument).mockResolvedValue(bill('x', '123.47'))
    const client = renderPage('/app/documents/x')
    await user.click(await screen.findByRole('button', { name: 'Ask AI' }))
    vi.mocked(sendMessage).mockImplementation(async () => {
      vi.mocked(getDocument).mockResolvedValue({ ...bill('x', '123.47'), reminder_proposals: [proposal] })
      return { user_message: {}, assistant_message: reply() } as never
    })
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    await user.type(screen.getByPlaceholderText('Ask a question about this document...'), 'Remind me 2 days before{Enter}')
    const region = await card()
    expect(await within(region).findByRole('button', { name: 'Approve and save' })).toBeInTheDocument()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['document', 'x'] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['overview'] })

    await user.click(within(region).getByRole('button', { name: 'Open bill' }))
    expect(within(reminder()).getByText('Approve this reminder')).toBeVisible()
    expect(within(reminder()).getByRole('heading', { name: 'Reminder' })).toHaveFocus()
    expect(screen.queryByRole('region', { name: 'Reminder proposal' })).toBeNull()
  })

  it('shows the card after a reload', async () => {
    vi.mocked(listConversations).mockResolvedValueOnce([{ id: 'c1', title: '[Bill x] Chat', document_id: 'x', updated_at: '2026-12-01T10:00:00' }] as never)
    vi.mocked(getConversation).mockResolvedValueOnce({ messages: [reply()] } as never)
    vi.mocked(getDocument).mockResolvedValue({ ...bill('x', '123.47'), reminder_proposals: [{ ...proposal, status: 'cancelled' }] })
    renderPage('/app/documents/x')
    await userEvent.click(await screen.findByRole('button', { name: 'Ask AI' }))
    expect(await within(await card()).findByText('Proposal 1 was cancelled. No reminder was saved.')).toBeInTheDocument()
  })

  it("opens another bill's reminder if a card ever belongs to one", async () => {
    vi.mocked(listConversations).mockResolvedValueOnce([{ id: 'c1', title: '[Bill x] Chat', document_id: 'x', updated_at: '2026-12-01T10:00:00' }] as never)
    vi.mocked(getConversation).mockResolvedValueOnce({ messages: [reply('y')] } as never)
    vi.mocked(getDocument).mockImplementation(async id => ({ ...bill(id, '123.47'), reminder_proposals: id === 'y' ? [{ ...proposal, document_id: 'y' }] : [] }))
    renderPage('/app/documents/x')
    await userEvent.click(await screen.findByRole('button', { name: 'Ask AI' }))
    await userEvent.click(within(await card()).getByRole('button', { name: 'Open bill' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Bill y' })).toBeInTheDocument()
    await waitFor(() => expect(within(reminder()).getByRole('heading', { name: 'Reminder' })).toHaveFocus())
    expect(within(reminder()).getByText('Approve this reminder')).toBeVisible()
  })

  it('shows an old message that has no action as text only', async () => {
    vi.mocked(listConversations).mockResolvedValueOnce([{ id: 'c1', title: '[Bill x] Chat', document_id: 'x', updated_at: '2026-12-01T10:00:00' }] as never)
    vi.mocked(getConversation).mockResolvedValueOnce({ messages: [{ role: 'user', content: 'Hello' }, { role: 'assistant', content: 'An old reply.' }] } as never)
    vi.mocked(getDocument).mockResolvedValue(bill('x', '123.47'))
    renderPage('/app/documents/x')
    await userEvent.click(await screen.findByRole('button', { name: 'Ask AI' }))
    expect(await screen.findByText('An old reply.')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Reminder proposal' })).toBeNull()
  })

  it('shows the steps under each reply, open under the latest, and keeps a choice when a message arrives', async () => {
    const user = userEvent.setup()
    const traced = (content: string) => ({ ...reply(), content, action: { ...reply().action, kind: 'answer', trace: [{ kind: 'read_bill', text: `Read for ${content}`, documents: [{ id: 'x', title: 'Bill x' }] }] } })
    const steps = (content: string) => screen.getByText(content).closest('[data-message]')!.querySelector('details')!
    vi.mocked(listConversations).mockResolvedValueOnce([{ id: 'c1', title: '[Bill x] Chat', document_id: 'x', updated_at: '2026-12-01T10:00:00' }] as never)
    vi.mocked(getConversation).mockResolvedValueOnce({ messages: [traced('One.'), traced('Two.')] } as never)
    vi.mocked(getDocument).mockResolvedValue(bill('x', '123.47'))
    vi.mocked(sendMessage).mockResolvedValue({ user_message: {}, assistant_message: traced('Three.') } as never)
    renderPage('/app/documents/x')
    await user.click(await screen.findByRole('button', { name: 'Ask AI' }))
    await screen.findByText('Two.')
    expect(steps('One.')).not.toHaveAttribute('open')
    expect(steps('Two.')).toHaveAttribute('open')
    await user.click(steps('One.').querySelector('summary')!)
    await user.type(screen.getByPlaceholderText('Ask a question about this document...'), 'Next{Enter}')
    await screen.findByText('Three.')
    expect(steps('One.')).toHaveAttribute('open')
    expect(steps('Two.')).not.toHaveAttribute('open')
    expect(steps('Three.')).toHaveAttribute('open')

    // This document is already open, so its link shows the Summary tab rather than doing nothing.
    await user.click(within(steps('Three.')).getByRole('link', { name: 'Bill x' }))
    expect(screen.queryByText('Three.')).toBeNull()
    expect(screen.getByRole('region', { name: 'Bill review' })).toBeVisible()
  })

  it('starts a new reply at its top when its card is taller than the panel; a restored chat opens at the end', async () => {
    const rect = Element.prototype.getBoundingClientRect
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300)
    try {
      Element.prototype.getBoundingClientRect = function () { return { top: this.hasAttribute('data-message') ? -500 : 0, bottom: 0, height: 0, left: 0, right: 0, width: 0 } as DOMRect }
      const scrolled = vi.mocked(Element.prototype.scrollIntoView)
      vi.mocked(listConversations).mockResolvedValueOnce([{ id: 'c1', title: '[Bill x] Chat', document_id: 'x', updated_at: '2026-12-01T10:00:00' }] as never)
      vi.mocked(getConversation).mockResolvedValueOnce({ messages: [reply()] } as never)
      vi.mocked(getDocument).mockResolvedValue({ ...bill('x', '123.47'), reminder_proposals: [proposal] })
      vi.mocked(sendMessage).mockResolvedValue({ user_message: {}, assistant_message: { ...reply(), content: 'A new reply.' } } as never)
      renderPage('/app/documents/x')
      await userEvent.click(await screen.findByRole('button', { name: 'Ask AI' }))
      await card()
      expect(scrolled.mock.calls.slice(-1)[0]?.[0]).not.toMatchObject({ block: 'start' })
      await userEvent.type(screen.getByPlaceholderText('Ask a question about this document...'), 'Remind me{Enter}')
      const row = (await screen.findByText('A new reply.')).closest('[data-message]')
      expect(scrolled.mock.contexts.slice(-1)[0]).toBe(row)
      expect(scrolled.mock.calls.slice(-1)[0]?.[0]).toMatchObject({ block: 'start' })
    } finally {
      Element.prototype.getBoundingClientRect = rect
      height.mockRestore()
    }
  })
})

describe("a document's own chat", () => {
  const scroll = Element.prototype.scrollIntoView
  const url = window.location.href
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
    // Two bills with one title, as in the hands-on test.
    vi.mocked(getDocument).mockImplementation(async id => ({ ...bill(id, id === 'x' ? '45.00' : '80.10'), title: 'Bill' }))
  })
  afterEach(() => {
    Element.prototype.scrollIntoView = scroll
    window.history.replaceState({}, '', url)
    for (const call of [listConversations, getConversation, createConversation, sendMessage, askQuestion]) vi.mocked(call).mockReset()
    vi.mocked(listConversations).mockResolvedValue([])
    vi.mocked(getConversation).mockResolvedValue({ messages: [] } as never)
    vi.mocked(createConversation).mockResolvedValue({ id: 'c1' } as never)
  })
  const chat = (id: string, documentId: string | null, updated = '2026-12-01T10:00:00', title = '[Bill] Chat') =>
    ({ id, title, document_id: documentId, is_pinned: false, created_at: updated, updated_at: updated })
  const says = (content: string) => ({ user_message: {}, assistant_message: { role: 'assistant', content, action: null } }) as never
  const askTab = () => userEvent.click(screen.getByRole('button', { name: 'Ask AI' }))
  const box = () => screen.findByPlaceholderText('Ask a question about this document...')
  const amount = (value: string) => screen.findAllByText(value, { exact: false })

  it('opens the chat with its id, whatever its title, never one that only shares its title', async () => {
    vi.mocked(listConversations).mockResolvedValue([
      chat('other', 'y', '2026-12-09T10:00:00'),
      chat('mixed', null, '2026-12-08T10:00:00'),
      chat('mine', 'x', '2026-12-05T10:00:00', '[Its old title] Chat'),
    ])
    vi.mocked(getConversation).mockImplementation(async id => ({ messages: [{ role: 'assistant', content: `Chat ${id}` }] }) as never)
    renderPage('/app/documents/x')
    await screen.findByRole('heading', { level: 1, name: 'Bill' })
    await askTab()
    expect(await screen.findByText('Chat mine')).toBeInTheDocument()
    expect(getConversation).toHaveBeenCalledTimes(1)
  })

  it('starts a chat with its id when only another document of the same title has one', async () => {
    vi.mocked(listConversations).mockResolvedValue([chat('other', 'y')])
    vi.mocked(createConversation).mockResolvedValue(chat('mine', 'x'))
    vi.mocked(sendMessage).mockResolvedValue(says('It is €45.00.'))
    renderPage('/app/documents/x')
    await screen.findByRole('heading', { level: 1, name: 'Bill' })
    await askTab()
    await userEvent.type(await box(), 'How much?{Enter}')
    expect(await screen.findByText('It is €45.00.')).toBeInTheDocument()
    expect(createConversation).toHaveBeenCalledWith('x')
    expect(sendMessage).toHaveBeenCalledWith('mine', 'How much?', 'x')
    expect(getConversation).not.toHaveBeenCalled()
  })

  it('puts a question asked before the saved chat is read after its messages, in the same chat', async () => {
    let list!: (chats: ReturnType<typeof chat>[]) => void
    vi.mocked(listConversations).mockReturnValue(new Promise(resolve => { list = resolve }))
    vi.mocked(createConversation).mockResolvedValue(chat('mine', 'x'))
    vi.mocked(getConversation).mockResolvedValue({ messages: [{ role: 'assistant', content: 'Earlier reply.' }] } as never)
    vi.mocked(sendMessage).mockResolvedValue(says('New reply.'))
    renderPage('/app/documents/x')
    await screen.findByRole('heading', { level: 1, name: 'Bill' })
    await askTab()
    await userEvent.type(await box(), 'How much?{Enter}')
    // The server gives the document's chat, whether or not the page has read it.
    await waitFor(() => expect(createConversation).toHaveBeenCalledWith('x'))
    list([chat('mine', 'x')])
    const reply = await screen.findByText('New reply.')
    expect(sendMessage).toHaveBeenCalledWith('mine', 'How much?', 'x')
    await screen.findByText('Earlier reply.')
    const order = [screen.getByText('Earlier reply.'), screen.getByText('How much?'), reply]
    expect(order[0].compareDocumentPosition(order[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(order[1].compareDocumentPosition(order[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('never shows a late reply, or sends the next question, on another document', async () => {
    vi.mocked(listConversations).mockResolvedValue([chat('chat-x', 'x'), chat('chat-y', 'y')])
    let answer!: (reply: never) => void
    vi.mocked(sendMessage).mockImplementation((id: string) =>
      id === 'chat-x' ? new Promise(resolve => { answer = resolve }) : Promise.resolve(says('It is €80.10.')))
    renderPage('/app/documents/y')
    await amount('€80.10')
    await userEvent.click(screen.getByRole('link', { name: 'go to x' }))
    await amount('€45.00')
    await askTab()
    await userEvent.type(await box(), 'How much is x?{Enter}')
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('chat-x', 'How much is x?', 'x'))

    // y is cached, so the page goes straight to it.
    await userEvent.click(screen.getByRole('link', { name: 'go to y' }))
    expect(screen.queryByText('How much is x?')).toBeNull()
    expect(await box()).toBeEnabled()
    await act(async () => { answer(says('It is €45.00.')) })
    expect(screen.queryByText('It is €45.00.')).toBeNull()

    await userEvent.type(await box(), 'How much is y?{Enter}')
    expect(await screen.findByText('It is €80.10.')).toBeInTheDocument()
    expect(sendMessage).toHaveBeenLastCalledWith('chat-y', 'How much is y?', 'y')
  })

  it('asks a clicked topic once, only about its own document', async () => {
    vi.mocked(getDocument).mockImplementation(async id => ({
      ...bill(id, '45.00'), title: 'Bill', raw_text: 'text',
      summary: JSON.stringify({ overview: `About ${id}`, key_topics: [`Topic of ${id}`] }),
    }))
    vi.mocked(sendMessage).mockResolvedValue(says('About the topic.'))
    renderPage('/app/documents/y')
    await screen.findByText('Topic of y')
    await userEvent.click(screen.getByRole('link', { name: 'go to x' }))
    await userEvent.click(await screen.findByText('Topic of x'))
    expect(await screen.findByText('About the topic.')).toBeInTheDocument()
    // Long enough for a question asked again after a short delay to be sent.
    const settle = async () => { await box(); await act(() => new Promise(resolve => setTimeout(resolve, 200))) }
    await userEvent.click(screen.getByRole('link', { name: 'go to y' }))
    await settle()
    await userEvent.click(screen.getByRole('link', { name: 'go to x' }))
    await settle()
    await userEvent.click(screen.getByRole('button', { name: 'Summary' }))
    await askTab()
    await settle()
    expect(vi.mocked(sendMessage).mock.calls).toEqual([['c1', 'Tell me about Topic of x in this document', 'x']])
  })

  it('sends one question once, however fast it is sent again', async () => {
    vi.mocked(sendMessage).mockResolvedValue(says('It is €45.00.'))
    renderPage('/app/documents/x')
    await screen.findByRole('heading', { level: 1, name: 'Bill' })
    await askTab()
    fireEvent.change(await box(), { target: { value: 'How much?' } })
    const form = (await box()).closest('form')!
    act(() => { for (let n = 0; n < 3; n++) fireEvent.submit(form) })
    expect(await screen.findByText('It is €45.00.')).toBeInTheDocument()
    expect(screen.getAllByText('How much?')).toHaveLength(1)
    expect(createConversation).toHaveBeenCalledTimes(1)
    expect(sendMessage).toHaveBeenCalledTimes(1)
  })

  describe('while a reply is being written', () => {
    const order = (...texts: string[]) => {
      const shown = [...document.querySelectorAll('[data-message]')].map(row => row.textContent)
      expect(shown).toEqual(texts)
    }
    const summary = () => userEvent.click(screen.getByRole('button', { name: 'Summary' }))
    const dots = () => screen.queryByRole('status', { name: 'DocBot is writing' })
    let answers: ((content: string) => Promise<void>)[]
    let answerWith: (reply: unknown) => Promise<void>
    beforeEach(() => {
      answers = []
      vi.mocked(sendMessage).mockImplementation(() => new Promise(resolve => {
        answers.push(content => act(async () => { resolve(says(content)) }))
        answerWith = reply => act(async () => { resolve(reply as never) })
      }))
      vi.mocked(getDocument).mockImplementation(async id => ({
        ...bill(id, '45.00'), title: 'Bill', raw_text: 'text', summary: JSON.stringify({ overview: 'About', key_topics: [`Topic of ${id}`, `Second of ${id}`] }),
      }))
    })

    it('shows the question and the dots again when the owner comes straight back', async () => {
      renderPage('/app/documents/y')
      await screen.findByText('Topic of y')
      await userEvent.click(screen.getByRole('link', { name: 'go to x' }))
      await screen.findByText('Topic of x')
      await askTab()
      await userEvent.type(await box(), 'How much?{Enter}')
      await waitFor(() => expect(answers).toHaveLength(1))
      await userEvent.click(screen.getByRole('link', { name: 'go to y' }))
      expect(screen.queryByText('How much?')).toBeNull()
      expect(dots()).toBeNull()
      await userEvent.click(screen.getByRole('link', { name: 'go to x' }))
      expect(await screen.findByText('How much?')).toBeInTheDocument()
      expect(dots()).toBeInTheDocument()
      expect(await box()).toBeDisabled()
      await answers[0]('It is €45.00.')
      order('How much?', 'It is €45.00.')
      expect(dots()).toBeNull()
      expect(await box()).toBeEnabled()
    })

    const topic = (name: string) => `Tell me about ${name} in this document`
    const asked = () => vi.mocked(sendMessage).mock.calls.map(call => call.slice(1))

    it.each([['the Preview tab', async () => userEvent.click(screen.getByRole('button', { name: 'Preview' }))],
      ['another document', async () => userEvent.click(screen.getByRole('link', { name: 'go to y' }))],
    ])('asks every queued question once and in order while the owner is on %s, and shows them all later', async (_, leave) => {
      renderPage('/app/documents/y')
      await screen.findByText('Topic of y')
      await userEvent.click(screen.getByRole('link', { name: 'go to x' }))
      await screen.findByText('Topic of x')
      await askTab()
      await userEvent.type(await box(), 'How much?{Enter}')
      await waitFor(() => expect(answers).toHaveLength(1))
      for (const name of ['Topic of x', 'Second of x']) {
        await summary()
        await userEvent.click(await screen.findByText(name))
        await box()
      }
      order('How much?', topic('Topic of x'), topic('Second of x'))
      await leave()
      // One at a time: each is sent only when the one before it has its reply.
      for (const [n, reply] of ['It is €45.00.', 'About the topic.', 'About the second.'].entries()) {
        await waitFor(() => expect(answers).toHaveLength(n + 1))
        await answers[n](reply)
      }
      expect(asked()).toEqual([['How much?', 'x'], [topic('Topic of x'), 'x'], [topic('Second of x'), 'x']])
      expect(screen.queryByText('About the topic.')).toBeNull()

      await userEvent.click(screen.getByRole('link', { name: 'go to x' }))
      await askTab()
      await screen.findByText('About the second.')
      order('How much?', 'It is €45.00.', topic('Topic of x'), 'About the topic.', topic('Second of x'), 'About the second.')
      expect(dots()).toBeNull()
      expect(await box()).toBeEnabled()
    })

    it('puts the dots under the question being answered, and announces them once', async () => {
      // Each row in order, with the dots as '...'.
      const rows = () => [...document.querySelectorAll('[data-message], [data-writing]')].map(row => row.hasAttribute('data-writing') ? '...' : row.textContent)
      renderPage('/app/documents/x')
      await screen.findByText('Topic of x')
      await askTab()
      await userEvent.type(await box(), 'How much?{Enter}')
      await waitFor(() => expect(answers).toHaveLength(1))
      expect(rows()).toEqual(['How much?', '...'])
      await summary()
      await userEvent.click(await screen.findByText('Topic of x'))
      await box()
      expect(rows()).toEqual(['How much?', '...', topic('Topic of x')])
      const announced = dots()
      expect(announced).toBeInTheDocument()
      await answers[0]('It is €45.00.')
      await waitFor(() => expect(answers).toHaveLength(2))
      expect(rows()).toEqual(['How much?', 'It is €45.00.', topic('Topic of x'), '...'])
      // The same element, so a screen reader is not told again.
      expect(dots()).toBe(announced)
      await answers[1]('About the topic.')
      expect(rows()).toEqual(['How much?', 'It is €45.00.', topic('Topic of x'), 'About the topic.'])
      expect(dots()).toBeNull()
    })

    it('gives focus back to the message box after a reply, but not when the owner has moved it', async () => {
      renderPage('/app/documents/x')
      await screen.findByText('Topic of x')
      await askTab()
      await userEvent.type(await box(), 'How much?{Enter}')
      await waitFor(() => expect(answers).toHaveLength(1))
      // As a browser does when the box is disabled, which jsdom does not do.
      const input = await box() as HTMLInputElement
      input.disabled = false
      input.blur()
      input.disabled = true
      await answers[0]('It is €45.00.')
      expect(await box()).toHaveFocus()

      await userEvent.type(await box(), 'And when?{Enter}')
      await waitFor(() => expect(answers).toHaveLength(2))
      act(() => screen.getByRole('button', { name: 'Summary' }).focus())
      await answers[1]('On 23 November.')
      expect(screen.getByRole('button', { name: 'Summary' })).toHaveFocus()
    })

    it('draws focus once, on the border around the message box', async () => {
      renderPage('/app/documents/x')
      await screen.findByText('Topic of x')
      await askTab()
      const input = await box()
      expect(input).toHaveAttribute('data-focus-ring', 'container')
      expect(input.closest('form')).toHaveClass('focus-within:border-foreground')
    })

    it('gives focus to the message box after a question sent with its Send button', async () => {
      renderPage('/app/documents/x')
      await screen.findByText('Topic of x')
      await askTab()
      const input = await box()
      await userEvent.type(input, 'How much?')
      const send = input.closest('form')!.querySelector('button')!
      await userEvent.click(send)
      await waitFor(() => expect(answers).toHaveLength(1))
      await answers[0]('It is €45.00.')
      expect(input).toHaveFocus()
    })

    const traced = (id: string, content: string) => ({
      id, role: 'assistant', content, sources: null,
      action: { kind: 'answer', meta: { selector: 'rules', model: null, fallback_reason: null }, trace: [{ kind: 'understood', text: `Step of ${content}`, documents: [] }] },
    })
    const answerTraced = (id: string, content: string) => answerWith({ user_message: {}, assistant_message: traced(id, content) })
    const steps = (content: string) => screen.getByText(content).closest('[data-message]')!.querySelector('details')

    it('shows the steps of queued questions and of a reply that arrives after coming back, and none in an old reply', async () => {
      vi.mocked(listConversations).mockResolvedValue([chat('c1', 'x')])
      vi.mocked(getConversation).mockResolvedValue({ messages: [{ id: 'old', role: 'assistant', content: 'An old reply.', action: null }] } as never)
      renderPage('/app/documents/y')
      await screen.findByText('Topic of y')
      await userEvent.click(screen.getByRole('link', { name: 'go to x' }))
      await screen.findByText('Topic of x')
      await askTab()
      await screen.findByText('An old reply.')
      await userEvent.type(await box(), 'How much?{Enter}')
      await waitFor(() => expect(answers).toHaveLength(1))
      for (const name of ['Topic of x', 'Second of x']) {
        await summary()
        await userEvent.click(await screen.findByText(name))
        await box()
      }
      await userEvent.click(screen.getByRole('link', { name: 'go to y' }))
      await answerTraced('r1', 'First reply.')
      await waitFor(() => expect(answers).toHaveLength(2))

      // Back while the second is being written: the first reply is the latest so far.
      await userEvent.click(screen.getByRole('link', { name: 'go to x' }))
      await askTab()
      await screen.findByText('First reply.')
      expect(steps('First reply.')).toHaveAttribute('open')
      await answerTraced('r2', 'Second reply.')
      await waitFor(() => expect(answers).toHaveLength(3))
      expect(steps('First reply.')).not.toHaveAttribute('open')
      expect(steps('Second reply.')).toHaveAttribute('open')
      await answerTraced('r3', 'Third reply.')
      expect(steps('Second reply.')).not.toHaveAttribute('open')
      expect(steps('Third reply.')).toHaveTextContent('Step of Third reply.')
      expect(steps('Third reply.')).toHaveAttribute('open')
      expect(steps('An old reply.')).toBeNull()
    })

    it("keeps the owner's choice on a reply when the saved chat, which could not be read before, arrives above it", async () => {
      vi.mocked(listConversations).mockRejectedValue(new Error('offline'))
      renderPage('/app/documents/x')
      await screen.findByText('Topic of x')
      await askTab()
      await userEvent.type(await box(), 'How much?{Enter}')
      await waitFor(() => expect(answers).toHaveLength(1))
      await answerTraced('r1', 'First reply.')
      await userEvent.click(steps('First reply.')!.querySelector('summary')!)
      expect(steps('First reply.')).not.toHaveAttribute('open')

      vi.mocked(listConversations).mockResolvedValue([chat('c1', 'x')])
      vi.mocked(getConversation).mockResolvedValue({ messages: [
        { id: 'q0', role: 'user', content: 'Before' }, traced('r0', 'Saved reply.'), { id: 'q1', role: 'user', content: 'How much?' }, traced('r1', 'First reply.'),
      ] } as never)
      await userEvent.type(await box(), 'And then?{Enter}')
      await screen.findByText('Saved reply.')
      expect(steps('Saved reply.')).not.toHaveAttribute('open')
      // Still the latest reply, and still closed by the owner.
      expect(steps('First reply.')).not.toHaveAttribute('open')
    })

    it('shows a question once when the saved chat already has it', async () => {
      renderPage('/app/documents/x')
      await screen.findByText('Topic of x')
      await askTab()
      await userEvent.type(await box(), 'How much?{Enter}')
      await waitFor(() => expect(answers).toHaveLength(1))
      await summary()
      const saved = [{ id: 'q', role: 'user', content: 'How much?' }, { id: 'r', role: 'assistant', content: 'It is €45.00.' }]
      vi.mocked(listConversations).mockResolvedValue([chat('c1', 'x')])
      vi.mocked(getConversation).mockResolvedValue({ messages: saved } as never)
      await answerWith({ user_message: saved[0], assistant_message: { ...saved[1], action: null } })
      await askTab()
      await screen.findByText('It is €45.00.')
      await waitFor(() => order('How much?', 'It is €45.00.'))
    })

    it('sends nothing that was still queued when the owner signs out and in again', async () => {
      renderPage('/app/documents/x')
      await screen.findByText('Topic of x')
      await askTab()
      await userEvent.type(await box(), 'How much?{Enter}')
      await waitFor(() => expect(answers).toHaveLength(1))
      await summary()
      await userEvent.click(await screen.findByText('Topic of x'))
      await box()
      endSession()
      await answers[0]('It is €45.00.')
      await act(() => new Promise(resolve => setTimeout(resolve, 50)))
      expect(asked()).toHaveLength(1)
      expect(askQuestion).not.toHaveBeenCalled()
      act(() => forgetWaitingReplies())
      expect(screen.queryByText('How much?')).toBeNull()
    })

    it('asks in a new chat when the known one was deleted elsewhere', async () => {
      vi.mocked(listConversations).mockResolvedValue([chat('gone', 'x')])
      vi.mocked(getConversation).mockResolvedValue({ messages: [] } as never)
      vi.mocked(createConversation).mockResolvedValue(chat('fresh', 'x'))
      vi.mocked(sendMessage).mockReset().mockRejectedValueOnce(new ApiError(404, 'Conversation not found')).mockResolvedValue(says('It is €45.00.'))
      renderPage('/app/documents/x')
      await screen.findByText('Topic of x')
      await askTab()
      await waitFor(() => expect(getConversation).toHaveBeenCalled())
      await userEvent.type(await box(), 'How much?{Enter}')
      expect(await screen.findByText('It is €45.00.')).toBeInTheDocument()
      expect(vi.mocked(sendMessage).mock.calls.map(call => call[0])).toEqual(['gone', 'fresh'])
      expect(askQuestion).not.toHaveBeenCalled()
    })

    it('asks a topic clicked meanwhile after it, in the same new chat', async () => {
      let create!: () => void
      vi.mocked(createConversation).mockResolvedValue(chat('mine', 'x'))
      vi.mocked(createConversation).mockImplementationOnce(() => new Promise(resolve => { create = () => resolve(chat('mine', 'x')) }))
      renderPage('/app/documents/x')
      await screen.findByText('Topic of x')
      await askTab()
      await userEvent.type(await box(), 'How much?{Enter}')
      await waitFor(() => expect(create).toBeDefined())
      await summary()
      await userEvent.click(await screen.findByText('Topic of x'))
      await act(async () => { create() })
      await waitFor(() => expect(answers).toHaveLength(1))
      await answers[0]('It is €45.00.')
      await waitFor(() => expect(answers).toHaveLength(2))
      await answers[1]('About the topic.')
      order('How much?', 'It is €45.00.', 'Tell me about Topic of x in this document', 'About the topic.')
      expect(vi.mocked(sendMessage).mock.calls.map(call => call[0])).toEqual(['mine', 'mine'])
    })
  })

  it('answers from the document alone when the chat cannot be used', async () => {
    vi.mocked(sendMessage).mockRejectedValue(new ApiError(409, 'This chat belongs to another document.', 'document_mismatch'))
    vi.mocked(askQuestion).mockResolvedValue({ answer: 'From this bill.', sources: [] } as never)
    renderPage('/app/documents/x')
    await screen.findByRole('heading', { level: 1, name: 'Bill' })
    await askTab()
    await userEvent.type(await box(), 'How much?{Enter}')
    expect(await screen.findByText('From this bill.')).toBeInTheDocument()
    expect(askQuestion).toHaveBeenCalledWith('How much?', 'x')
  })
})

describe('nothing half done follows the owner to another document', () => {
  // Two bills whose labelled lines are the same and could not be read: the server cannot tell their reviews apart.
  const unread = (text: string) => ({ value: null, sources: [{ line: 2, text }] })
  const unreadBill = (id: string): Document => ({
    ...bill(id, '0'), title: `Bill ${id}`, confirmed_bill: null, raw_text: 'text',
    bill_review: { amount_due: unread('Amount due:'), due_date: unread('Due date:'), billing_period: unread('Billing period:') },
  })
  const review = () => screen.getByRole('region', { name: 'Bill review' })
  const go = async (to: string) => {
    await userEvent.click(screen.getByRole('link', { name: `go to ${to}` }))
    await screen.findByRole('heading', { level: 1, name: `Bill ${to}` })
  }
  /** Opens y, then x, so that y is cached and the page goes straight back to it. */
  async function openBoth() {
    renderPage('/app/documents/y')
    await screen.findByRole('heading', { level: 1, name: 'Bill y' })
    await go('x')
  }
  beforeEach(() => { vi.mocked(getDocument).mockImplementation(async id => unreadBill(id)) })
  afterEach(() => { vi.mocked(findSimilarDocuments).mockReset().mockResolvedValue([] as never) })

  it.each(['edit', 'compare'])("does not carry a bill's open correction to another bill (%s)", async step => {
    await openBoth()
    await userEvent.click(within(review()).getByRole('button', { name: 'Review and confirm' }))
    await userEvent.type(within(review()).getByLabelText('Amount due (€)'), '45.00')
    fireEvent.change(within(review()).getByLabelText('Due date'), { target: { value: '2027-01-10' } })
    fireEvent.change(within(review()).getByLabelText('Billing period start'), { target: { value: '2026-12-01' } })
    fireEvent.change(within(review()).getByLabelText('Billing period end'), { target: { value: '2026-12-31' } })
    if (step === 'compare') await userEvent.click(within(review()).getByRole('button', { name: 'Check values' }))

    await go('y')
    expect(review()).not.toHaveTextContent('45.00')
    expect(within(review()).queryByRole('button', { name: /Check values|Confirm and save/ })).toBeNull()
    await userEvent.click(within(review()).getByRole('button', { name: 'Review and confirm' }))
    expect(within(review()).getByLabelText('Amount due (€)')).toHaveValue('')
    for (const label of ['Due date', 'Billing period start', 'Billing period end']) {
      expect(within(review()).getByLabelText(label)).toHaveValue('')
    }
    expect(confirmBill).not.toHaveBeenCalled()
  })

  it('does not carry a half-typed tag or a copied link', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn(async () => undefined) } })
    await openBoth()
    await userEvent.click(screen.getByRole('button', { name: 'Add tag' }))
    fireEvent.change(screen.getByPlaceholderText('Tag name…'), { target: { value: 'For x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    await screen.findByText('Link copied')
    await go('y')
    expect(screen.queryByPlaceholderText('Tag name…')).toBeNull()
    expect(screen.queryByText('Link copied')).toBeNull()
    expect(screen.getByRole('button', { name: 'Share' })).toBeEnabled()
  })

  it("does not show one document's related documents on another, even when they arrive late", async () => {
    const found: Record<string, (value: unknown) => void> = {}
    vi.mocked(findSimilarDocuments).mockImplementation(id => new Promise(resolve => { found[id] = resolve }) as never)
    await openBoth()
    await waitFor(() => expect(found.x).toBeDefined())
    const late = found.x
    await go('y')
    await act(async () => { late({ similar: [{ id: 'r', title: 'Like x', similarity: 0.9 }] }) })
    expect(screen.queryByText('Like x')).toBeNull()
  })

  it('opens another PDF at its first page', async () => {
    vi.mocked(getDocument).mockImplementation(async id => ({ ...unreadBill(id), image_url: `https://example.test/${id}.pdf` }))
    await openBoth()
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }))
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '5' } })
    await go('y')
    expect(screen.getByRole('spinbutton')).toHaveValue(1)
  })

  it('closes an open delete question, so it cannot delete the document that was open before', async () => {
    await openBoth()
    await userEvent.click(screen.getByRole('button', { name: 'Delete document' }))
    await screen.findByRole('alertdialog')
    fireEvent.click(screen.getByText('go to y'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(await screen.findByRole('heading', { level: 1, name: 'Bill y' })).toBeInTheDocument()
    expect(deleteDocument).not.toHaveBeenCalled()
  })
})

describe.each([
  ['someone else signs in', () => { endSession(); localStorage.setItem('token', `h.${btoa(JSON.stringify({ sub: 'b1' }))}.s`) }],
  ['the same person signs out and in again', () => { endSession(); localStorage.setItem('token', token) }],
])('when %s while something is on its way', (_, change) => {
  const scroll = Element.prototype.scrollIntoView
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
    window.history.replaceState({}, '', '/')
    vi.mocked(getDocument).mockResolvedValue(bill('x', '45.00'))
    vi.mocked(askQuestion).mockResolvedValue({ answer: 'A plain answer.' } as never)
  })
  afterEach(() => {
    Element.prototype.scrollIntoView = scroll
    for (const call of [listConversations, createConversation, sendMessage, askQuestion, createTag, shareDocument]) vi.mocked(call).mockReset()
    vi.mocked(listConversations).mockResolvedValue([])
    vi.mocked(createConversation).mockResolvedValue({ id: 'c1' } as never)
    vi.mocked(shareDocument).mockResolvedValue({ share_url: 'https://example.test/s/abc' } as never)
  })
  function later() {
    let resolve!: (value: never) => void, reject!: (error: Error) => void
    const promise = new Promise<never>((yes, no) => { resolve = yes; reject = no })
    return { promise, resolve: (value: unknown) => act(async () => { resolve(value as never) }), reject: (error: Error) => act(async () => { reject(error) }) }
  }
  it.each(['a link', 'an error'])('opens no download and says nothing when %s comes', async outcome => {
    const opened = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const original = { ...bill('x', '45.00'), image_url: 'https://storage.test/x.png?old' }
    const waiting = later()
    vi.mocked(getDocument).mockResolvedValueOnce(original).mockReturnValueOnce(waiting.promise)
    renderPage('/app/documents/x')
    await userEvent.click(await screen.findByRole('button', { name: 'Download' }))
    change()
    if (outcome === 'a link') await waiting.resolve({ ...original, download_url: 'https://storage.test/x.png?new', links_at: Date.now() })
    else await waiting.reject(new Error('offline'))
    expect(opened).not.toHaveBeenCalled()
    expect(document.querySelector('.toast-stack')).toBeEmptyDOMElement()
    opened.mockRestore()
  })

  it('opens no download from a page left open, though its link is still fresh', async () => {
    const opened = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    vi.mocked(getDocument).mockResolvedValue({ ...bill('x', '45.00'), image_url: 'https://storage.test/x.png', download_url: 'https://storage.test/x.png?d', links_at: Date.now() })
    renderPage('/app/documents/x')
    const button = await screen.findByRole('button', { name: 'Download' })
    change()
    await userEvent.click(button)
    await act(() => new Promise(resolve => setTimeout(resolve, 20)))
    expect(opened).not.toHaveBeenCalled()
    opened.mockRestore()
  })

  async function ask() {
    const client = renderPage('/app/documents/x')
    await screen.findByRole('heading', { level: 1, name: 'Bill x' })
    await userEvent.click(screen.getByRole('button', { name: 'Ask AI' }))
    await userEvent.type(await screen.findByPlaceholderText('Ask a question about this document...'), 'Private question{Enter}')
    return client
  }

  it.each(['create', 'send'])('sends and stores nothing more for a question after the %s request', async step => {
    const waiting = later()
    vi.mocked(sendMessage).mockResolvedValue({ user_message: {}, assistant_message: {} } as never)
    if (step === 'create') vi.mocked(createConversation).mockReturnValue(waiting.promise)
    if (step === 'send') vi.mocked(sendMessage).mockReturnValue(waiting.promise)
    const client = await ask()
    const calls = { create: createConversation, send: sendMessage }
    await waitFor(() => expect(calls[step as keyof typeof calls]).toHaveBeenCalled())
    const before = [createConversation, sendMessage].map(call => vi.mocked(call).mock.calls.length)
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    change()
    await waiting.resolve(step === 'create' ? { id: 'c1' }
      : { user_message: {}, assistant_message: { id: 'm', role: 'assistant', content: 'Private reply', action: { kind: 'reminder_proposal', document_id: 'x', proposal: { id: 'p' } } } })
    expect([createConversation, sendMessage].map(call => vi.mocked(call).mock.calls.length)).toEqual(before)
    expect(askQuestion).not.toHaveBeenCalled()
    expect(invalidate).not.toHaveBeenCalled()
    expect(screen.queryByText('Private reply')).toBeNull()
  })

  it('does not ask another way after a failure', async () => {
    const sent = later()
    vi.mocked(sendMessage).mockReturnValue(sent.promise)
    await ask()
    await waitFor(() => expect(sendMessage).toHaveBeenCalled())
    change()
    await sent.reject(new ApiError(500, 'Server error'))
    expect(askQuestion).not.toHaveBeenCalled()
  })

  it('does not attach a new tag, or copy a link that arrives late', async () => {
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const tag = later(), link = later()
    vi.mocked(createTag).mockReturnValue(tag.promise)
    vi.mocked(shareDocument).mockReturnValue(link.promise)
    const client = renderPage('/app/documents/x')
    await userEvent.click(await screen.findByRole('button', { name: 'Add tag' }))
    fireEvent.change(screen.getByPlaceholderText('Tag name…'), { target: { value: 'Private' } })
    fireEvent.keyDown(screen.getByPlaceholderText('Tag name…'), { key: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    change()
    const cached = client.getQueryData(['document', 'x'])
    await tag.resolve({ id: 't1', name: 'Private', color: null })
    await link.resolve({ share_url: 'https://example.test/s/private' })
    expect(addTagToDocument).not.toHaveBeenCalled()
    expect(writeText).not.toHaveBeenCalled()
    expect(client.getQueryData(['document', 'x'])).toBe(cached)
  })

  it('says nothing about a link that could not be copied', async () => {
    const link = later()
    vi.mocked(shareDocument).mockReturnValue(link.promise)
    renderPage('/app/documents/x')
    fireEvent.click(await screen.findByRole('button', { name: 'Share' }))
    change()
    await link.reject(new Error('offline'))
    expect(screen.queryByText('Could not copy the link.')).toBeNull()
  })
})
