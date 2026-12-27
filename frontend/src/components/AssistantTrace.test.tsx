// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it } from 'vitest'
import type { TraceStep } from '@/lib/api'
import { AssistantTrace } from './AssistantTrace'

afterEach(cleanup)

const read: TraceStep = { kind: 'understood', text: 'Read your request with the keyword rules.', documents: [] }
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
  const first = screen.getByText('How DocBot did this · 1 step')
  expect(first.closest('details')).toHaveAttribute('open')
  rerender(replies(false))
  expect(first.closest('details')).not.toHaveAttribute('open')
  const current = screen.getByText('How DocBot did this · 2 steps').closest('details')!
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
  const summary = screen.getByText('How DocBot did this · 1 step')
  expect(summary.tagName).toBe('SUMMARY')
  summary.focus()
  expect(summary).toHaveFocus()
  await user.click(summary)
  expect(summary.parentElement).toHaveAttribute('open')
  await user.click(summary)
  expect(summary.parentElement).not.toHaveAttribute('open')
})
