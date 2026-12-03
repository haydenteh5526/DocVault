// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, Link, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createConversation, deleteConversation, getConversation, getHousemates, getOverview, renameConversation, sendMessage, togglePinConversation, type ConversationDetail } from '@/lib/api'
import { overviewFixture } from '@/lib/overviewFixture'
import { ToastProvider } from '@/components/Toast'
import { AuthProvider } from '@/lib/auth'
import AskAI from './AskAI'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, getConversation: vi.fn(), createConversation: vi.fn(), sendMessage: vi.fn(), getHousemates: vi.fn(), deleteConversation: vi.fn(async () => undefined), togglePinConversation: vi.fn(async () => undefined), renameConversation: vi.fn(async () => undefined), getOverview: vi.fn(async () => overviewFixture()) }
})

// jsdom has no scrollIntoView, which the chat calls after every message.
Element.prototype.scrollIntoView = vi.fn()

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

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
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await user.click(screen.getByRole('button', { name: 'Conversation options' }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(confirm).toHaveBeenCalledWith("Delete this conversation? This can't be undone.")
    confirm.mockRestore()
    expect(deleteConversation).toHaveBeenCalledWith('saved-thread')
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
      vi.spyOn(window, 'prompt').mockReturnValue('Bills this month')
      await user.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Rename' }))
      expect(renameConversation).toHaveBeenCalledWith('b', 'Bills this month')
      await user.click(within(slot).getByRole('button', { name: 'More' }))
      const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
      await user.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Delete' }))
      expect(confirm).toHaveBeenLastCalledWith("Delete this conversation? This can't be undone.")
      // Cancel: nothing sent, the conversation stays.
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'More' })).toBeNull())
      expect(deleteConversation).not.toHaveBeenCalled()
      expect(screen.getByLabelText('Draft to edit')).toBeInTheDocument()
      await user.click(within(slot).getByRole('button', { name: 'More' }))
      await user.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Delete' }))
      await waitFor(() => expect(deleteConversation).toHaveBeenCalledWith('b'))
      confirm.mockRestore()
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
      expect(await screen.findByText('Could not update the conversation.')).toBeInTheDocument()
    })

    it('says so when a delete from the sheet fails, and sends one delete for a double tap', async () => {
      const user = userEvent.setup()
      vi.mocked(getConversation).mockImplementation(async id => conversation(id))
      vi.mocked(deleteConversation).mockRejectedValueOnce(new Error('offline'))
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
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
      expect(await screen.findByText('Could not delete the conversation.')).toBeInTheDocument()
      expect(deleteConversation).toHaveBeenCalledTimes(1)
      expect(confirm).toHaveBeenCalledTimes(1)
      confirm.mockRestore()
    })

    it('says so when Rename from the sheet fails, and closes the sheet', async () => {
      const user = userEvent.setup()
      vi.mocked(getConversation).mockImplementation(async id => conversation(id))
      vi.mocked(renameConversation).mockRejectedValueOnce(new Error('offline'))
      const ask = vi.spyOn(window, 'prompt').mockReturnValue('Bills this month')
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
      expect(await screen.findByText('Could not update the conversation.')).toBeInTheDocument()
      ask.mockRestore()
    })

    it('opens Activity from the sheet, as the desktop button does', async () => {
      const user = userEvent.setup()
      at('/app/ask')
      await screen.findByText('Ask anything about your documents')
      await user.click(within(slot).getByRole('button', { name: 'More' }))
      await user.click(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Activity' }))
      expect(await screen.findByRole('dialog', { name: 'Activity' })).toBeInTheDocument()
    })
  })

  it('keeps the thread and sends no delete when the owner cancels the desktop Delete (Revision 5)', async () => {
    const user = userEvent.setup()
    sessionStorage.setItem('docbot-thread:owner-a', 'saved-thread')
    vi.mocked(getConversation).mockImplementation(async id => conversation(id))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    at('/app/ask')
    await screen.findByLabelText('Draft to edit')
    await user.click(screen.getByRole('button', { name: 'Conversation options' }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(confirm).toHaveBeenCalledWith("Delete this conversation? This can't be undone.")
    expect(deleteConversation).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Draft to edit')).toBeInTheDocument()
    confirm.mockRestore()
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
    expect(await screen.findByText('Could not update the conversation.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pin conversation' })).toBeNull()
  })

  it('says so when the desktop Rename fails, leaving nothing unhandled', async () => {
    const user = userEvent.setup()
    vi.mocked(getConversation).mockImplementation(async id => conversation(id))
    vi.mocked(renameConversation).mockRejectedValueOnce(new Error('offline'))
    const ask = vi.spyOn(window, 'prompt').mockReturnValue('Bills this month')
    localStorage.setItem('token', token)
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider><AuthProvider><MemoryRouter initialEntries={['/app/ask/b']}>
        <Routes><Route path="/app/ask/:conversationId" element={<AskAI />} /></Routes>
      </MemoryRouter></AuthProvider></ToastProvider>
    </QueryClientProvider>)
    await screen.findByLabelText('Draft to edit')
    await user.click(screen.getByRole('button', { name: 'Conversation options' }))
    await user.click(screen.getByRole('button', { name: 'Rename' }))
    expect(await screen.findByText('Could not update the conversation.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull()
    ask.mockRestore()
  })

  it('says so when the desktop Delete fails, as the phone sheet does', async () => {
    const user = userEvent.setup()
    vi.mocked(getConversation).mockImplementation(async id => conversation(id))
    vi.mocked(deleteConversation).mockRejectedValueOnce(new Error('offline'))
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    localStorage.setItem('token', token)
    render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider><AuthProvider><MemoryRouter initialEntries={['/app/ask/b']}>
        <Routes><Route path="/app/ask/:conversationId" element={<AskAI />} /></Routes>
      </MemoryRouter></AuthProvider></ToastProvider>
    </QueryClientProvider>)
    await screen.findByLabelText('Draft to edit')
    await user.click(screen.getByRole('button', { name: 'Conversation options' }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Could not delete the conversation.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pin conversation' })).toBeNull()
    // The server kept it, so the page keeps it too.
    expect(screen.getByLabelText('Draft to edit')).toBeInTheDocument()
    expect(screen.queryByText('Ask anything about your documents')).toBeNull()
    confirm.mockRestore()
  })

  it('a thread opened at /app/ask/{id} becomes the one the DocBot menu reopens', async () => {
    sessionStorage.setItem('docbot-thread:owner-a', 'older-thread')
    vi.mocked(getConversation).mockImplementation(async id => conversation(id))
    at('/app/ask/b')
    await screen.findByLabelText('Draft to edit')
    expect(sessionStorage.getItem('docbot-thread:owner-a')).toBe('b')
  })
})
