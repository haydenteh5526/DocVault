// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { act, render, screen, cleanup, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiError, approveReminder, cancelReminder, getDocument, type Document, type ReminderDetails, type ReminderProposal } from '@/lib/api'
import { ReminderCard } from './ReminderCard'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, getDocument: vi.fn(), approveReminder: vi.fn(), cancelReminder: vi.fn() }
})

const DOC = 'doc-1'
const TITLE = 'October electricity bill'
const details: ReminderDetails = {
  bill_revision: 1,
  amount_due: '123.47',
  due_date: '2099-11-23',
  billing_period_start: '2099-10-01',
  billing_period_end: '2099-10-31',
  days_before_due: 2,
  remind_on: '2099-11-21',
  split: {
    split_number: 3,
    total: '123.47',
    shares: [
      { housemate_id: 'h1', label: 'Aoife', amount: '73.47', days_home: 31 },
      { housemate_id: 'h2', label: 'Ben', amount: '50.00', days_home: 21 },
    ],
  },
}
const pending: ReminderProposal = {
  id: 'p1',
  document_id: DOC,
  proposal_number: 1,
  action: 'bill_reminder',
  source: 'assistant',
  status: 'pending',
  inputs_changed: null,
  details,
  reminder: null,
  history: [],
  created_at: '2026-11-17T10:00:00',
  decided_at: null,
}
const saved: ReminderProposal = {
  ...pending,
  status: 'saved',
  reminder: { id: 'r1', proposal_id: 'p1', remind_on: '2099-11-21', created_at: '2026-11-17T10:05:00' },
}
const cancelled: ReminderProposal = { ...pending, status: 'cancelled' }
const stale: ReminderProposal = { ...pending, status: 'stale', inputs_changed: 'revision_changed' }
const otherSaved: ReminderProposal = { ...saved, id: 'p0', proposal_number: 0 }

const bill = (...proposals: ReminderProposal[]) => ({ id: DOC, title: TITLE, reminder_proposals: proposals }) as Document
const down = () => new ApiError(500, 'Server error')

let client: QueryClient
beforeEach(() => {
  // The shared client's 30 seconds, so a cached bill would be trusted if the card let it.
  client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retryDelay: 1, refetchOnWindowFocus: false } } })
})
afterEach(() => {
  cleanup()
  onlineManager.setOnline(true)
  vi.resetAllMocks()
})

function show(proposal: ReminderProposal = pending) {
  const onOpenDocument = vi.fn()
  render(
    <QueryClientProvider client={client}>
      <ReminderCard documentId={DOC} title={TITLE} proposal={proposal} onOpenDocument={onOpenDocument} />
    </QueryClientProvider>,
  )
  return { onOpenDocument, user: userEvent.setup() }
}
const card = () => screen.getByRole('region', { name: 'Reminder proposal' })
const buttons = () => within(card()).queryAllByRole('button').map(b => b.textContent)
const button = (name: string) => within(card()).getByRole('button', { name })
const line = (text: string) => within(card()).findByText(text)
const focusWindow = () => act(async () => { window.dispatchEvent(new Event('visibilitychange')) })

const WAITING = 'Proposal 1 · not saved yet'
const SAVED = 'Saved · reminder for 21 November 2099'
const DELETED = 'This bill has been deleted.'
const UNREADABLE = 'Could not check this reminder.'
const DECIDE = ['Approve and save', 'Cancel proposal', 'Open bill']
const NOTHING_SENT = 'Nothing is sent to anyone. The reminder is saved in your account only.'

