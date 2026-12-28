// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import type { TraceStep } from '@/lib/api'
import { ASSISTANT_NAME } from '@/lib/assistant'
import { AssistantTrace } from './AssistantTrace'

vi.mock('@/lib/assistant', () => ({ ASSISTANT_NAME: 'Otto' }))

afterEach(cleanup)

const read: TraceStep = { kind: 'understood', text: 'Worked out what you asked by matching key words.', documents: [] }
const search: TraceStep = {
  kind: 'searched', text: 'Searched all your documents: 2 passages from 2 documents.',
  documents: [{ id: 'd1', title: 'Gas bill' }, { id: 'd2', title: 'Lease' }],
}

it('shows nothing for legacy replies or an empty trace', () => {
  const { container } = render(<><AssistantTrace latest /><AssistantTrace trace={[]} latest /></>)
  expect(container).toBeEmptyDOMElement()
})

it('opens only the latest reply and closes it when a newer one arrives', () => {
  const replies = (latest: boolean) => <MemoryRouter>
    <AssistantTrace trace={[read]} latest={latest} />
    {!latest && <AssistantTrace trace={[read, search]} latest />}
  </MemoryRouter>
  const { rerender } = render(replies(true))
  const first = screen.getByText(`How ${ASSISTANT_NAME} did this · 1 step`)
  expect(first.closest('details')).toHaveAttribute('open')
  rerender(replies(false))
  expect(first.closest('details')).not.toHaveAttribute('open')
  const current = screen.getByText(`How ${ASSISTANT_NAME} did this · 2 steps`).closest('details')!
  expect(current).toHaveAttribute('open')
  const list = within(current).getByRole('list')
  expect(list.tagName).toBe('OL')
  const items = within(list).getAllByRole('listitem')
  expect(items[0]).toHaveTextContent(read.text)
  expect(items[1]).toHaveTextContent(search.text)
  for (const { id, title } of search.documents) {
    expect(within(items[1]).getByRole('link', { name: title })).toHaveAttribute('href', `/app/documents/${id}`)
  }
})

it('keeps the native summary focusable and lets the reader toggle it', async () => {
  const user = userEvent.setup()
  render(<AssistantTrace trace={[read]} latest={false} />)
  const summary = screen.getByText(`How ${ASSISTANT_NAME} did this · 1 step`)
  expect(summary.tagName).toBe('SUMMARY')
  summary.focus()
  expect(summary).toHaveFocus()
  await user.click(summary)
  expect(summary.parentElement).toHaveAttribute('open')
  await user.click(summary)
  expect(summary.parentElement).not.toHaveAttribute('open')
})

it('uses compact rows on desktop and larger targets on narrow or touch screens', () => {
  const { container } = render(<MemoryRouter><AssistantTrace trace={[search]} latest /></MemoryRouter>)
  const targets = container.querySelectorAll('summary, a')
  expect(targets).toHaveLength(3)
  for (const target of targets) {
    expect(target).not.toHaveClass('min-h-11')
    expect(target).toHaveClass('max-lg:min-h-11', 'pointer-coarse:min-h-11')
  }
})

it('still shows a reply whose steps come from another version of the server', () => {
  const newer = [{ kind: 'something_new', text: 'Did something new.' }] as unknown as TraceStep[]
  render(<AssistantTrace trace={newer} latest />)
  expect(screen.getByRole('listitem')).toHaveTextContent('Did something new.')
})

it('hands a plain click on a document to the page, and leaves a click that opens a new tab to the browser', async () => {
  const user = userEvent.setup()
  const open = vi.fn()
  render(<MemoryRouter><AssistantTrace trace={[search]} latest onOpenDocument={open} /></MemoryRouter>)
  const link = screen.getByRole('link', { name: 'Lease' })
  await user.click(link)
  expect(open).toHaveBeenCalledExactlyOnceWith('d2')
  await user.keyboard('{Control>}')
  await user.click(link)
  expect(open).toHaveBeenCalledTimes(1)
})

it('gives the step that used the saved setting its own icon', () => {
  const used: TraceStep = { kind: 'used_setting', text: 'Used your setting: remind 2 days before the due date.', documents: [] }
  const { container } = render(<AssistantTrace trace={[read, used]} latest />)
  expect(screen.getAllByRole('listitem')[1]).toHaveTextContent(used.text)
  expect(container.querySelectorAll('li > svg')[1]).toHaveClass('lucide-settings')
})

it('is quieter than the answer above it', () => {
  const { container } = render(<AssistantTrace trace={[read]} latest />)
  expect(container.querySelector('details')).toHaveClass('text-xs', 'text-muted-foreground')
})

it('marks a withheld answer apart from a passed one by its saved result, and ticks neither', () => {
  const checked = (check?: TraceStep['check']): TraceStep => ({ kind: 'checked', text: 'Same text.', documents: [], check })
  const { container } = render(<AssistantTrace trace={[checked('passed'), checked('rejected'), checked('failed'), checked()]} latest />)
  const [passed, rejected, unclear, older] = [...container.querySelectorAll('li > svg')]
  expect(rejected).toHaveClass('lucide-clipboard-x')
  for (const icon of [passed, unclear, older]) expect(icon.innerHTML).toBe(passed.innerHTML)
  expect(passed.innerHTML).not.toBe(rejected.innerHTML)
  expect(container.querySelector('.lucide-clipboard-check')).toBeNull()
})

it('leaves out the search links when the reply already shows its sources, and keeps the others', () => {
  const bill: TraceStep = { kind: 'read_bill', text: 'Read the bill.', documents: [{ id: 'd3', title: 'Water bill' }] }
  render(<MemoryRouter><AssistantTrace trace={[search, bill]} latest sourcesShown /></MemoryRouter>)
  expect(screen.getByText(search.text)).toBeInTheDocument()
  expect(screen.getAllByRole('link').map(link => link.textContent)).toEqual(['Water bill'])
})
