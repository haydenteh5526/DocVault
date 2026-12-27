// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach, onTestFinished } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, waitFor, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, Link, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createConversation, deleteConversation, getConversation, getDocument, getHousemates, getOverview, renameConversation, sendMessage, togglePinConversation, type ConversationDetail, type Document, type ReminderProposal } from '@/lib/api'
import { overviewFixture } from '@/lib/overviewFixture'
import { ToastProvider } from '@/components/Toast'
import { AuthProvider } from '@/lib/auth'
import AskAI from './AskAI'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, getConversation: vi.fn(), createConversation: vi.fn(), sendMessage: vi.fn(), getDocument: vi.fn(), getHousemates: vi.fn(), deleteConversation: vi.fn(async () => undefined), togglePinConversation: vi.fn(async () => undefined), renameConversation: vi.fn(async () => undefined), getOverview: vi.fn(async () => overviewFixture()) }
})

// jsdom has no scrollIntoView, which the chat calls after every message.
Element.prototype.scrollIntoView = vi.fn()

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const QUESTION = "Delete this conversation? This can't be undone."
/** The app's own confirmation (Revision 5): a small dialog on desktop, an action sheet on a phone. */
const confirmBox = () => screen.findByRole('alertdialog', { name: QUESTION })
const confirmSheet = () => screen.findByRole('dialog', { name: QUESTION })

const DRAFT = 'Subject: Question about October electricity bill\n\nHello, I have a question about the amount due.'

function conversation(id: string): ConversationDetail {
  return {
    id,
    title: `Conversation ${id}`,
    messages: [
      { role: 'user', content: 'Draft a question about the amount due.', sources: null, action: null },
      {
        role: 'assistant',
        content: 'Here is a draft.',
        sources: null,
        action: {
          kind: 'enquiry_draft',
          meta: { selector: 'rules', model: null, fallback_reason: null },
          document_id: 'doc-1',
          document_title: 'October electricity bill',
          draft: DRAFT,
          topic: 'the amount due',
          evidence: [],
        },
      },
    ],
  } as unknown as ConversationDetail
}

describe('AskAI result cards', () => {
  it('does not carry a draft edit into another conversation that holds an identical draft', async () => {
    const user = userEvent.setup()
    vi.mocked(getConversation).mockImplementation(async id => conversation(id))
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider><MemoryRouter initialEntries={['/app/ask/a']}>
          <Link to="/app/ask/b">Open B</Link>
          <Routes>
            <Route path="/app/ask/:conversationId" element={<AskAI />} />
          </Routes>
        </MemoryRouter></AuthProvider>
      </QueryClientProvider>,
    )

    const box = await screen.findByLabelText('Draft to edit')
    await user.clear(box)
    await user.type(box, 'EDITED IN CONVERSATION A')
    expect(box).toHaveValue('EDITED IN CONVERSATION A')

    await user.click(screen.getByRole('link', { name: 'Open B' }))
    await vi.waitFor(() => expect(getConversation).toHaveBeenCalledWith('b'))
    expect(await screen.findByLabelText('Draft to edit')).toHaveValue(DRAFT)
  })
})

describe('AskAI page header (plan 0R-4, R13)', () => {
  it('links to Recent chats', async () => {
    vi.mocked(getConversation).mockImplementation(async id => conversation(id))
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider><MemoryRouter initialEntries={['/app/ask']}>
          <Routes>
            <Route path="/app/ask" element={<AskAI />} />
          </Routes>
        </MemoryRouter></AuthProvider>
      </QueryClientProvider>,
    )
    const link = await screen.findByRole('link', { name: 'Recent chats' })
    expect(link).toHaveAttribute('href', '/app/chats')
    expect(link).toHaveClass('min-h-11')
  })
})

describe('a reminder proposal made on Ask (L-1)', () => {
  it('refreshes the Documents status as well as the bill, so Documents is not stale for 30 s', async () => {
    const user = userEvent.setup()
    const client = new QueryClient()
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    vi.mocked(createConversation).mockResolvedValue({ id: 'c9', title: '', is_pinned: false, created_at: '2026-11-20T10:00:00', updated_at: '2026-11-20T10:00:00' })
    vi.mocked(sendMessage).mockResolvedValue({
      user_message: {},
      assistant_message: {
        id: 'm2', conversation_id: 'c9', role: 'assistant', content: 'I have proposed a reminder.', sources: null,
        action: { kind: 'reminder_proposal', document_id: 'doc-1', document_title: 'October electricity bill', proposal: null },
        created_at: '2026-11-20T10:00:01',
      },
    } as never)
    render(
      <QueryClientProvider client={client}>
        <AuthProvider><MemoryRouter initialEntries={['/app/ask']}>
          <Routes>
            <Route path="/app/ask" element={<AskAI />} />
            <Route path="/app/ask/:conversationId" element={<AskAI />} />
          </Routes>
        </MemoryRouter></AuthProvider>
      </QueryClientProvider>,
    )
    await user.type(await screen.findByPlaceholderText('Message DocBot'), 'Remind me before the bill is due{Enter}')
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['document', 'doc-1'] }))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['overview'] })
  })
})