describe('ReminderCard states', () => {
  it.each<[string, ReminderProposal[], string | null, string, string[]]>([
    ['waiting', [pending], 'Requires approval', WAITING, DECIDE],
    ['approved', [saved], 'Saved', SAVED, ['Open bill']],
    ['approved, then the bill changed', [{ ...saved, inputs_changed: 'revision_changed' }], 'Saved',
      `${SAVED}. The confirmed bill changed after it was proposed. This reminder still shows the values it was saved with.`, ['Open bill']],
    ['approved, then the split changed', [{ ...saved, inputs_changed: 'split_changed' }], 'Saved',
      `${SAVED}. The saved split changed after it was proposed. This reminder still shows the values it was saved with.`, ['Open bill']],
    ['cancelled', [cancelled], 'Cancelled', 'Proposal 1 was cancelled. No reminder was saved.', ['Open bill']],
    ['cancelled beside another saved reminder', [cancelled, otherSaved], 'Cancelled', 'Proposal 1 was cancelled. Your saved reminder is unchanged.', ['Open bill']],
    ['out of date', [stale], 'Out of date',
      'Proposal 1 is out of date and was not saved. The confirmed bill changed after it was proposed. Ask again for a new one.', ['Open bill']],
    ['out of date beside another saved reminder', [{ ...stale, inputs_changed: 'split_changed' }, otherSaved], 'Out of date',
      'Proposal 1 is out of date and was not saved. The saved split changed after it was proposed. Your saved reminder is unchanged. Ask again for a new one.', ['Open bill']],
  ])('%s', async (_, proposals, badge, text, expected) => {
    vi.mocked(getDocument).mockResolvedValue(bill(...proposals))
    show()
    expect(await line(text)).toBeInTheDocument()
    expect(buttons()).toEqual(expected)
    if (badge) expect(within(card()).getByText(badge, { exact: true })).toBeInTheDocument()
    expect(within(card()).getByText('€123.47 (revision 1)')).toBeInTheDocument()
    expect(within(card()).queryAllByText(NOTHING_SENT)).toHaveLength(proposals[0].status === 'pending' ? 1 : 0)
    // Loading a long chat must not read out every old card.
    expect(within(card()).queryByRole('status')).toBeNull()
    expect(within(card()).queryByRole('alert')).toBeNull()
  })

  it('shows the saved copy without buttons to decide until the first read finishes', async () => {
    let finish!: (doc: Document) => void
    vi.mocked(getDocument).mockReturnValue(new Promise(resolve => { finish = resolve }))
    // The cached bill says the proposal is waiting; that is not the server saying so now.
    client.setQueryData(['document', DOC], bill(pending))
    show()
    expect(within(card()).getByText('Checking this reminder…')).toBeInTheDocument()
    expect(within(card()).getByText('€123.47 (revision 1)')).toBeInTheDocument()
    expect(buttons()).toEqual(['Open bill'])
    // Room is held for a waiting proposal, unseen and unread, so nothing moves under the pointer when it arrives.
    for (const held of ['Requires approval', 'Approve and save', 'Cancel proposal', NOTHING_SENT]) {
      expect(within(card()).getByText(held).closest('[aria-hidden="true"]')).toHaveClass('invisible')
    }
    await act(async () => finish(bill(cancelled)))
    expect(await line('Proposal 1 was cancelled. No reminder was saved.')).toBeInTheDocument()
    expect(buttons()).toEqual(['Open bill'])
  })

  it('says the bill was deleted, without a second read, and offers nothing', async () => {
    vi.mocked(getDocument).mockRejectedValue(new ApiError(404, 'Not found'))
    client.setQueryData(['document', DOC], bill(pending))
    show()
    expect(await line(DELETED)).toBeInTheDocument()
    expect(getDocument).toHaveBeenCalledTimes(1)
    expect(buttons()).toEqual([])
    expect(card().querySelector('dl')).toBeNull()
    expect(within(card()).queryByText('Requires approval')).toBeNull()
  })

  it('offers Try again when the state cannot be read, even with a waiting proposal in the cache', async () => {
    vi.mocked(getDocument).mockRejectedValue(down())
    client.setQueryData(['document', DOC], bill(pending))
    const { user } = show()
    expect(await line(UNREADABLE)).toBeInTheDocument()
    expect(within(card()).queryByText('Requires approval')).toBeNull()
    expect(within(card()).getByText('€123.47 (revision 1)')).toBeInTheDocument()
    expect(buttons()).toEqual(['Try again', 'Open bill'])

    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    await user.click(button('Try again'))
    expect(await line(WAITING)).toHaveFocus()
    expect(buttons()).toEqual(DECIDE)
  })

  it('offers Try again instead of the buttons when offline', async () => {
    onlineManager.setOnline(false)
    client.setQueryData(['document', DOC], bill(pending))
    show()
    expect(await line(UNREADABLE)).toBeInTheDocument()
    expect(buttons()).toEqual(['Try again', 'Open bill'])
  })

  it('never calls a loaded bill without the proposal deleted (test 7)', async () => {
    let finish!: (doc: Document) => void
    vi.mocked(getDocument).mockReturnValue(new Promise(resolve => { finish = resolve }))
    client.setQueryData(['document', DOC], bill())
    show()
    expect(within(card()).getByText('Checking this reminder…')).toBeInTheDocument()
    await act(async () => finish(bill()))
    expect(await line(UNREADABLE)).toBeInTheDocument()
    expect(within(card()).queryByText(DELETED)).toBeNull()
    expect(buttons()).toEqual(['Try again', 'Open bill'])
  })

  it('says when the reminder date has passed, and when no split is included', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill({ ...pending, details: { ...details, remind_on: '2020-01-02', split: null } }))
    show()
    await line(WAITING)
    expect(within(card()).getByText('This date has already passed.')).toBeInTheDocument()
    expect(within(card()).getByText('No split is included.')).toBeInTheDocument()
  })

  it('opens its own bill', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill(saved))
    const { user, onOpenDocument } = show()
    await line(SAVED)
    await user.click(button('Open bill'))
    expect(onOpenDocument).toHaveBeenCalledWith(DOC)
  })
})

