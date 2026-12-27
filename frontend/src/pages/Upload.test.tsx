// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, cleanup, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query'
import { uploadDocument, type Document } from '@/lib/api'
import { ToastProvider } from '@/components/Toast'
import { EmptyVault } from '@/components/overview/EmptyVault'
import { endSession } from '@/lib/session'
import UploadPage from './Upload'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, uploadDocument: vi.fn() }
})

// The toasts' own hidden live regions (Toast.tsx), not any region the page keeps for itself.
const toastStatus = () => document.querySelector('div.sr-only[role="status"]')
const toastAlert = () => document.querySelector('div.sr-only[role="alert"]')

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>
}

function renderUpload(queryClient = new QueryClient()) {
  const view = render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/app/upload']}>
          <Where />
          <Routes>
            <Route path="/app/upload" element={<UploadPage />} />
            <Route path="*" element={null} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { ...view, queryClient }
}

async function uploadOneFile(container: HTMLElement, file = new File(['x'], 'bill.pdf', { type: 'application/pdf' })) {
  vi.mocked(uploadDocument).mockResolvedValue({ id: 'doc-1' } as Document)
  const input = container.querySelector('input[type="file"]') as HTMLInputElement
  await userEvent.upload(input, file)
  await userEvent.click(screen.getByRole('button', { name: /^Upload/ }))
  await screen.findByText('Upload Complete!')
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.clearAllMocks()
})

describe('UploadPage', () => {
  it.each(['away', 'active'])('replaces a slow first list load after uploading while %s', async state => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } })
    let finish!: () => void
    const queryFn = vi.fn(async () => ['doc-1']).mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve([])
    }))
    const list = new QueryObserver(client, { queryKey: ['documents'], queryFn })
    const leave = list.subscribe(() => {})
    if (state === 'away') leave()
    const { container } = renderUpload(client)
    await uploadOneFile(container)
    finish()
    await waitFor(() => expect(client.isFetching()).toBe(0))
    const unsubscribe = list.subscribe(() => {})
    await waitFor(() => expect(list.getCurrentResult().data).toEqual(['doc-1']))
    expect(list.getCurrentResult().fetchStatus).toBe('idle')
    unsubscribe()
    leave()
  })

  it('view documents opens the documents list', async () => {
    const { container } = renderUpload()
    await uploadOneFile(container)
    await userEvent.click(screen.getByRole('button', { name: /View Documents/ }))
    // The navigation waits a tick for any closing sheet to give back its history entry (review M1).
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/app/documents'))
  })

  it('a finished upload refreshes the cached list', async () => {
    const queryClient = new QueryClient()
    queryClient.setQueryData(['documents'], { documents: [], total: 0 }, { updatedAt: Date.now() })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const { container } = renderUpload(queryClient)
    expect(queryClient.getQueryState(['documents'])?.isInvalidated).toBe(false)

    await uploadOneFile(container)

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['documents'] }))
    expect(queryClient.getQueryState(['documents'])?.isInvalidated).toBe(true)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['overview'] })
  })
})

it('keeps the file available to retry after a failed upload', async () => {
  vi.mocked(uploadDocument).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({id:'doc-1'} as Document)
  const {container} = renderUpload()
  await userEvent.upload(container.querySelector('input[type=file]')!,new File(['x'],'bill.pdf',{type:'application/pdf'}))
  await userEvent.click(screen.getByRole('button',{name:'Upload'}))
  expect(await screen.findByText('Could not read this file')).toBeVisible()
  await userEvent.click(screen.getByRole('button',{name:'Try again'}))
  expect(await screen.findByRole('heading',{name:'Upload Complete!'})).toBeVisible()
})

describe('queue dedupe', () => {
  const pdf = (name: string, body = 'x', lastModified = 1000) => new File([body], name, { type: 'application/pdf', lastModified })
  const four = () => ['a', 'b', 'c', 'd'].map(n => pdf(n + '.pdf'))
  const input = (c: HTMLElement) => c.querySelector('input[type=file]') as HTMLInputElement

  it('choosing the same four files twice queues four and says so', async () => {
    const { container } = renderUpload()
    await userEvent.upload(input(container), four())
    await userEvent.upload(input(container), four())
    expect(screen.getByRole('heading', { name: 'Files (4)' })).toBeVisible()
    expect(screen.getByText('4 files are already in the queue.')).toBeVisible()
  })

  it('names the file when one repeat is skipped', async () => {
    const { container } = renderUpload()
    await userEvent.upload(input(container), pdf('bill.pdf'))
    await userEvent.upload(input(container), pdf('bill.pdf'))
    expect(screen.getByRole('heading', { name: 'Files (1)' })).toBeVisible()
    expect(screen.getByText('bill.pdf is already in the queue.')).toBeVisible()
  })

  it('announces an unsupported file and a duplicate once, in the page status line only', async () => {
    const { container } = renderUpload()
    const pageStatus = () => container.querySelector('p.sr-only[role="status"]')
    const silent = () => {
      expect(toastStatus()).toBeEmptyDOMElement()
      expect(toastAlert()).toBeEmptyDOMElement()
    }
    await userEvent.upload(input(container), new File(['x'], 'notes.txt', { type: 'text/plain' }), { applyAccept: false })
    expect(pageStatus()).toHaveTextContent('1 unsupported file skipped.')
    expect(document.querySelector('.toast-stack')).toHaveTextContent('Only images and PDFs are supported')
    silent()
    await userEvent.upload(input(container), pdf('bill.pdf'))
    await userEvent.upload(input(container), pdf('bill.pdf'))
    expect(pageStatus()).toHaveTextContent('1 duplicate skipped.')
    expect(document.querySelector('.toast-stack')).toHaveTextContent('bill.pdf is already in the queue.')
    silent()
  })

  it('queues a file once when a selection repeats it', async () => {
    const { container } = renderUpload()
    await userEvent.upload(input(container), [pdf('bill.pdf'), pdf('bill.pdf'), pdf('other.pdf')])
    expect(screen.getByRole('heading', { name: 'Files (2)' })).toBeVisible()
    expect(screen.getByText('bill.pdf is already in the queue.')).toBeVisible()
  })

  it('still queues a file with the same name but a different size', async () => {
    const { container } = renderUpload()
    await userEvent.upload(input(container), pdf('bill.pdf', 'x'))
    await userEvent.upload(input(container), pdf('bill.pdf', 'xy'))
    expect(screen.getByRole('heading', { name: 'Files (2)' })).toBeVisible()
    expect(screen.queryByText(/already in the queue/)).toBeNull()
  })

  it('allows the same file again after Upload More', async () => {
    const { container } = renderUpload()
    await uploadOneFile(container, pdf('bill.pdf'))
    await userEvent.click(screen.getByRole('button', { name: 'Upload More' }))
    await userEvent.upload(input(container), pdf('bill.pdf'))
    expect(screen.getByRole('heading', { name: 'Files (1)' })).toBeVisible()
    expect(screen.queryByText(/already in the queue/)).toBeNull()
  })

  it('uploads each of the four files once', async () => {
    vi.mocked(uploadDocument).mockResolvedValue({ id: 'doc-1' } as Document)
    const { container } = renderUpload()
    await userEvent.upload(input(container), four())
    await userEvent.upload(input(container), four())
    await userEvent.click(screen.getByRole('button', { name: 'Upload All (4)' }))
    await screen.findByText('Upload Complete!')
    expect(uploadDocument).toHaveBeenCalledTimes(4)
  })
})