describe('the reminder card in DocBot (chat approvals, PR 1)', () => {
  const proposal: ReminderProposal = {
    id: 'p1', document_id: 'doc-1', proposal_number: 1, action: 'bill_reminder', source: 'assistant', status: 'pending', inputs_changed: null,
    details: { bill_revision: 1, amount_due: '123.47', due_date: '2099-11-23', billing_period_start: '2099-10-01', billing_period_end: '2099-10-31', days_before_due: 2, remind_on: '2099-11-21', split: null },
    reminder: null, history: [], created_at: '2026-11-20T10:00:00', decided_at: null,
  }
  const reply = {
    id: 'm2', conversation_id: 'c9', role: 'assistant', content: "I've prepared a reminder.", sources: null, created_at: '2026-11-20T10:00:01',
    action: { kind: 'reminder_proposal', meta: { selector: 'rules', model: null, fallback_reason: null }, document_id: 'doc-1', document_title: 'October electricity bill', proposal },
  }
  const bill = (...proposals: ReminderProposal[]) => ({ id: 'doc-1', title: 'October electricity bill', reminder_proposals: proposals }) as Document
  function Where() {
    const { pathname, search, hash } = useLocation()
    return <p data-testid="where">{pathname + search + hash}</p>
  }
  function show(client: QueryClient, path: string) {
    render(
      <QueryClientProvider client={client}>
        <AuthProvider><MemoryRouter initialEntries={[path]}>
          <Where />
          <Routes>
            <Route path="/app/ask" element={<AskAI />} />
            <Route path="/app/ask/:conversationId" element={<AskAI />} />
            <Route path="*" element={null} />
          </Routes>
        </MemoryRouter></AuthProvider>
      </QueryClientProvider>,
    )
  }
  const card = () => screen.findByRole('region', { name: 'Reminder proposal' })

  it('stores the new proposal in a bill already in the cache before the reply shows, and drops the pill', async () => {
    const user = userEvent.setup()
    const client = new QueryClient()
    client.setQueryData(['document', 'doc-1'], bill())
    vi.mocked(createConversation).mockResolvedValue({ id: 'c9', title: '', is_pinned: false, created_at: '2026-11-20T10:00:00', updated_at: '2026-11-20T10:00:00' })
    vi.mocked(sendMessage).mockResolvedValue({ user_message: {}, assistant_message: reply } as never)
    let finish!: (doc: Document) => void
    vi.mocked(getDocument).mockReturnValue(new Promise(resolve => { finish = resolve }))
    show(client, '/app/ask')
    await user.type(await screen.findByPlaceholderText('Message DocBot'), 'Remind me two days before the bill is due{Enter}')
    const region = await card()
    expect(client.getQueryData<Document>(['document', 'doc-1'])?.reminder_proposals).toEqual([proposal])
    expect(within(region).queryByText('This bill has been deleted.')).toBeNull()
    await act(async () => finish(bill(proposal)))
    expect(await within(region).findByRole('button', { name: 'Approve and save' })).toBeInTheDocument()
    expect(screen.queryByText('Reminder proposed')).toBeNull()
  })

  it("switching conversations shows the other chat's proposal, not the one before it", async () => {
    const other = { ...proposal, id: 'q1', document_id: 'doc-2', proposal_number: 4 }
    const otherReply = { ...reply, action: { ...reply.action, document_id: 'doc-2', document_title: 'Gas bill', proposal: other } }
    vi.mocked(getConversation).mockImplementation(async id => ({ id, title: id, is_pinned: false, messages: [id === 'a' ? reply : otherReply] }) as unknown as ConversationDetail)
    vi.mocked(getDocument).mockImplementation(async id => (id === 'doc-1' ? bill(proposal) : { ...bill({ ...other, status: 'cancelled' }), id }))
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider><MemoryRouter initialEntries={['/app/ask/a']}>
          <Link to="/app/ask/b">Open B</Link>
          <Routes><Route path="/app/ask/:conversationId" element={<AskAI />} /></Routes>
        </MemoryRouter></AuthProvider>
      </QueryClientProvider>,
    )
    expect(await screen.findByRole('button', { name: 'Approve and save' })).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('link', { name: 'Open B' }))
    expect(await screen.findByText('Proposal 4 was cancelled. No reminder was saved.')).toBeInTheDocument()
    expect(within(await card()).getByText('Gas bill')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve and save' })).toBeNull()
  })

  it("shows the proposal's current state after a reload, and opens the bill at its reminder", async () => {
    vi.mocked(getConversation).mockResolvedValue({ id: 'c9', title: 'Chat', is_pinned: false, messages: [reply] } as unknown as ConversationDetail)
    vi.mocked(getDocument).mockResolvedValue(bill({ ...proposal, status: 'cancelled' }))
    show(new QueryClient(), '/app/ask/c9')
    const region = await card()
    expect(await within(region).findByText('Proposal 1 was cancelled. No reminder was saved.')).toBeInTheDocument()
    expect(within(region).queryByText('Requires approval')).toBeNull()
    await userEvent.setup().click(within(region).getByRole('button', { name: 'Open bill' }))
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/app/documents/doc-1?tab=info#bill-reminder-heading'))
  })
})

