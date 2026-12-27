// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DocBotActivity } from './DocBotActivity'
import type { useDocBotActivity } from '@/lib/useDocBotActivity'
import { getDocument, type Document, type ReminderProposal } from '@/lib/api'
import { attentionFixture } from '@/lib/overviewFixture'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, getDocument: vi.fn() }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
const empty: ReturnType<typeof useDocBotActivity> = {
  status: 'All caught up', led: 'clear', attention: [], pending: [], needsYou: [], needsApproval: false, upcoming: [], people: [], householdBill: undefined, suggestions: [],
}
it('omits groups without records', () => {
  render(<MemoryRouter><DocBotActivity activity={empty}/></MemoryRouter>)
  expect(screen.queryByRole('heading')).toBeNull()
})
it('shows the exact pending details and routes both actions to the bill', () => {
  const doc = {id:'october',title:'October electricity bill'} as Document
  const proposal = {id:'p1', details:{bill_revision:2,amount_due:'123.47',due_date:'2026-11-23',remind_on:'2026-11-21',
    split:{split_number:3,total:'123.47',shares:[{housemate_id:'a',label:'Aoife',amount:'30.87'}]}}} as ReminderProposal
  render(<MemoryRouter><DocBotActivity activity={{...empty,pending:[{doc,proposal}]}}/></MemoryRouter>)
  const card = within(screen.getByRole('article'))
  expect(card.getByText(/Remind on/)).toHaveTextContent('21 November 2026')
  expect(card.getByText(/€123.47/)).toHaveTextContent('23 November 2026')
  expect(card.getByText(/Revision 2/)).toHaveTextContent('Split 3')
  expect(card.getByText(/Aoife/)).toHaveTextContent('€30.87')
  expect(card.getByRole('link',{name:'Open bill to see its status'})).toHaveAttribute('href','/app/documents/october')
  expect(card.getByRole('link',{name:'Review in bill'})).toHaveAttribute('href','/app/documents/october#bill-reminder-heading')
  expect(card.queryByRole('button')).toBeNull()
})

const reminder = attentionFixture('reminder_pending', 'october', 'October electricity bill', { proposal_id: 'p1', date: '2026-11-21', amount_due: '123.47' })
function renderFromOverview() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter><DocBotActivity activity={{ ...empty, attention: [reminder], pending: [{ item: reminder }], needsApproval: true }}/></MemoryRouter>
    </QueryClientProvider>,
  )
}
function expectFallback() {
  const card = within(screen.getByRole('article'))
  expect(card.getByText('October electricity bill')).toBeInTheDocument()
  expect(card.getByText(/Remind on/)).toHaveTextContent('21 November 2026')
  expect(card.getByText('€123.47')).toBeInTheDocument()
  expect(card.queryByText(/Revision/)).not.toBeInTheDocument()
  expect(card.getByRole('link', { name: 'Open bill to see its status' })).toHaveAttribute('href', '/app/documents/october')
  expect(card.getByRole('link', { name: 'Review in bill' })).toHaveAttribute('href', '/app/documents/october#bill-reminder-heading')
}

it('shows the overview facts and both links while the bill loads, then the full card from the matching proposal', async () => {
  let finish!: (doc: Document) => void
  vi.mocked(getDocument).mockReturnValue(new Promise(resolve => { finish = resolve }))
  renderFromOverview()
  expectFallback()
  expect(getDocument).toHaveBeenCalledWith('october')
  finish({ id: 'october', title: 'October electricity bill', reminder_proposals: [
    { id: 'old', status: 'pending', inputs_changed: null, details: { bill_revision: 1, amount_due: '99.00', due_date: '2026-11-20', remind_on: '2026-11-18', split: null } },
    { id: 'p1', status: 'pending', inputs_changed: null, details: { bill_revision: 2, amount_due: '123.47', due_date: '2026-11-23', remind_on: '2026-11-21',
      split: { split_number: 3, total: '123.47', shares: [{ housemate_id: 'a', label: 'Aoife', amount: '30.87' }] } } },
  ] } as unknown as Document)
  expect(await screen.findByText(/Revision 2/)).toHaveTextContent('Split 3')
  const card = within(screen.getByRole('article'))
  expect(card.getByText(/€123.47/)).toHaveTextContent('23 November 2026')
  expect(card.getByText(/Aoife/)).toHaveTextContent('€30.87')
})

it.each([
  ['saved', { status: 'saved', inputs_changed: null }],
  ['changed since it was proposed', { status: 'pending', inputs_changed: 'revision_changed' }],
])('keeps the overview facts when the cached proposal is %s, never showing it as awaiting approval', async (_name, state) => {
  vi.mocked(getDocument).mockResolvedValue({ id: 'october', title: 'October electricity bill', reminder_proposals: [
    { id: 'p1', ...state, details: { bill_revision: 2, amount_due: '123.47', due_date: '2026-11-23', remind_on: '2026-11-21', split: null } },
  ] } as unknown as Document)
  renderFromOverview()
  await vi.waitFor(() => expect(getDocument).toHaveBeenCalled())
  await new Promise(resolve => setTimeout(resolve, 20))
  expectFallback()
})

it('keeps the overview facts and both links when the bill cannot be loaded', async () => {
  vi.mocked(getDocument).mockRejectedValue(new Error('offline'))
  renderFromOverview()
  await vi.waitFor(() => expect(getDocument).toHaveBeenCalled())
  await new Promise(resolve => setTimeout(resolve, 20))
  expectFallback()
})

it('lists the other attention first, under "Needs you", each linking to its exact place', () => {
  const bill = attentionFixture('bill_unconfirmed', 'bb', 'October broadband bill')
  const kettle = attentionFixture('warranty_ending', 'k', 'Kettle receipt', { date: '2026-12-01' })
  render(<MemoryRouter><DocBotActivity activity={{...empty, attention: [bill, kettle], needsYou: [bill, kettle]}}/></MemoryRouter>)
  expect(screen.getAllByRole('heading').map(h => h.textContent)).toEqual(['Needs you'])
  expect(screen.getByRole('link', { name: 'October broadband bill' })).toHaveAttribute('href', '/app/documents/bb#bill-review-heading')
  expect(screen.getByText('Needs confirming')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Kettle receipt' })).toHaveAttribute('href', '/app/documents/k')
  expect(screen.getByText('Warranty ends 1 December 2026')).toBeInTheDocument()
})

it('lists what is coming up, saying when a due date is not confirmed', () => {
  render(<MemoryRouter><DocBotActivity activity={{...empty, upcoming: [
    { kind: 'bill_due', document_id: 'bb', title: 'October broadband bill', date: '2026-11-28', amount_due: '45.00', confirmed: false, source: null },
    { kind: 'renewal', document_id: 'car', title: 'Car insurance', date: '2026-12-05', amount_due: null, confirmed: false, source: null },
    { kind: 'warranty_end', document_id: 'k', title: 'Kettle receipt', date: '2026-12-10', amount_due: null, confirmed: true, source: null },
  ]}}/></MemoryRouter>)
  expect(screen.getByRole('heading', { name: 'Coming up' })).toBeInTheDocument()
  expect(screen.getByText('Due 28 November 2026 · €45.00 · Not confirmed')).toBeInTheDocument()
  expect(screen.getByText('Renews 5 December 2026')).toBeInTheDocument()
  expect(screen.getByText('Warranty ends 10 December 2026')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Car insurance' })).toHaveAttribute('href', '/app/documents/car')
})