describe('files handed over from the Overview', () => {
  it.each([true, false])('announces rejected files and counts actual additions and duplicates (mixed %s)', async mixed => {
    const file = new File(['x'], 'bill.pdf', { type: 'application/pdf' })
    const files = [new File(['x'], 'notes.txt', { type: 'text/plain' }), ...(mixed ? [file, file] : [])]
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/app']}>
            <Routes>
              <Route path="/app" element={<EmptyVault />} />
              <Route path="/app/upload" element={<UploadPage />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    )
    fireEvent.drop(screen.getByRole('region', { name: 'Add your first document' }), { dataTransfer: { files } })
    const status = document.querySelector('p[role="status"]')
    expect(status).toHaveTextContent('1 unsupported file skipped.')
    if (mixed) {
      expect(status).toHaveTextContent('1 file added to the queue.')
      expect(status).toHaveTextContent('1 duplicate skipped.')
      expect(screen.getByRole('region', { name: 'Upload queue' })).toHaveTextContent('Files (1)')
    } else {
      expect(status).not.toHaveTextContent('added')
      expect(screen.queryByRole('region', { name: 'Upload queue' })).toBeNull()
    }
  })

  it('queues each handed file once and clears the hand-off', async () => {
    const files = [new File(['a'], 'bill.pdf', { type: 'application/pdf' }), new File(['b'], 'receipt.png', { type: 'image/png' })]
    function State() { return <p data-testid="handed">{useLocation().state === null ? 'cleared' : 'held'}</p> }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <MemoryRouter initialEntries={[{ pathname: '/app/upload', state: { files } }]}>
            <State />
            <Routes><Route path="/app/upload" element={<UploadPage />} /></Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    )
    const queue = await screen.findByRole('region', { name: 'Upload queue' })
    expect(queue).toHaveTextContent('Files (2)')
    expect(document.querySelector('p[role="status"]')).toHaveTextContent('2 files added to the queue.')
    expect(screen.getAllByText('bill.pdf')).toHaveLength(1)
    expect(screen.getAllByText('receipt.png')).toHaveLength(1)
    await waitFor(() => expect(screen.getByTestId('handed')).toHaveTextContent('cleared'))
  })
})

describe('the heading on phones (plan PR 7)', () => {
  it('keeps "Upload Documents" as its one h1, sr-only on phones where the top bar shows Upload (Revision 3)', () => {
    renderUpload()
    expect(document.querySelectorAll('h1')).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1, name: 'Upload Documents' })).toHaveClass('max-lg:sr-only', 'lg:text-3xl')
  })
})

describe('an upload queue whose session ends', () => {
  const token = (sub: string) => 'h.' + btoa(JSON.stringify({ sub })) + '.s'
  it.each([['someone else signs in', token('b1')], ['the owner signs out', null], ['the same person signs out and in again', token('a1')]])('stops before the next file when %s', async (_, next) => {
    localStorage.setItem('token', token('a1'))
    let finish!: () => void
    vi.mocked(uploadDocument).mockReset().mockImplementation(() => new Promise(resolve => { finish = () => resolve({ id: 'doc-1' } as Document) }))
    const { container, queryClient } = renderUpload()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const files = ['one.pdf', 'two.pdf', 'three.pdf'].map(name => new File(['x'], name, { type: 'application/pdf' }))
    await userEvent.upload(container.querySelector('input[type="file"]') as HTMLInputElement, files)
    await userEvent.click(screen.getByRole('button', { name: /^Upload All/ }))
    endSession()
    if (next) localStorage.setItem('token', next)
    else localStorage.removeItem('token')
    finish()
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(uploadDocument).toHaveBeenCalledTimes(1)
    expect(invalidate).not.toHaveBeenCalled()
  })
})
