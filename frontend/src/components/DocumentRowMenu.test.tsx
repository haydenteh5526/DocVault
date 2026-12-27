// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import type { Document } from '@/lib/api'
import { ToastProvider } from './Toast'
import { DocumentRowMenu } from './DocumentRowMenu'

const fetchMock = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>()

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

function respond(status: number, body: unknown) {
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
}

function doc(overrides: Partial<Document> = {}): Document {
  return {
    id: 'd1',
    title: 'synthetic-broadband-bill',
    brand: null,
    model: null,
    document_type: 'Bill',
    raw_text: 'LINKLINE BROADBAND',
    summary: null,
    file_size: 2048,
    image_url: null,
    processing_status: 'complete',
    created_at: '2026-11-22T10:00:00',
    ...overrides,
  } as Document
}

function show(document: Document) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter>
          <DocumentRowMenu doc={document} onPreview={() => {}} onRename={() => {}} onToggleFavourite={() => {}} onDelete={() => {}} />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { invalidate }
}

async function openMenu(title: string) {
  await userEvent.click(screen.getByRole('button', { name: 'Actions for ' + title }))
}

describe('DocumentRowMenu', () => {
  it.each([null, ' \n '])('does not offer to read a document with no text again (%j)', async raw_text => {
    show(doc({ raw_text }))
    await openMenu('synthetic-broadband-bill')
    expect(screen.getByRole('menuitem', { name: 'Open' })).toBeVisible()
    expect(screen.queryByRole('menuitem', { name: 'Read details again' })).toBeNull()
  })

  it('reads a completed document again, confirms and refreshes what shows it', async () => {
    respond(200, doc({ title: 'Linkline Broadband bill' }))
    const { invalidate } = show(doc())
    await openMenu('synthetic-broadband-bill')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Read details again' }))
    expect(await screen.findByText('Details updated.', { selector: 'p' })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/documents\/d1\/refresh-details$/)
    expect(init?.method).toBe('POST')
    const keys = invalidate.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey))
    expect(keys).toEqual(expect.arrayContaining([
      JSON.stringify(['documents']),
      JSON.stringify(['document', 'd1']),
      JSON.stringify(['overview']),
      JSON.stringify(['warranties']),
    ]))
  })

  it('says so when reading again fails', async () => {
    respond(409, { detail: { code: 'not_ready', message: 'This document is still being read.' } })
    show(doc())
    await openMenu('synthetic-broadband-bill')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Read details again' }))
    expect(await screen.findByText('Could not read the details again. Try again.', { selector: 'p' })).toBeInTheDocument()
  })

  it('cannot be chosen again while a read is in flight', async () => {
    let finish: (value: Response) => void = () => {}
    fetchMock.mockImplementation(() => new Promise<Response>(resolve => { finish = resolve }))
    show(doc())
    await openMenu('synthetic-broadband-bill')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Read details again' }))
    await openMenu('synthetic-broadband-bill')
    const item = screen.getByRole('menuitem', { name: 'Reading details…' })
    expect(item).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(item)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    finish(new Response(JSON.stringify(doc()), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    expect(await screen.findByText('Details updated.', { selector: 'p' })).toBeInTheDocument()
  })

  it('offers it only once a document has been read', async () => {
    show(doc({ processing_status: 'processing' }))
    await openMenu('synthetic-broadband-bill')
    expect(screen.getByRole('menuitem', { name: 'Open' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Read details again' })).toBeNull()
  })
})

describe('DocumentRowMenu on a phone (plan PR 7, Task 4)', () => {
  const desktop = window.matchMedia
  beforeEach(() => {
    window.matchMedia = vi.fn((query: string) => ({ matches: query.startsWith('not all and'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentNode } })
  })
  afterEach(() => { window.matchMedia = desktop; window.history.replaceState(null, '') })

  function showOnPhone(document: Document) {
    const handlers = { onPreview: vi.fn(), onRename: vi.fn(), onToggleFavourite: vi.fn(), onDelete: vi.fn() }
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider><MemoryRouter><DocumentRowMenu doc={document} {...handlers} /></MemoryRouter></ToastProvider>
      </QueryClientProvider>,
    )
    return handlers
  }

  it("opens an action sheet titled with the document's name, with the same actions in the same order and a Cancel row", async () => {
    showOnPhone(doc())
    await openMenu('synthetic-broadband-bill')
    const sheet = screen.getByRole('dialog', { name: 'synthetic-broadband-bill' })
    expect(within(sheet).getAllByRole('button').map(b => b.textContent)).toEqual(['Open', 'Preview', 'Rename', 'Star', 'Read details again', 'Delete', 'Cancel'])
    expect(within(sheet).getByRole('button', { name: 'Delete' })).toHaveClass('text-destructive')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('closes on Cancel without acting', async () => {
    const handlers = showOnPhone(doc())
    await openMenu('synthetic-broadband-bill')
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await new Promise(r => setTimeout(r, 450))
    for (const handler of Object.values(handlers)) expect(handler).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('stars, previews and deletes through the same handlers as the desktop menu', async () => {
    const handlers = showOnPhone(doc({ is_favourite: true } as Partial<Document>))
    for (const [label, handler] of [['Remove star', handlers.onToggleFavourite], ['Preview', handlers.onPreview], ['Delete', handlers.onDelete]] as const) {
      await openMenu('synthetic-broadband-bill')
      await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: label }))
      await waitFor(() => expect(handler).toHaveBeenCalledTimes(1))
    }
  })
})
