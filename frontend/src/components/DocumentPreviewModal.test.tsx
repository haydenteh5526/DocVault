// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { getDocument, type Document } from '@/lib/api'
import { DocumentPreviewModal } from './DocumentPreviewModal'

vi.mock('@/lib/api', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/api')>(), getDocument: vi.fn(),
}))

afterEach(cleanup)

const fallback = JSON.stringify({
  overview: 'EXAMPLE ENERGY bill',
  key_topics: [],
  specifications: [],
  safety_warnings: [],
  quick_facts: [],
})

function show(overrides: Partial<Document>) {
  const doc = {
    id: 'd1',
    title: 'October bill',
    brand: null,
    model: null,
    document_type: null,
    raw_text: 'Total amount due: EUR 123.47',
    summary: fallback,
    file_size: 2048,
    image_url: null,
    processing_status: 'complete',
    created_at: '2026-11-11T10:00:00',
    links_at: Date.now(),
    ...overrides,
  } as Document
  return render(
    <MemoryRouter>
      <DocumentPreviewModal doc={doc} onClose={() => {}} />
    </MemoryRouter>,
  ).container
}

describe('DocumentPreviewModal', () => {
  it('quick preview shows the extracted text, not a placeholder summary', () => {
    const container = show({})
    expect(screen.getByText('Extracted text')).toBeInTheDocument()
    expect(screen.queryByText('Summary')).toBeNull()
    expect(container.textContent).not.toContain('{"')
    expect(screen.queryByText('Brand')).toBeNull()
    expect(screen.queryByText('Type')).toBeNull()
    expect(screen.queryByText('—')).toBeNull()
    expect(screen.getByText('Size')).toBeInTheDocument()
    expect(screen.getByText('Uploaded')).toBeInTheDocument()
  })

  it('quick preview shows a generated summary', () => {
    const container = show({
      summary: JSON.stringify({ overview: 'An electricity bill.', key_topics: ['Charges'] }),
      brand: 'Example Energy',
      document_type: 'bill',
    })
    expect(screen.getByText('Summary')).toBeInTheDocument()
    expect(screen.getByText('An electricity bill.')).toBeInTheDocument()
    expect(container.textContent).not.toContain('{"')
    expect(screen.queryByText('Extracted text')).toBeNull()
    expect(screen.getByText('Brand')).toBeInTheDocument()
    expect(screen.getByText('Type')).toBeInTheDocument()
  })
})

describe('a quick preview opened long after the list loaded', () => {
  const old = { links_at: Date.now() - 11 * 60_000, image_url: 'https://storage.test/old.png' }

  it('asks for a new link first', async () => {
    vi.mocked(getDocument).mockResolvedValueOnce({ image_url: 'https://storage.test/new.png', links_at: Date.now() } as Document)
    show(old)
    expect(screen.queryByAltText('October bill')).toBeNull()
    expect(await screen.findByAltText('October bill')).toHaveAttribute('src', 'https://storage.test/new.png')
  })

  it('says so when a new link cannot be had', async () => {
    vi.mocked(getDocument).mockRejectedValueOnce(new Error('offline'))
    show(old)
    expect(await screen.findByText('Could not open the original. Try again.')).toBeVisible()
  })
})

describe('DocumentPreviewModal on a phone (plan PR 7, Task 4)', () => {
  it('opens in a large sheet instead of a centred dialog', () => {
    const desktop = window.matchMedia
    window.matchMedia = vi.fn((query: string) => ({ matches: query.startsWith('not all and'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
    show({})
    const sheet = screen.getByRole('dialog', { name: 'Preview of October bill' })
    expect(sheet).toHaveClass('phone-sheet', 'phone-sheet-large')
    expect(screen.getByText('Extracted text')).toBeInTheDocument()
    window.matchMedia = desktop
    window.history.replaceState(null, '')
  })

  it('keeps the centred dialog on desktop, and locks the page scroll only while a document shows', () => {
    const { rerender } = render(<MemoryRouter><DocumentPreviewModal doc={null} onClose={() => {}} /></MemoryRouter>)
    expect(document.body.style.overflow).toBe('')
    rerender(<MemoryRouter><DocumentPreviewModal doc={{ id: 'd1', title: 'October bill', created_at: '2026-11-11T10:00:00', processing_status: 'complete' } as Document} onClose={() => {}} /></MemoryRouter>)
    expect(screen.queryByRole('dialog', { name: 'Preview of October bill' })).toBeInTheDocument()
    expect(screen.getByRole('dialog')).not.toHaveClass('phone-sheet')
    expect(document.body.style.overflow).toBe('hidden')
    rerender(<MemoryRouter><DocumentPreviewModal doc={null} onClose={() => {}} /></MemoryRouter>)
    expect(document.body.style.overflow).toBe('')
  })
})

describe('preview header and image (PR 7b, design review L1)', () => {
  it('joins only the subtitle parts that have values, with no stray dot', () => {
    show({ document_type: 'Bill' })
    expect(screen.getAllByText('Bill')[0].textContent).toBe('Bill')
    cleanup()
    show({ brand: 'Example Energy', document_type: 'Bill' })
    expect(screen.getByText('Example Energy · Bill')).toBeInTheDocument()
  })

  it('drops the image pane when the image cannot load, rather than leaving an empty band', () => {
    show({ image_url: 'https://storage.test/missing.png' })
    const img = screen.getByRole('img', { hidden: true, name: 'October bill' })
    expect(img).not.toHaveAttribute('loading', 'lazy')
    fireEvent.error(img)
    expect(screen.queryByRole('img', { hidden: true, name: 'October bill' })).toBeNull()
  })
  it('keeps the image pane hidden until the image has loaded, so no empty band shows (design review round 2)', () => {
    show({ image_url: 'https://storage.test/slow.png' })
    const img = screen.getByRole('img', { hidden: true, name: 'October bill' })
    expect(img.closest('[hidden]')).not.toBeNull()
    fireEvent.load(img)
    expect(img.closest('[hidden]')).toBeNull()
    expect(img).toBeVisible()
  })

  it('gives the header close button a 44 px target on phones', () => {
    show({})
    expect(screen.getByRole('button', { name: 'Close preview' })).toHaveClass('max-lg:size-11')
  })

  it('keeps each value next to its label with a fixed label column (design review round 3)', () => {
    show({})
    expect(screen.getByText('Uploaded').closest('dl')).toHaveClass('grid-cols-[6rem_1fr]')
  })
})