describe('ReminderCard decisions', () => {
  it('shows every detail an approval saves and sends exactly those (test 2)', async () => {
    // The copy kept with the message differs, so sending or showing it would be caught.
    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    vi.mocked(approveReminder).mockResolvedValue(saved)
    const { user } = show({ ...pending, details: { ...details, amount_due: '999.99', split: null } })
    await line(WAITING)
    const rows = [...card().querySelectorAll('dt')].map(dt => [dt.textContent, dt.nextElementSibling!.textContent])
    expect(rows).toEqual([
      ['Bill', TITLE],
      ['Amount due', '€123.47 (revision 1)'],
      ['Due date', '23 November 2099'],
      ['Billing period', '1 October 2099 – 31 October 2099'],
      ['Remind on', '21 November 2099(2 days before the due date)'],
      ['Split', 'Split 3, total €123.47Aoife, 31 days at home€73.47Ben, 21 days at home€50.00'],
    ])
    vi.mocked(getDocument).mockResolvedValue(bill(saved))
    await user.click(button('Approve and save'))
    expect(approveReminder).toHaveBeenCalledWith(DOC, 'p1', details)
    expect(await line(SAVED)).toBeInTheDocument()
  })

  it('sends one request for a double click (test 3)', async () => {
    let finish!: (p: ReminderProposal) => void
    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    vi.mocked(approveReminder).mockReturnValue(new Promise(resolve => { finish = resolve }))
    const { user } = show()
    await line(WAITING)
    await user.dblClick(button('Approve and save'))
    expect(button('Approve and save')).toBeDisabled()
    expect(button('Cancel proposal')).toBeDisabled()
    vi.mocked(getDocument).mockResolvedValue(bill(saved))
    await act(async () => finish(saved))
    await line(SAVED)
    expect(approveReminder).toHaveBeenCalledTimes(1)
    expect(cancelReminder).not.toHaveBeenCalled()
  })

  it.each([
    ['Approve and save', saved, SAVED],
    ['Cancel proposal', cancelled, 'Proposal 1 was cancelled. No reminder was saved.'],
  ])('%s: moves focus to the result and refreshes the bill and Overview (test 6)', async (name, result, text) => {
    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    vi.mocked(approveReminder).mockResolvedValue(saved)
    vi.mocked(cancelReminder).mockResolvedValue(cancelled)
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    const { user } = show()
    await line(WAITING)
    vi.mocked(getDocument).mockResolvedValue(bill(result))
    await user.click(button(name))
    expect(await line(text)).toHaveFocus()
    expect(buttons()).toEqual(['Open bill'])
    expect(client.getQueryData<Document>(['document', DOC])?.reminder_proposals?.[0].status).toBe(result.status)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['document', DOC] })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['overview'] })
    if (name === 'Cancel proposal') expect(cancelReminder).toHaveBeenCalledWith(DOC, 'p1')
  })

  it('does not take focus from a message being typed while the approval runs', async () => {
    let finish!: (p: ReminderProposal) => void
    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    vi.mocked(approveReminder).mockReturnValue(new Promise(resolve => { finish = resolve }))
    render(<input aria-label="Message" />)
    const { user } = show()
    await line(WAITING)
    await user.click(button('Approve and save'))
    await user.click(screen.getByLabelText('Message'))
    await act(async () => finish(saved))
    await line(SAVED)
    expect(screen.getByLabelText('Message')).toHaveFocus()
  })

  it('a refused approval saves nothing, gives the reason and removes the buttons (test 4)', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    vi.mocked(approveReminder).mockRejectedValue(new ApiError(409, 'changed', 'proposal_stale'))
    const { user } = show()
    await line(WAITING)
    vi.mocked(getDocument).mockResolvedValue(bill(stale))
    await user.click(button('Approve and save'))
    expect(await line('Proposal 1 is out of date and was not saved. The confirmed bill changed after it was proposed. Ask again for a new one.')).toHaveFocus()
    expect(within(card()).getByRole('alert')).toHaveTextContent('The bill or its split changed after this was proposed. No reminder was saved.')
    expect(buttons()).toEqual(['Open bill'])
    expect(within(card()).queryByText('Saved')).toBeNull()
  })

  it('a refused cancellation shows the reminder that was saved elsewhere', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    vi.mocked(cancelReminder).mockRejectedValue(new ApiError(409, 'saved', 'already_saved'))
    const { user } = show()
    await line(WAITING)
    vi.mocked(getDocument).mockResolvedValue(bill(saved))
    await user.click(button('Cancel proposal'))
    expect(await line(SAVED)).toBeInTheDocument()
    expect(within(card()).getByRole('alert')).toHaveTextContent('This reminder was already saved. Nothing was changed.')
    expect(buttons()).toEqual(['Open bill'])
  })

  it.each([
    ['Approve and save', 'Could not confirm that the reminder was saved. Try again: approving again cannot save it twice.'],
    ['Cancel proposal', 'Could not cancel the proposal. Try again.'],
  ])('%s: any other failure keeps the buttons and returns focus to it (tests 4 and 6)', async (name, text) => {
    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    vi.mocked(approveReminder).mockRejectedValue(down())
    vi.mocked(cancelReminder).mockRejectedValue(down())
    const { user } = show()
    await line(WAITING)
    await user.click(button(name))
    const alert = await within(card()).findByRole('alert')
    expect(alert).toHaveTextContent(text)
    // Beside the button that has focus, not at the far end of a card taller than the chat.
    expect(alert.nextElementSibling).toContainElement(button(name))
    expect(buttons()).toEqual(DECIDE)
    await waitFor(() => expect(button(name)).toHaveFocus())
    expect(button(name)).toBeEnabled()
  })

  it('drops "could not confirm" once the server says the reminder was saved', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    vi.mocked(approveReminder).mockRejectedValue(new TypeError('network'))
    const { user } = show()
    await line(WAITING)
    await user.click(button('Approve and save'))
    await within(card()).findByRole('alert')
    vi.mocked(getDocument).mockResolvedValue(bill(saved))
    await focusWindow()
    expect(await line(SAVED)).toBeInTheDocument()
    expect(within(card()).queryByRole('alert')).toBeNull()
  })

  it('shows a decision made in another tab when the window gets focus (test 5)', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    show()
    await line(WAITING)
    vi.mocked(getDocument).mockResolvedValue(bill(saved))
    await focusWindow()
    expect(await line(SAVED)).toBeInTheDocument()
    expect(buttons()).toEqual(['Open bill'])
  })

  it('takes the buttons away when a later read fails', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    show()
    await line(WAITING)
    vi.mocked(getDocument).mockRejectedValue(down())
    await focusWindow()
    expect(await line(UNREADABLE)).toBeInTheDocument()
    expect(buttons()).toEqual(['Try again', 'Open bill'])
  })

  it.each(['Approve and save', 'Cancel proposal'])('%s: a 404 means the bill was deleted (test 8)', async name => {
    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    vi.mocked(approveReminder).mockRejectedValue(new ApiError(404, 'Not found'))
    vi.mocked(cancelReminder).mockRejectedValue(new ApiError(404, 'Not found'))
    const { user } = show()
    await line(WAITING)
    await user.click(button(name))
    expect(await line(DELETED)).toHaveFocus()
    expect(buttons()).toEqual([])
  })

  it('a refusal followed by a failed read leaves only Load latest and Open bill (test 9)', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    vi.mocked(approveReminder).mockRejectedValue(new ApiError(409, 'changed', 'proposal_stale'))
    const { user } = show()
    await line(WAITING)
    vi.mocked(getDocument).mockRejectedValue(down())
    await user.click(button('Approve and save'))
    await waitFor(() => expect(buttons()).toEqual(['Load latest', 'Open bill']))
    expect(within(card()).getByRole('alert')).toHaveTextContent(
      'The bill or its split changed after this was proposed. No reminder was saved. The latest version could not be loaded.')
    expect(within(card()).getByText('Requires approval')).toBeInTheDocument()
    expect(button('Load latest')).toHaveFocus()
    expect(within(card()).getByRole('alert').nextElementSibling).toContainElement(button('Load latest'))

    vi.mocked(getDocument).mockResolvedValue(bill(stale))
    await user.click(button('Load latest'))
    expect(await line('Proposal 1 is out of date and was not saved. The confirmed bill changed after it was proposed. Ask again for a new one.')).toHaveFocus()
    expect(buttons()).toEqual(['Open bill'])
  })

  it('a refusal while offline never gives the approve button back', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    vi.mocked(approveReminder).mockImplementation(async () => {
      onlineManager.setOnline(false)
      throw new ApiError(409, 'changed', 'proposal_stale')
    })
    const { user } = show()
    await line(WAITING)
    await user.click(button('Approve and save'))
    await waitFor(() => expect(buttons()).toEqual(['Load latest', 'Open bill']))
  })

  it('a saved result stays saved when the next read fails or is out of date (test 9)', async () => {
    vi.mocked(getDocument).mockResolvedValue(bill(pending))
    vi.mocked(approveReminder).mockResolvedValue(saved)
    const { user } = show()
    await line(WAITING)
    vi.mocked(getDocument).mockRejectedValue(down())
    await user.click(button('Approve and save'))
    expect(await line(SAVED)).toBeInTheDocument()
    await waitFor(() => expect(client.getQueryState(['document', DOC])?.status).toBe('error'))
    expect(within(card()).getByText(SAVED)).toBeInTheDocument()
    expect(buttons()).toEqual(['Open bill'])

    // A read that left the server before the approval did cannot bring the buttons back.
    act(() => { client.setQueryData(['document', DOC], bill(pending)) })
    expect(within(card()).getByText(SAVED)).toBeInTheDocument()
    expect(buttons()).toEqual(['Open bill'])
  })
})