describe('where a new reply with a card lands', () => {
  const action = { kind: 'enquiry_draft', meta: { selector: 'rules', model: null, fallback_reason: null }, document_id: 'doc-1', document_title: 'Bill', draft: DRAFT, topic: 'x', evidence: [] }
  const rect = Element.prototype.getBoundingClientRect
  const media = window.matchMedia
  afterEach(() => { Element.prototype.getBoundingClientRect = rect; window.matchMedia = media; vi.restoreAllMocks() })

  /** The reply starts `tall` px above the end of the chat, in a space 400 px high. */
  async function answer(tall: number, reduce = false, replied: object = action, saved = conversation('a')) {
    window.matchMedia = vi.fn((query: string) => ({ matches: query.includes('reduced-motion') && reduce, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
    Element.prototype.getBoundingClientRect = function () { return { top: this.hasAttribute('data-message') ? -tall : 0, bottom: 0, height: 0, left: 0, right: 0, width: 0 } as DOMRect }
    vi.mocked(getConversation).mockResolvedValue(saved)
    vi.mocked(sendMessage).mockResolvedValue({ user_message: {}, assistant_message: { content: 'New draft.', sources: null, action: replied } } as never)
    const scroll = vi.mocked(Element.prototype.scrollIntoView)
    render(<QueryClientProvider client={new QueryClient()}><AuthProvider><MemoryRouter initialEntries={['/app/ask/a']}><Routes>
      <Route path="/app/ask/:conversationId" element={<AskAI />} />
    </Routes></MemoryRouter></AuthProvider></QueryClientProvider>)
    await screen.findByText('Here is a draft.')
    const restored = scroll.mock.calls.slice(-1)[0]?.[0]
    const restoredTo = scroll.mock.contexts.slice(-1)[0] as HTMLElement | undefined
    await userEvent.setup().type(screen.getByPlaceholderText('Message DocBot'), 'Another{Enter}')
    const reply = (await screen.findByText('New draft.')).closest('[data-message]')
    return { restored, restoredTo, reply, target: scroll.mock.contexts.slice(-1)[0], options: scroll.mock.calls.slice(-1)[0]?.[0] }
  }

  it('starts at the top of the reply when it is taller than the space; a restored chat opens at the end', async () => {
    const { restored, reply, target, options } = await answer(500)
    expect(restored).not.toMatchObject({ block: 'start' })
    expect(target).toBe(reply)
    expect(options).toEqual({ block: 'start', behavior: 'smooth' })
  })

  it('reopens a chat at the end of its last card, with the steps below, when they do not all fit', async () => {
    const saved = conversation('a')
    Object.assign(saved.messages[saved.messages.length - 1].action!, { trace: [{ kind: 'drafted', text: 'Wrote a draft.', documents: [] }] })
    const { restored, restoredTo } = await answer(500, false, action, saved)
    expect(restoredTo).toContainElement(screen.getAllByRole('region', { name: 'Enquiry draft' })[0])
    expect(restoredTo?.querySelector('details')).toBeNull()
    expect(restored).toEqual({ block: 'end', behavior: 'smooth' })
  })

  it('starts at the top of an answer that only its steps make too tall, so the steps never hide the answer', async () => {
    const answered = { kind: 'answer', meta: action.meta, trace: [{ kind: 'wrote', text: 'Wrote the answer.', documents: [] }] }
    const { reply, target } = await answer(500, false, answered)
    expect(target).toBe(reply)
  })

  it('scrolls to the end when it all fits', async () => {
    const { reply, target, options } = await answer(300)
    expect(target).not.toBe(reply)
    // Not past the end into the padding below it, which would push the top of a reply that only just fits out of view.
    expect(options).toEqual({ block: 'end', behavior: 'smooth' })
  })

  it('does so without motion under reduced motion', async () => {
    expect((await answer(500, true)).options).toEqual({ block: 'start', behavior: 'instant' })
  })
})

describe('the steps behind each reply', () => {
  const step = (text: string) => ({ kind: 'understood', text, documents: [] })
  const reply = (content: string, ...trace: { kind: string; text: string; documents: { id: string; title: string }[] }[]) => ({
    role: 'assistant', content, sources: null,
    action: { kind: 'answer', meta: { selector: 'rules', model: null, fallback_reason: null }, ...(trace.length ? { trace } : {}) },
  })
  const steps = (content: string) => screen.getByText(content).closest('[data-message]')!.querySelector('details')

  function show(...messages: unknown[]) {
    vi.mocked(getConversation).mockResolvedValue({ id: 'a', title: 'a', is_pinned: false, messages } as unknown as ConversationDetail)
    render(<QueryClientProvider client={new QueryClient()}><AuthProvider><MemoryRouter initialEntries={['/app/ask/a']}><Routes>
      <Route path="/app/ask/:conversationId" element={<AskAI />} />
    </Routes></MemoryRouter></AuthProvider></QueryClientProvider>)
  }

  it('opens them under the latest reply only, and shows none under a reply saved without them', async () => {
    show(reply('Oldest.'), reply('Earlier.', step('Read one.')), reply('Latest.', step('Read two.')))
    await screen.findByText('Latest.')
    expect(steps('Oldest.')).toBeNull()
    expect(steps('Earlier.')).not.toHaveAttribute('open')
    expect(steps('Latest.')).toHaveAttribute('open')
  })

  it("keeps the owner's choice on earlier replies when a message arrives, and closes only the previous latest", async () => {
    const user = userEvent.setup()
    show(reply('First.', step('One.')), reply('Second.', step('Two.')), reply('Third.', step('Three.')))
    await screen.findByText('Third.')
    const toggle = (content: string) => user.click(steps(content)!.querySelector('summary')!)
    await toggle('First.')
    await toggle('Second.')
    await toggle('Second.')
    let answer!: (value: never) => void
    vi.mocked(sendMessage).mockReturnValue(new Promise(resolve => { answer = resolve }))
    await user.type(screen.getByPlaceholderText('Message DocBot'), 'Next{Enter}')
    // Still the latest reply while the next one is being written.
    expect(steps('Third.')).toHaveAttribute('open')
    await act(async () => answer({ user_message: {}, assistant_message: reply('Fourth.', step('Four.')) } as never))
    expect(steps('First.')).toHaveAttribute('open')
    expect(steps('Second.')).not.toHaveAttribute('open')
    expect(steps('Third.')).not.toHaveAttribute('open')
    expect(steps('Fourth.')).toHaveAttribute('open')
  })

  it('puts them last, after the reply, its card and its sources', async () => {
    const draft = reply('A draft.', { kind: 'searched', text: 'Searched.', documents: [{ id: 'd1', title: 'Gas bill' }] })
    show({ ...draft, action: { ...draft.action, kind: 'enquiry_draft', draft: DRAFT, evidence: [] }, sources: [{ document_id: 'd1', document_title: 'Gas bill', chunk_text: 'x', similarity: 1 }] })
    const parts = [await screen.findByText('A draft.'), screen.getByRole('region', { name: 'Enquiry draft' }), screen.getByText('Sources:'), steps('A draft.')!]
    for (const [i, part] of parts.slice(1).entries()) {
      expect(parts[i].compareDocumentPosition(part) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    // The source above is the way to the document, so the search step doesn't list it again.
    expect(within(steps('A draft.')!).queryByRole('link')).toBeNull()
  })
})

describe('the Ask composer focus border', () => {
  it('draws focus once, on the composer border, not as an outline plus a ring', async () => {
    vi.mocked(getConversation).mockImplementation(async id => conversation(id))
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider>
          <MemoryRouter initialEntries={['/app/ask']}>
            <Routes>
              <Route path="/app/ask" element={<AskAI />} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>,
    )
    const box = await screen.findByPlaceholderText(/Message DocBot/)
    expect(box).toHaveAttribute('data-focus-ring', 'container')
    const wrapper = box.parentElement as HTMLElement
    expect(wrapper).toHaveClass('focus-within:border-muted-foreground')
    expect(wrapper.className).not.toContain('ring-2')
  })
})

it('/app/ask restores the stored thread, keeps it after a temporary failure, and waits for history before sending', async () => {
  const user = userEvent.setup()
  const token = 'h.' + btoa(JSON.stringify({sub:'owner-a'})) + '.s'
  localStorage.setItem('token',token)
  sessionStorage.setItem('docbot-thread:owner-a','saved-thread')
  let finish!: (data: ConversationDetail) => void
  vi.mocked(getConversation)
    .mockRejectedValueOnce(new Error('Temporary outage'))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  try {
    render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
      <AuthProvider><MemoryRouter initialEntries={['/app/ask']}><AskAI/></MemoryRouter></AuthProvider>
    </QueryClientProvider>)
    await screen.findByRole('alert')
    expect(getConversation).toHaveBeenCalledWith('saved-thread')
    expect(sessionStorage.getItem('docbot-thread:owner-a')).toBe('saved-thread')
    expect(screen.getByPlaceholderText('Message DocBot')).toBeDisabled()
    await user.click(screen.getByRole('button',{name:'Try again'}))
    expect(screen.getByPlaceholderText('Message DocBot')).toBeDisabled()
    expect(sendMessage).not.toHaveBeenCalled()
    finish(conversation('saved-thread'))
    await screen.findByLabelText('Draft to edit')
    expect(screen.getByPlaceholderText('Message DocBot')).toBeEnabled()
  } finally {
    localStorage.removeItem('token')
    sessionStorage.removeItem('docbot-thread:owner-a')
  }
})

describe('DocBot at /app/ask', () => {
  function home(wide: boolean, data = overviewFixture()) {
    window.matchMedia = vi.fn((query: string) => ({
      matches: query.includes('1280') ? wide : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia
    vi.mocked(getOverview).mockResolvedValue(data)
    vi.mocked(getHousemates).mockResolvedValue([{ id: 'h1', label: 'Dara' }] as unknown as Awaited<ReturnType<typeof getHousemates>>)
    localStorage.setItem('token', 'h.' + btoa(JSON.stringify({ sub: 'owner-a' })) + '.s')
    return render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AuthProvider><MemoryRouter initialEntries={['/app/ask']}><AskAI /></MemoryRouter></AuthProvider>
      </QueryClientProvider>,
    )
  }
  afterEach(() => localStorage.removeItem('token'))

  it('never shows Activity, Recent chats or More in the page on a phone, not even on the first render', () => {
    window.matchMedia = vi.fn((query: string) => ({ matches: query.startsWith('not all and'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
    vi.mocked(getOverview).mockResolvedValue(overviewFixture())
    localStorage.setItem('token', 'h.' + btoa(JSON.stringify({ sub: 'owner-a' })) + '.s')
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AuthProvider><MemoryRouter initialEntries={['/app/ask']}><AskAI /></MemoryRouter></AuthProvider>
    </QueryClientProvider>)
    expect(screen.queryByRole('button', { name: 'Activity' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Recent chats' })).toBeNull()
  })

  it('offers suggestions above the composer while the thread is empty; a tap only fills the field (plan PR 7)', async () => {
    home(false)
    const group = await screen.findByRole('group', { name: 'Suggestions' })
    expect(group).toHaveClass('lg:hidden')
    await userEvent.click(within(group).getByRole('button', { name: 'What needs my yes?' }))
    expect(screen.getByPlaceholderText('Message DocBot')).toHaveValue('What needs my yes?')
    expect(screen.getByPlaceholderText('Message DocBot')).toHaveFocus()
  })

  it("is DocBot's thread, headed DocBot", async () => {
    home(true)
    expect(await screen.findByRole('heading', { level: 1, name: 'DocBot' })).toBeInTheDocument()
    expect(document.querySelectorAll('h1')).toHaveLength(1)
    // On a phone the top bar carries DocBot's header; the h1 stays for assistive technology (Revision 3).
    expect(document.querySelector('h1')).toHaveClass('max-lg:sr-only')
    expect(screen.getByPlaceholderText('Message DocBot')).toBeInTheDocument()
  })

  it('pairs the mascot with the status light in the header and the empty thread, its face following the state (Revision 3)', async () => {
    const { container } = home(true, overviewFixture({ counts: { total: 2 }, processing: 1 }))
    await screen.findByText('Ask anything about your documents')
    expect(await screen.findAllByText('Reading 1 document')).toHaveLength(2)
    const head = container.querySelector('svg[data-variant="head"]')
    const full = container.querySelector('svg[data-variant="full"]')
    expect(head).toHaveAttribute('width', '28')
    expect(full).toHaveAttribute('width', '72')
    for (const mark of [head, full]) expect(mark).toHaveAttribute('data-state', 'working')
    expect(container.querySelectorAll('svg circle[fill="var(--vault-led-blue)"]')).toHaveLength(2)
  })

  it('shows the keeping-track panel from 1280 px with only the groups that have data', async () => {
    home(true)
    const panel = await screen.findByRole('complementary', { name: 'Activity' })
    expect(await within(panel).findByRole('heading', { name: 'Household' })).toBeInTheDocument()
    expect(within(panel).queryByRole('heading', { name: 'Coming up' })).not.toBeInTheDocument()
    expect(within(panel).queryByRole('heading', { name: 'Requires approval' })).not.toBeInTheDocument()
  })

  it('announces whether the panel is shown, and hides it from the Activity button', async () => {
    const user = userEvent.setup()
    home(true)
    await screen.findByRole('complementary', { name: 'Activity' })
    const toggle = screen.getByRole('button', { name: 'Activity' })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    await user.click(toggle)
    expect(screen.queryByRole('complementary', { name: 'Activity' })).not.toBeInTheDocument()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
  })

  it('opens the same groups from the Activity button below 1280 px', async () => {
    const user = userEvent.setup()
    home(false)
    await screen.findByRole('heading', { level: 1, name: 'DocBot' })
    expect(screen.queryByRole('complementary', { name: 'Activity' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Activity' }))
    const dialog = await screen.findByRole('dialog', { name: 'Activity' })
    expect(await within(dialog).findByRole('heading', { name: 'Household' })).toBeInTheDocument()
  })
})

describe('a question handed over from the Overview', () => {
  it('arrives as the first message of a new conversation, never enters the URL, and is not resent on reload', async () => {
    const token = 'h.' + btoa(JSON.stringify({ sub: 'owner-a' })) + '.s'
    localStorage.setItem('token', token)
    sessionStorage.setItem('docbot-thread:owner-a', 'older-thread')
    const seen: { search: string; state: unknown }[] = []
    function Probe() {
      const location = useLocation()
      seen.push({ search: location.search, state: location.state })
      return null
    }
    vi.mocked(createConversation).mockResolvedValue({ id: 'c-new', title: '', is_pinned: false, created_at: '2026-11-20T10:00:00', updated_at: '2026-11-20T10:00:00' })
    vi.mocked(sendMessage).mockResolvedValue({
      user_message: {},
      assistant_message: { id: 'm2', conversation_id: 'c-new', role: 'assistant', content: 'Your next bill is due on 20 November.', sources: null, action: null, created_at: '2026-11-20T10:00:01' },
    } as never)
    try {
      render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <AuthProvider><MemoryRouter initialEntries={[{ pathname: '/app/ask', state: { question: 'When is my next bill due?' } }]}>
            <Probe />
            <Routes><Route path="/app/ask" element={<AskAI />} /></Routes>
          </MemoryRouter></AuthProvider>
        </QueryClientProvider>,
      )
      expect(await screen.findByText('Your next bill is due on 20 November.')).toBeInTheDocument()
      expect(screen.getByText('When is my next bill due?')).toBeInTheDocument()
      expect(createConversation).toHaveBeenCalledTimes(1)
      expect(sendMessage).toHaveBeenCalledTimes(1)
      expect(sendMessage).toHaveBeenCalledWith('c-new', 'When is my next bill due?')
      expect(getConversation).not.toHaveBeenCalledWith('older-thread')
      expect(seen.every(entry => !entry.search.includes('bill'))).toBe(true)
      // The hand-off is cleared from history, so a reload of this entry has nothing to resend.
      expect(seen[seen.length - 1]?.state).toBeNull()
      expect(sessionStorage.getItem('docbot-thread:owner-a')).toBe('c-new')
    } finally {
      localStorage.removeItem('token')
      sessionStorage.removeItem('docbot-thread:owner-a')
    }
  })
})

describe("the session's thread at /app/ask (review M1, L5)", () => {
  const token = 'h.' + btoa(JSON.stringify({ sub: 'owner-a' })) + '.s'
  function at(path: string) {
    localStorage.setItem('token', token)
    return render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AuthProvider><MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/app/ask" element={<AskAI />} />
            <Route path="/app/ask/:conversationId" element={<AskAI />} />
          </Routes>
        </MemoryRouter></AuthProvider>
      </QueryClientProvider>,
    )
  }
  afterEach(() => { localStorage.removeItem('token'); sessionStorage.removeItem('docbot-thread:owner-a') })

  it('deleting the restored thread empties the page, and the next question starts a new conversation', async () => {
    const user = userEvent.setup()
    sessionStorage.setItem('docbot-thread:owner-a', 'saved-thread')
    vi.mocked(getConversation).mockImplementation(async id => conversation(id))
    vi.mocked(createConversation).mockResolvedValue({ id: 'c-fresh', title: '', is_pinned: false, created_at: '2026-12-01T10:00:00', updated_at: '2026-12-01T10:00:00' })
    vi.mocked(sendMessage).mockResolvedValue({
      user_message: {},
      assistant_message: { id: 'm9', conversation_id: 'c-fresh', role: 'assistant', content: 'A fresh answer.', sources: null, action: null, created_at: '2026-12-01T10:00:01' },
    } as never)
    at('/app/ask')
    await screen.findByLabelText('Draft to edit')
    await user.click(screen.getByRole('button', { name: 'Conversation options' }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(within(await confirmBox()).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleteConversation).toHaveBeenCalledWith('saved-thread'))
    expect(await screen.findByText('Ask anything about your documents')).toBeInTheDocument()
    expect(screen.queryByLabelText('Draft to edit')).not.toBeInTheDocument()
    expect(sessionStorage.getItem('docbot-thread:owner-a')).toBeNull()
    await user.type(screen.getByPlaceholderText('Message DocBot'), 'Start again{Enter}')
    expect(await screen.findByText('A fresh answer.')).toBeInTheDocument()
    expect(createConversation).toHaveBeenCalledTimes(1)
    expect(sendMessage).toHaveBeenCalledWith('c-fresh', 'Start again')
  })

  describe('the More sheet on a phone (plan PR 7, Revision 4)', () => {
    let slot: HTMLElement
    const desktopMedia = window.matchMedia
    beforeEach(() => {
      slot = document.createElement('div')
      slot.id = 'phone-bar-slot'
      document.body.appendChild(slot)
      window.matchMedia = vi.fn((query: string) => ({ matches: query.startsWith('not all and'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
      Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentNode } })
    })
    afterEach(() => { slot.remove(); window.history.replaceState(null, ''); window.matchMedia = desktopMedia })
    const sections = (sheet: HTMLElement) => [...sheet.querySelectorAll('section')].map(section => ({
      header: section.querySelector('h2')?.textContent,
      rows: [...section.querySelectorAll('button, a')].map(row => row.textContent),
    }))

    it("puts only More in the bar's slot, and no options row above the thread", async () => {
      vi.mocked(getConversation).mockImplementation(async id => conversation(id))
      at('/app/ask/b')
      await screen.findByLabelText('Draft to edit')
      expect(within(slot).getAllByRole('button').map(b => b.getAttribute('aria-label'))).toEqual(['More'])
      expect(screen.queryByRole('button', { name: 'Conversation options' })).toBeNull()
      expect(screen.queryByRole('button', { name: 'Activity' })).toBeNull()
    })

    it('lists Activity and Recent chats always, and the conversation actions only while one is open', async () => {
      const user = userEvent.setup()
      at('/app/ask')
      await screen.findByText('Ask anything about your documents')
      await user.click(within(slot).getByRole('button', { name: 'More' }))
      expect(sections(screen.getByRole('dialog', { name: 'More' }))).toEqual([{ header: 'DocBot', rows: ['Activity', 'Recent chats'] }])
    })

    it('offers Pin, Rename and Delete for the open conversation, each doing what the desktop menu does', async () => {
      const user = userEvent.setup()
      vi.mocked(getConversation).mockImplementation(async id => conversation(id))
      at('/app/ask/b')
      await screen.findByLabelText('Draft to edit')
      await user.click(within(slot).getByRole('button', { name: 'More' }))
      const sheet = screen.getByRole('dialog', { name: 'More' })
      expect(sections(sheet)).toEqual([
        { header: 'This conversation', rows: ['Pin conversation', 'Rename', 'Delete'] },
        { header: 'DocBot', rows: ['Activity', 'Recent chats'] },
      ])
      expect(within(sheet).getByRole('button', { name: 'Delete' })).toHaveClass('text-destructive')
      await user.click(within(sheet).getByRole('button', { name: 'Pin conversation' }))
      expect(togglePinConversation).toHaveBeenCalledWith('b', true)
      await user.click(within(slot).getByRole('button', { name: 'More' }))
      await user.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Rename' }))
      // Rename is a sheet with a text field now, not window.prompt (Revision 5).
      const rename = await screen.findByRole('dialog', { name: 'Rename conversation' })
      expect(rename).toHaveClass('phone-sheet')
      const field = within(rename).getByRole('textbox', { name: 'Conversation title' })
      await user.clear(field)
      await user.type(field, 'Bills this month')
      await user.click(within(rename).getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(renameConversation).toHaveBeenCalledWith('b', 'Bills this month'))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename conversation' })).toBeNull())
      await user.click(within(slot).getByRole('button', { name: 'More' }))
      await user.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Delete' }))
      // Cancel: nothing sent, the conversation stays.
      const ask = await confirmSheet()
      expect(within(ask).getByRole('button', { name: 'Delete' })).toHaveClass('text-destructive')
      await user.click(within(ask).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: QUESTION })).toBeNull())
      expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull()
      expect(deleteConversation).not.toHaveBeenCalled()
      expect(screen.getByLabelText('Draft to edit')).toBeInTheDocument()
      await user.click(within(slot).getByRole('button', { name: 'More' }))
      await user.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Delete' }))
      await user.click(within(await confirmSheet()).getByRole('button', { name: 'Delete' }))
      await waitFor(() => expect(deleteConversation).toHaveBeenCalledWith('b'))
      expect(await screen.findByText('Ask anything about your documents')).toBeInTheDocument()
    })

    it('closes the sheet even when an action fails', async () => {
      const user = userEvent.setup()
      vi.mocked(getConversation).mockImplementation(async id => conversation(id))
      vi.mocked(togglePinConversation).mockRejectedValueOnce(new Error('offline'))
      localStorage.setItem('token', 'h.' + btoa(JSON.stringify({ sub: 'owner-a' })) + '.s')
      render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider><AuthProvider><MemoryRouter initialEntries={['/app/ask/b']}>
          <Routes><Route path="/app/ask/:conversationId" element={<AskAI />} /></Routes>
        </MemoryRouter></AuthProvider></ToastProvider>
      </QueryClientProvider>)
      await screen.findByLabelText('Draft to edit')
      await user.click(within(slot).getByRole('button', { name: 'More' }))
      await user.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Pin conversation' }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull())
      // Said, and handled: nothing is left as an unhandled rejection.
      expect(await screen.findByText('Could not update the conversation.', { selector: 'p' })).toBeInTheDocument()
    })

    it('says so when a delete from the sheet fails, and sends one delete for a double tap', async () => {
      const user = userEvent.setup()
      vi.mocked(getConversation).mockImplementation(async id => conversation(id))
      vi.mocked(deleteConversation).mockRejectedValueOnce(new Error('offline'))
      localStorage.setItem('token', 'h.' + btoa(JSON.stringify({ sub: 'owner-a' })) + '.s')
      render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider><AuthProvider><MemoryRouter initialEntries={['/app/ask/b']}>
          <Routes><Route path="/app/ask/:conversationId" element={<AskAI />} /></Routes>
        </MemoryRouter></AuthProvider></ToastProvider>
      </QueryClientProvider>)
      await screen.findByLabelText('Draft to edit')
      await user.click(within(slot).getByRole('button', { name: 'More' }))
      const remove = within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Delete' })
      await user.click(remove)
      await user.click(remove)
      const ask = await confirmSheet()
      await new Promise(r => setTimeout(r, 50))
      expect(screen.getAllByRole('dialog', { name: QUESTION })).toHaveLength(1)
      await user.click(within(ask).getByRole('button', { name: 'Delete' }))
      expect(await screen.findByText('Could not delete the conversation.', { selector: 'p' })).toBeInTheDocument()
      expect(deleteConversation).toHaveBeenCalledTimes(1)
    })

    it('says so when Rename from the sheet fails, and closes the sheet', async () => {
      const user = userEvent.setup()
      vi.mocked(getConversation).mockImplementation(async id => conversation(id))
      vi.mocked(renameConversation).mockRejectedValueOnce(new Error('offline'))
      localStorage.setItem('token', 'h.' + btoa(JSON.stringify({ sub: 'owner-a' })) + '.s')
      render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <ToastProvider><AuthProvider><MemoryRouter initialEntries={['/app/ask/b']}>
          <Routes><Route path="/app/ask/:conversationId" element={<AskAI />} /></Routes>
        </MemoryRouter></AuthProvider></ToastProvider>
      </QueryClientProvider>)
      await screen.findByLabelText('Draft to edit')
      await user.click(within(slot).getByRole('button', { name: 'More' }))
      await user.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Rename' }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull())
      await user.click(within(await screen.findByRole('dialog', { name: 'Rename conversation' })).getByRole('button', { name: 'Save' }))
      expect(await screen.findByText('Could not update the conversation.', { selector: 'p' })).toBeInTheDocument()
    })

    it('opens Activity from the sheet, as the desktop button does', async () => {
      const user = userEvent.setup()
      at('/app/ask')
      await screen.findByText('Ask anything about your documents')
      await user.click(within(slot).getByRole('button', { name: 'More' }))
      await user.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Activity' }))
      // A sheet on a phone, not the centred desktop dialog (design review L4).
      expect(await screen.findByRole('dialog', { name: 'Activity' })).toHaveClass('phone-sheet', 'phone-sheet-fit')
    })
  })

  it('keeps the thread and sends no delete when the owner cancels the desktop Delete (Revision 5)', async () => {
    const user = userEvent.setup()
    sessionStorage.setItem('docbot-thread:owner-a', 'saved-thread')
    vi.mocked(getConversation).mockImplementation(async id => conversation(id))
    at('/app/ask')
    await screen.findByLabelText('Draft to edit')
    await user.click(screen.getByRole('button', { name: 'Conversation options' }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(within(await confirmBox()).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(deleteConversation).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Draft to edit')).toBeInTheDocument()
  })

  it('says so when the desktop Pin fails, leaving nothing unhandled', async () => {
    const user = userEvent.setup()
    vi.mocked(getConversation).mockImplementation(async id => conversation(id))
    vi.mocked(togglePinConversation).mockRejectedValueOnce(new Error('offline'))
    localStorage.setItem('token', token)
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider><AuthProvider><MemoryRouter initialEntries={['/app/ask/b']}>
        <Routes><Route path="/app/ask/:conversationId" element={<AskAI />} /></Routes>
      </MemoryRouter></AuthProvider></ToastProvider>
    </QueryClientProvider>)
    await screen.findByLabelText('Draft to edit')
    await user.click(screen.getByRole('button', { name: 'Conversation options' }))
    await user.click(screen.getByRole('button', { name: 'Pin conversation' }))
    expect(await screen.findByText('Could not update the conversation.', { selector: 'p' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pin conversation' })).toBeNull()
  })

  it('says so when the desktop Rename fails, leaving nothing unhandled', async () => {
    const user = userEvent.setup()
    vi.mocked(getConversation).mockImplementation(async id => conversation(id))
    vi.mocked(renameConversation).mockRejectedValueOnce(new Error('offline'))
    localStorage.setItem('token', token)
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider><AuthProvider><MemoryRouter initialEntries={['/app/ask/b']}>
        <Routes><Route path="/app/ask/:conversationId" element={<AskAI />} /></Routes>
      </MemoryRouter></AuthProvider></ToastProvider>
    </QueryClientProvider>)
    await screen.findByLabelText('Draft to edit')
    await user.click(screen.getByRole('button', { name: 'Conversation options' }))
    await user.click(screen.getByRole('button', { name: 'Rename' }))
    const rename = await screen.findByRole('dialog', { name: 'Rename conversation' })
    expect(within(rename).getByRole('textbox', { name: 'Conversation title' })).toHaveValue('Conversation b')
    await user.click(within(rename).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Could not update the conversation.', { selector: 'p' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull()
  })

  it('says so when the desktop Delete fails, as the phone sheet does', async () => {
    const user = userEvent.setup()
    vi.mocked(getConversation).mockImplementation(async id => conversation(id))
    vi.mocked(deleteConversation).mockRejectedValueOnce(new Error('offline'))
    localStorage.setItem('token', token)
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider><AuthProvider><MemoryRouter initialEntries={['/app/ask/b']}>
        <Routes><Route path="/app/ask/:conversationId" element={<AskAI />} /></Routes>
      </MemoryRouter></AuthProvider></ToastProvider>
    </QueryClientProvider>)
    await screen.findByLabelText('Draft to edit')
    await user.click(screen.getByRole('button', { name: 'Conversation options' }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(within(await confirmBox()).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Could not delete the conversation.', { selector: 'p' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pin conversation' })).toBeNull()
    // The server kept it, so the page keeps it too.
    expect(screen.getByLabelText('Draft to edit')).toBeInTheDocument()
    expect(screen.queryByText('Ask anything about your documents')).toBeNull()
  })

  it('a thread opened at /app/ask/{id} becomes the one the DocBot menu reopens', async () => {
    sessionStorage.setItem('docbot-thread:owner-a', 'older-thread')
    vi.mocked(getConversation).mockImplementation(async id => conversation(id))
    at('/app/ask/b')
    await screen.findByLabelText('Draft to edit')
    expect(sessionStorage.getItem('docbot-thread:owner-a')).toBe('b')
  })
})

describe("DocBot's motion (plan PR 7, Revision 2)", () => {
  const media = window.matchMedia
  let reduce = false
  beforeEach(() => {
    reduce = false
    window.matchMedia = vi.fn((query: string) => ({ matches: query.includes('reduced-motion') ? reduce : query.includes('min-width: 1024px') && !query.startsWith('not'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
  })
  afterEach(() => { window.matchMedia = media })
  function page(path = '/app/ask') {
    return render(<QueryClientProvider client={new QueryClient()}>
      <ToastProvider><AuthProvider><MemoryRouter initialEntries={[path]}><Routes>
        <Route path="/app/ask" element={<AskAI />} />
        <Route path="/app/ask/:conversationId" element={<AskAI />} />
      </Routes></MemoryRouter></AuthProvider></ToastProvider>
    </QueryClientProvider>)
  }
  function replyLater() {
    let answer: (value: unknown) => void = () => {}
    vi.mocked(createConversation).mockResolvedValue({ id: 'c-new', title: '', is_pinned: false, created_at: '2026-12-01T10:00:00', updated_at: '2026-12-01T10:00:00' })
    vi.mocked(sendMessage).mockImplementation(() => new Promise(resolve => { answer = resolve }) as never)
    return (content: string) => answer({ user_message: {}, assistant_message: { id: 'm1', conversation_id: 'c-new', role: 'assistant', content, sources: null, action: null, created_at: '2026-12-01T10:00:01' } })
  }

  it('slides and fades new messages in, shows three writing dots meanwhile, and leaves loaded history still', async () => {
    const user = userEvent.setup()
    vi.mocked(getConversation).mockImplementation(async id => conversation(id))
    page('/app/ask/b')
    const history = await screen.findByText('Draft a question about the amount due.')
    expect(history.closest('.docbot-message-enter')).toBeNull()
    const reply = replyLater()
    vi.mocked(sendMessage).mockClear()
    await user.type(screen.getByPlaceholderText('Message DocBot'), 'And the gas bill?{Enter}')
    expect((await screen.findByText('And the gas bill?')).closest('.docbot-message-enter')).not.toBeNull()
    const writing = screen.getByRole('status', { name: 'DocBot is writing' })
    expect(writing.querySelectorAll('.docbot-dot')).toHaveLength(3)
    expect(writing.querySelector('.animate-bounce')).toBeNull()
    reply('The gas bill is due on Friday.')
    expect((await screen.findByText('The gas bill is due on Friday.')).closest('.docbot-message-enter')).not.toBeNull()
    expect(screen.queryByRole('status', { name: 'DocBot is writing' })).toBeNull()
  })

  it('puts the mascot before the writing dots, as before the reply, and says in text that DocBot is writing (design M5, review L4)', async () => {
    const user = userEvent.setup()
    replyLater()
    page()
    await user.type(await screen.findByPlaceholderText('Message DocBot'), 'Hello{Enter}')
    const writing = await screen.findByRole('status', { name: 'DocBot is writing' })
    expect(writing).toHaveTextContent('DocBot is writing')
    expect(writing.parentElement!.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
  })

  it("does not replay a new chat's first message when the address takes the conversation's id (review L6)", async () => {
    const user = userEvent.setup()
    // Signed out of the saved-thread path, so the page moves to /app/ask/{id} after the first message.
    localStorage.removeItem('token')
    const reply = replyLater()
    function Where() { return <p data-testid="where">{useLocation().pathname}</p> }
    render(<QueryClientProvider client={new QueryClient()}>
      <ToastProvider><AuthProvider><MemoryRouter initialEntries={['/app/ask']}><Where/><Routes>
        <Route path="/app/ask" element={<AskAI />} />
        <Route path="/app/ask/:conversationId" element={<AskAI />} />
      </Routes></MemoryRouter></AuthProvider></ToastProvider>
    </QueryClientProvider>)
    await user.type(await screen.findByPlaceholderText('Message DocBot'), 'Hello{Enter}')
    const first = await screen.findByText('Hello')
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/app/ask/c-new'))
    await waitFor(() => expect(sendMessage).toHaveBeenCalled())
    reply('Hi.')
    await screen.findByText('Hi.')
    expect(screen.getByText('Hello')).toBe(first)
  })

  it('brings new messages in without motion under reduced motion', async () => {
    reduce = true
    const user = userEvent.setup()
    const reply = replyLater()
    page()
    await user.type(await screen.findByPlaceholderText('Message DocBot'), 'Hello{Enter}')
    expect((await screen.findByText('Hello')).closest('.docbot-message-enter')).toBeNull()
    reply('Hi.')
    expect((await screen.findByText('Hi.')).closest('.docbot-message-enter')).toBeNull()
  })

  it("keeps toasts clear of the desktop composer: --toast-bottom is the composer's height plus 16 px, removed on leaving (Revision 6)", async () => {
    const original = globalThis.ResizeObserver
    onTestFinished(() => { globalThis.ResizeObserver = original })
    let report: () => void = () => {}
    const observed: Element[] = []
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) { report = callback }
      observe(el: Element) { observed.push(el) }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
    const { unmount } = page()
    await screen.findByPlaceholderText('Message DocBot')
    const bar = observed.find(el => el.classList.contains('docbot-composer-bar'))!
    expect(bar).toBeTruthy()
    // The distance from the viewport's bottom to the composer's top (Revision 7), 88 px here.
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({ top: window.innerHeight - 88, height: 88 } as DOMRect)
    act(() => report())
    expect(document.documentElement.style.getPropertyValue('--toast-bottom')).toBe('104px')
    unmount()
    expect(document.documentElement.style.getPropertyValue('--toast-bottom')).toBe('')
  })

  it("on a phone sets --toast-bottom to the composer's top plus 12 px, above the bottom menu (Revision 7)", async () => {
    const original = globalThis.ResizeObserver
    onTestFinished(() => { globalThis.ResizeObserver = original })
    let report: () => void = () => {}
    const observed: Element[] = []
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) { report = callback }
      observe(el: Element) { observed.push(el) }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver
    window.matchMedia = vi.fn((query: string) => ({ matches: query.startsWith('not all and (min-width: 1024px)'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
    page()
    await screen.findByPlaceholderText('Message DocBot')
    const bar = observed.find(el => el.classList.contains('docbot-composer-bar'))!
    // The composer sits on the 64 px bottom menu: its top is 64 + 80 px from the viewport's bottom.
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({ top: window.innerHeight - 144, height: 80 } as DOMRect)
    act(() => report())
    expect(document.documentElement.style.getPropertyValue('--toast-bottom')).toBe('156px')
  })
})
