// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach, onTestFinished } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { StrictMode } from 'react'
import { render, screen, cleanup, fireEvent, waitFor, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, Link, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiError, askQuestion, createConversation, deleteConversation, getConversation, getDocument, getHousemates, getOverview, renameConversation, sendMessage, togglePinConversation, type ConversationDetail, type Document, type ReminderProposal } from '@/lib/api'
import { overviewFixture } from '@/lib/overviewFixture'
import { ToastProvider } from '@/components/Toast'
import { AuthProvider, useAuth } from '@/lib/auth'
import { endSession } from '@/lib/session'
import { trackReply } from '@/lib/waitingReplies'
import AskAI from './AskAI'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, getConversation: vi.fn(), createConversation: vi.fn(), sendMessage: vi.fn(), askQuestion: vi.fn(), getDocument: vi.fn(), getHousemates: vi.fn(), deleteConversation: vi.fn(async () => undefined), togglePinConversation: vi.fn(async () => undefined), renameConversation: vi.fn(async () => undefined), getOverview: vi.fn(async () => overviewFixture()) }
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

describe('a chat reopened at its address', () => {
  function open(id: string) {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AuthProvider><MemoryRouter initialEntries={[`/app/ask/${id}`]}>
          <Routes><Route path="/app/ask/:conversationId" element={<AskAI />} /></Routes>
        </MemoryRouter></AuthProvider>
      </QueryClientProvider>,
    )
  }

  it('offers Unpin for a chat that is already pinned', async () => {
    vi.mocked(getConversation).mockResolvedValue({ ...conversation('a'), is_pinned: true })
    open('a')
    await screen.findByText('Here is a draft.')
    await userEvent.click(screen.getByRole('button', { name: 'Conversation options' }))
    expect(await screen.findByText('Unpin')).toBeInTheDocument()
    expect(screen.queryByText('Pin conversation')).toBeNull()
  })

  it.each([['doc-1', 'doc-1'], [null, undefined]])('keeps the fallback answer to its document (%s)', async (documentId, scope) => {
    vi.mocked(getConversation).mockResolvedValue({ ...conversation('a'), document_id: documentId })
    vi.mocked(sendMessage).mockRejectedValue(new Error('offline'))
    vi.mocked(askQuestion).mockResolvedValue({ answer: 'A plain answer.', sources: [] } as never)
    open('a')
    await screen.findByText('Here is a draft.')
    await userEvent.type(screen.getByPlaceholderText('Message DocBot'), 'How much?{Enter}')
    expect(await screen.findByText('A plain answer.')).toBeInTheDocument()
    expect(askQuestion).toHaveBeenCalledWith('How much?', scope, expect.any(Array))
  })
})

describe('a reply that arrives after the owner has left its chat', () => {
  type Saved = { id: string; role: string; content: string; sources: null; action: null }
  const token = 'h.' + btoa(JSON.stringify({ sub: 'owner-a' })) + '.s'
  const key = 'docbot-thread:owner-a'
  let chats: Record<string, Saved[]>
  let finish: Record<string, (outcome?: Error) => Promise<void>>
  const message = (id: string, role: string, content: string): Saved => ({ id, role, content, sources: null, action: null })

  beforeEach(() => {
    localStorage.setItem('token', token)
    chats = { a: [message('a1', 'assistant', 'Earlier in A.')], b: [message('b1', 'assistant', 'Earlier in B.')] }
    finish = {}
    // A server that saves the question and the reply together, when the reply is finished.
    vi.mocked(getConversation).mockImplementation(async id => {
      if (!chats[id]) throw new ApiError(404, 'Conversation not found')
      return { id, title: `Chat ${id}`, document_id: null, is_pinned: false, messages: [...chats[id]] } as never
    })
    vi.mocked(createConversation).mockImplementation(async () => { chats.new = []; return { id: 'new' } as never })
    vi.mocked(deleteConversation).mockImplementation(async id => { delete chats[id] })
    vi.mocked(sendMessage).mockImplementation((id, question) => new Promise((resolve, reject) => {
      finish[id] = async outcome => {
        await act(async () => {
          if (outcome) return reject(outcome)
          if (!chats[id]) return reject(new ApiError(404, 'Conversation not found'))
          const reply = message(`${id}-reply`, 'assistant', `Reply to ${question}`)
          chats[id].push(message(`${id}-question`, 'user', question), reply)
          resolve({ user_message: chats[id][chats[id].length - 2], assistant_message: reply } as never)
        })
      }
    }))
  })
  afterEach(() => {
    localStorage.removeItem('token')
    sessionStorage.removeItem(key)
    vi.mocked(deleteConversation).mockReset().mockResolvedValue(undefined)
    vi.mocked(askQuestion).mockReset()
  })

  function Ask() {
    return <>
      <Link to="/app/ask/a">Open A</Link><Link to="/app/ask/b">Open B</Link><Link to="/app/chats">Leave</Link>
      <Link to="/app/ask" state={{ question: 'From the Overview' }}>Hand over</Link>
      <Routes>
        <Route path="/app/ask" element={<AskAI />} />
        <Route path="/app/ask/:conversationId" element={<AskAI />} />
        <Route path="/app/chats" element={<p>Recent chats page</p>} />
      </Routes>
    </>
  }
  const open = (path: string) => render(
    <StrictMode><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider><AuthProvider><MemoryRouter initialEntries={[path]}><Ask /></MemoryRouter></AuthProvider></ToastProvider>
    </QueryClientProvider></StrictMode>)
  const to = (name: string) => userEvent.click(screen.getByRole('link', { name }))
  const box = () => screen.getByPlaceholderText('Message DocBot')
  const dots = () => screen.queryByRole('status', { name: 'DocBot is writing' })
  const ask = async (text: string) => { await waitFor(() => expect(box()).toBeEnabled()); await userEvent.type(box(), `${text}{Enter}`) }
  const once = (text: string) => expect(screen.getAllByText(text)).toHaveLength(1)

  it.each([['straight', []], ['through Recent chats', ['Leave']]])('stays out of the other chat and is in its own when opened again (%s)', async (_, way) => {
    open('/app/ask/a')
    await screen.findByText('Earlier in A.')
    await ask('Question for A')
    await waitFor(() => expect(finish.a).toBeDefined())
    expect(dots()).toBeInTheDocument()
    expect(box()).toBeDisabled()

    for (const step of way) await to(step)
    await to('Open B')
    await screen.findByText('Earlier in B.')
    expect(screen.queryByText('Question for A')).toBeNull()
    expect(dots()).toBeNull()
    expect(box()).toBeEnabled()

    await finish.a()
    expect(screen.queryByText('Reply to Question for A')).toBeNull()
    for (const step of way) await to(step)
    await to('Open A')
    expect(await screen.findByText('Reply to Question for A')).toBeInTheDocument()
    once('Question for A')
    expect(dots()).toBeNull()
    expect(askQuestion).not.toHaveBeenCalled()
  })

  it.each([['straight', []], ['through Recent chats', ['Leave']]])('still shows the question and the dots when the owner comes back early (%s)', async (_, way) => {
    open('/app/ask/a')
    await screen.findByText('Earlier in A.')
    await ask('Question for A')
    await waitFor(() => expect(finish.a).toBeDefined())
    for (const step of way) await to(step)
    await to('Open B')
    await screen.findByText('Earlier in B.')
    for (const step of way) await to(step)
    await to('Open A')
    expect(await screen.findByText('Question for A')).toBeInTheDocument()
    expect(dots()).toBeInTheDocument()
    expect(box()).toBeDisabled()
    await finish.a()
    expect(await screen.findByText('Reply to Question for A')).toBeInTheDocument()
    once('Question for A')
    once('Reply to Question for A')
    expect(dots()).toBeNull()
    expect(box()).toBeEnabled()
  })

  it.each([['before', true], ['after', false]])('shows its steps when it arrives %s the owner comes back, and none under an old reply', async (_, first) => {
    const steps = (content: string) => screen.getByText(content).closest('[data-message]')!.querySelector('details')
    const action = (text: string) => ({ kind: 'answer', meta: { selector: 'rules', model: null, fallback_reason: null }, trace: [{ kind: 'understood', text, documents: [] }] }) as never
    chats.a.push({ ...message('a2', 'assistant', 'Second in A.'), action: action('An earlier step.') })
    let reply!: () => Promise<void>
    vi.mocked(sendMessage).mockImplementationOnce((id, question) => new Promise(resolve => {
      reply = () => act(async () => {
        const written = { ...message('late', 'assistant', 'The late reply.'), action: action('A late step.') }
        chats[id].push(message('late-question', 'user', question), written)
        resolve({ user_message: {}, assistant_message: written } as never)
      })
    }))
    open('/app/ask/a')
    await screen.findByText('Second in A.')
    await ask('Question for A')
    await waitFor(() => expect(reply).toBeDefined())
    await to('Open B')
    await screen.findByText('Earlier in B.')
    if (first) await reply()
    await to('Open A')
    if (!first) {
      await screen.findByText('Question for A')
      expect(steps('Second in A.')).toHaveAttribute('open')
      await reply()
    }
    await screen.findByText('The late reply.')
    expect(steps('The late reply.')).toHaveAttribute('open')
    expect(steps('The late reply.')).toHaveTextContent('A late step.')
    expect(steps('Second in A.')).not.toHaveAttribute('open')
    expect(steps('Earlier in A.')).toBeNull()
  })

  it('is shown once when it is saved while its chat is being opened', async () => {
    open('/app/ask/a')
    await screen.findByText('Earlier in A.')
    await ask('Question for A')
    await waitFor(() => expect(finish.a).toBeDefined())
    await to('Open B')
    await screen.findByText('Earlier in B.')
    // The history is read before the reply is saved, and arrives after it.
    let deliver!: () => void
    const early = { id: 'a', title: 'Chat a', document_id: null, is_pinned: false, messages: [...chats.a] }
    vi.mocked(getConversation).mockImplementationOnce(() => new Promise(resolve => { deliver = () => resolve(early as never) }))
    await to('Open A')
    await finish.a()
    await act(async () => { deliver() })
    expect(await screen.findByText('Reply to Question for A')).toBeInTheDocument()
    once('Question for A')
    once('Reply to Question for A')
  })

  it('keeps two running replies apart, each with its own dots', async () => {
    open('/app/ask/a')
    await screen.findByText('Earlier in A.')
    await ask('Question for A')
    await waitFor(() => expect(finish.a).toBeDefined())
    await to('Open B')
    await screen.findByText('Earlier in B.')
    await ask('Question for B')
    await waitFor(() => expect(finish.b).toBeDefined())
    await finish.a()
    expect(dots()).toBeInTheDocument()
    expect(box()).toBeDisabled()
    expect(screen.queryByText('Reply to Question for A')).toBeNull()
    await finish.b()
    expect(await screen.findByText('Reply to Question for B')).toBeInTheDocument()
    expect(dots()).toBeNull()
  })

  it('stays in its chat when a new chat is started meanwhile', async () => {
    open('/app/ask/a')
    await screen.findByText('Earlier in A.')
    await ask('Question for A')
    await waitFor(() => expect(finish.a).toBeDefined())
    await to('Leave')
    await to('Hand over')
    expect(await screen.findByText('From the Overview')).toBeInTheDocument()
    await waitFor(() => expect(finish.new).toBeDefined())
    await finish.a()
    expect(screen.queryByText('Reply to Question for A')).toBeNull()
    expect(dots()).toBeInTheDocument()
    await finish.new()
    expect(await screen.findByText('Reply to From the Overview')).toBeInTheDocument()
    expect(createConversation).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem(key)).toBe('new')
  })

  it('does not take the page back when a new chat gets its id after the owner has opened another', async () => {
    let create!: () => void
    vi.mocked(createConversation).mockImplementation(() => new Promise(resolve => { create = () => { chats.new = []; resolve({ id: 'new' } as never) } }))
    open('/app/ask')
    await ask('First question')
    await waitFor(() => expect(create).toBeDefined())
    await to('Open B')
    await screen.findByText('Earlier in B.')
    await act(async () => { create() })
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('new', 'First question'))
    await finish.new()
    expect(screen.getByText('Earlier in B.')).toBeInTheDocument()
    expect(screen.queryByText(/First question/)).toBeNull()
    expect(sessionStorage.getItem(key)).toBe('b')
    await ask('Question for B')
    await waitFor(() => expect(sendMessage).toHaveBeenLastCalledWith('b', 'Question for B'))
    await finish.b()
  })

  it('goes with its chat when that chat is deleted, and the empty page can be used at once', async () => {
    open('/app/ask/a')
    await screen.findByText('Earlier in A.')
    await ask('Question for A')
    await waitFor(() => expect(finish.a).toBeDefined())
    await userEvent.click(screen.getByRole('button', { name: 'Conversation options' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(within(await confirmBox()).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Ask anything about your documents')).toBeInTheDocument()
    expect(dots()).toBeNull()
    expect(box()).toBeEnabled()
    await finish.a()
    expect(screen.getByText('Ask anything about your documents')).toBeInTheDocument()
    // The question went with the chat, so it is not answered another way.
    expect(askQuestion).not.toHaveBeenCalled()
    await ask('A new start')
    await waitFor(() => expect(sendMessage).toHaveBeenLastCalledWith('new', 'A new start'))
    await finish.new()
    expect(await screen.findByText('Reply to A new start')).toBeInTheDocument()
  })

  it('closes an open delete question when another chat is opened', async () => {
    open('/app/ask/a')
    await screen.findByText('Earlier in A.')
    await userEvent.click(screen.getByRole('button', { name: 'Conversation options' }))
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await confirmBox()
    fireEvent.click(screen.getByText('Open B'))
    await screen.findByText('Earlier in B.')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(deleteConversation).not.toHaveBeenCalled()
  })

  it.each([['/app/ask', 'the remembered chat'], ['/app/ask/gone', 'the chat in the address']])('opens an empty page that works when %s no longer exists', async path => {
    sessionStorage.setItem(key, 'gone')
    open(path)
    expect(await screen.findByText('Ask anything about your documents')).toBeInTheDocument()
    expect(screen.queryByText('Loading conversation…')).toBeNull()
    expect(sessionStorage.getItem(key)).toBeNull()
    await ask('A new start')
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith('new', 'A new start'))
    await finish.new()
    expect(await screen.findByText('Reply to A new start')).toBeInTheDocument()
  })

  it('closes an open rename question when another chat is opened, and renames nothing', async () => {
    open('/app/ask/a')
    await screen.findByText('Earlier in A.')
    await userEvent.click(screen.getByRole('button', { name: 'Conversation options' }))
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))
    await userEvent.type(await screen.findByLabelText('Conversation title'), ' for A')
    fireEvent.click(screen.getByText('Open B'))
    await screen.findByText('Earlier in B.')
    expect(screen.queryByRole('dialog', { name: 'Rename conversation' })).toBeNull()
    expect(renameConversation).not.toHaveBeenCalled()
  })

  it('sends one question once, to one new chat, however fast it is sent again', async () => {
    open('/app/ask')
    await waitFor(() => expect(box()).toBeEnabled())
    fireEvent.change(box(), { target: { value: 'Only once' } })
    act(() => { for (let n = 0; n < 3; n++) fireEvent.keyDown(box(), { key: 'Enter' }) })
    await waitFor(() => expect(finish.new).toBeDefined())
    await finish.new()
    expect(await screen.findByText('Reply to Only once')).toBeInTheDocument()
    once('Only once')
    expect(createConversation).toHaveBeenCalledTimes(1)
    expect(sendMessage).toHaveBeenCalledTimes(1)
  })

  it('leaves a fallback answer out of the other chat too', async () => {
    let answer!: (value: never) => void
    vi.mocked(askQuestion).mockImplementation(() => new Promise(resolve => { answer = resolve }))
    open('/app/ask/a')
    await screen.findByText('Earlier in A.')
    await ask('Question for A')
    await waitFor(() => expect(finish.a).toBeDefined())
    await finish.a(new Error('offline'))
    await waitFor(() => expect(answer).toBeDefined())
    await to('Open B')
    await screen.findByText('Earlier in B.')
    await act(async () => { answer({ answer: 'A plain answer.', sources: [] } as never) })
    expect(screen.queryByText('A plain answer.')).toBeNull()
    expect(box()).toBeEnabled()
  })
})

describe('when the session ends while DocBot is answering', () => {
  const token = (sub: string) => 'h.' + btoa(JSON.stringify({ sub })) + '.s'
  const proposal = { kind: 'reminder_proposal', document_id: 'doc-1', proposal: { id: 'p1' } }
  const changes: [string, () => void][] = [
    ['a sign-in in this tab', () => localStorage.setItem('token', token('owner-b'))],
    ['a sign-in in another tab', () => {
      localStorage.setItem('token', token('owner-b'))
      window.dispatchEvent(new StorageEvent('storage', { key: 'token', newValue: token('owner-b') }))
    }],
    ['signing out and in again as the same person', () => { endSession(); localStorage.setItem('token', token('owner-a')) }],
    ['a sign-out', () => {
      localStorage.removeItem('token')
      window.dispatchEvent(new StorageEvent('storage', { key: 'token', newValue: null }))
    }],
  ]
  let client: QueryClient
  beforeEach(() => {
    localStorage.setItem('token', token('owner-a'))
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    vi.mocked(getConversation).mockReset()
    vi.mocked(askQuestion).mockResolvedValue({ answer: 'A plain answer.', sources: [] } as never)
  })
  afterEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    for (const call of [getConversation, createConversation, sendMessage, askQuestion]) vi.mocked(call).mockReset()
  })
  // The app opens its pages again for a new session (App.tsx).
  function PerSession() { return <AskAI key={useAuth().sessionId} /> }
  const open = () => render(
    <QueryClientProvider client={client}><AuthProvider><MemoryRouter initialEntries={['/app/ask']}>
      <Routes><Route path="/app/ask" element={<PerSession />} /></Routes>
    </MemoryRouter></AuthProvider></QueryClientProvider>)
  const ask = async () => userEvent.type(await screen.findByPlaceholderText('Message DocBot'), 'Private question{Enter}')
  function later<T>() {
    let resolve!: (value: T) => void, reject!: (error: Error) => void
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
    return { promise, resolve: (value: T) => act(async () => { resolve(value) }), reject: (error: Error) => act(async () => { reject(error) }) }
  }

  it.each(changes)('%s stops the question before it is sent', async (_, change) => {
    const created = later<never>()
    vi.mocked(createConversation).mockReturnValue(created.promise)
    open()
    await ask()
    act(change)
    await created.resolve({ id: 'new' } as never)
    expect(sendMessage).not.toHaveBeenCalled()
    expect(askQuestion).not.toHaveBeenCalled()
    expect(sessionStorage).toHaveLength(0)
  })

  it.each(changes)('%s stops the question from being asked another way', async (_, change) => {
    const sent = later<never>()
    vi.mocked(createConversation).mockResolvedValue({ id: 'new' } as never)
    vi.mocked(sendMessage).mockReturnValue(sent.promise)
    open()
    await ask()
    await waitFor(() => expect(sendMessage).toHaveBeenCalled())
    act(change)
    await sent.reject(new ApiError(500, 'Server error'))
    expect(askQuestion).not.toHaveBeenCalled()
  })

  it.each(changes)('%s keeps the reply out of the cache and off the page', async (_, change) => {
    const sent = later<never>()
    vi.mocked(createConversation).mockResolvedValue({ id: 'new' } as never)
    vi.mocked(sendMessage).mockReturnValue(sent.promise)
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    open()
    await ask()
    await waitFor(() => expect(sendMessage).toHaveBeenCalled())
    act(change)
    await sent.resolve({ user_message: {}, assistant_message: { id: 'm', role: 'assistant', content: 'Private reply', sources: null, action: proposal } } as never)
    expect(invalidate).not.toHaveBeenCalled()
    expect(screen.queryByText('Private reply')).toBeNull()
  })

  it.each(changes)('%s stops a rename that was still open', async (_, change) => {
    sessionStorage.setItem('docbot-thread:owner-a', 'mine')
    vi.mocked(getConversation).mockResolvedValue({ id: 'mine', title: 'Mine', messages: [{ id: 'm', role: 'assistant', content: 'Earlier.', action: null, sources: null }] } as never)
    open()
    await screen.findByText('Earlier.')
    await userEvent.click(screen.getByRole('button', { name: 'Conversation options' }))
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))
    const save = within(await screen.findByRole('dialog', { name: 'Rename conversation' })).getByRole('button', { name: 'Save' })
    // On a phone the answer arrives only after the sheet has closed, so the session can end in between.
    await act(async () => { save.click(); change() })
    expect(renameConversation).not.toHaveBeenCalled()
  })

  it.each(changes)('%s stops a chat from being read again or remembered', async (_, change) => {
    sessionStorage.setItem('docbot-thread:owner-a', 'mine')
    const read = later<never>()
    vi.mocked(getConversation).mockReturnValueOnce(read.promise).mockResolvedValue({ id: 'x', title: '', messages: [] } as never)
    trackReply('mine', 'Private question', new Promise(() => {}))
    open()
    await waitFor(() => expect(getConversation).toHaveBeenCalledWith('mine'))
    act(change)
    await read.reject(new ApiError(404, 'Conversation not found'))
    // The other account cannot see the chat, which says nothing about whether it exists.
    expect(sessionStorage.getItem('docbot-thread:owner-a')).toBe('mine')
    expect(getConversation).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Private question')).toBeNull()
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
    vi.mocked(createConversation).mockResolvedValue({ id: 'c9', title: '', document_id: null, is_pinned: false, created_at: '2026-11-20T10:00:00', updated_at: '2026-11-20T10:00:00' })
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
    vi.mocked(createConversation).mockResolvedValue({ id: 'c9', title: '', document_id: null, is_pinned: false, created_at: '2026-11-20T10:00:00', updated_at: '2026-11-20T10:00:00' })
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
    let write = () => {}
    vi.mocked(sendMessage).mockReturnValue(new Promise(resolve => {
      write = () => resolve({ user_message: {}, assistant_message: { content: 'New draft.', sources: null, action: replied } } as never)
    }))
    const scroll = vi.mocked(Element.prototype.scrollIntoView)
    render(<QueryClientProvider client={new QueryClient()}><AuthProvider><MemoryRouter initialEntries={['/app/ask/a']}><Routes>
      <Route path="/app/ask/:conversationId" element={<AskAI />} />
    </Routes></MemoryRouter></AuthProvider></QueryClientProvider>)
    // A chat scrolls just after its messages are drawn, so under load their text can be found first. Each step below
    // waits for its own scroll.
    const scrolled = () => waitFor(() => expect(scroll).toHaveBeenCalled())
    scroll.mockClear()
    await screen.findByText('Here is a draft.')
    await scrolled()
    const restored = scroll.mock.calls.slice(-1)[0]?.[0]
    const restoredTo = scroll.mock.contexts.slice(-1)[0] as HTMLElement | undefined
    scroll.mockClear()
    await userEvent.setup().type(screen.getByPlaceholderText('Message DocBot'), 'Another{Enter}')
    await scrolled()
    scroll.mockClear()
    write()
    const reply = (await screen.findByText('New draft.')).closest('[data-message]')
    await scrolled()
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
    expect(wrapper).toHaveClass('focus-within:border-foreground')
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
      matches: query === '(min-width: 80rem)' && wide,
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
    const question = 'When is Synthetic broadband bill for the flat in Athlone due?'
    home(false, overviewFixture({ suggestions: [{ label: 'When is Synthetic broadband bill for the flat i… due?', question }] }))
    const group = await screen.findByRole('group', { name: 'Suggestions' })
    expect(group).toHaveClass('lg:hidden', 'flex-wrap')
    expect(group).not.toHaveClass('overflow-x-auto')
    for (const button of within(group).getAllByRole('button')) expect(button).toHaveClass('min-h-11', 'max-w-full', 'wrap-anywhere')
    await userEvent.click(within(group).getByRole('button', { name: 'When is Synthetic broadband bill for the flat i… due?' }))
    expect(screen.getByPlaceholderText('Message DocBot')).toHaveValue(question)
    expect(screen.getByPlaceholderText('Message DocBot')).toHaveFocus()
  })

  it('offers no suggestions when the documents give it none', async () => {
    home(false)
    await screen.findByText('Ask anything about your documents')
    expect(screen.queryByRole('group', { name: 'Suggestions' })).toBeNull()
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

  it('shows the keeping-track panel from 80rem with only the groups that have data', async () => {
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

  it('opens the same groups from the Activity button below 80rem', async () => {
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
    vi.mocked(createConversation).mockResolvedValue({ id: 'c-new', title: '', document_id: null, is_pinned: false, created_at: '2026-11-20T10:00:00', updated_at: '2026-11-20T10:00:00' })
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
    vi.mocked(createConversation).mockResolvedValue({ id: 'c-fresh', title: '', document_id: null, is_pinned: false, created_at: '2026-12-01T10:00:00', updated_at: '2026-12-01T10:00:00' })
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
    window.matchMedia = vi.fn((query: string) => ({ matches: query.includes('reduced-motion') ? reduce : query.includes('min-width: 64rem') && !query.startsWith('not'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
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
    vi.mocked(createConversation).mockResolvedValue({ id: 'c-new', title: '', document_id: null, is_pinned: false, created_at: '2026-12-01T10:00:00', updated_at: '2026-12-01T10:00:00' })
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
    window.matchMedia = vi.fn((query: string) => ({ matches: query.startsWith('not all and (min-width: 64rem)'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
    page()
    await screen.findByPlaceholderText('Message DocBot')
    const bar = observed.find(el => el.classList.contains('docbot-composer-bar'))!
    // The composer sits on the 64 px bottom menu: its top is 64 + 80 px from the viewport's bottom.
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({ top: window.innerHeight - 144, height: 80 } as DOMRect)
    act(() => report())
    expect(document.documentElement.style.getPropertyValue('--toast-bottom')).toBe('156px')
  })
})

describe('the chat page fixes', () => {
  const NOT_FOUND = "I couldn't find this in your documents."
  const source = { document_id: 'd1', document_title: 'Gas bill', chunk_text: 'Total due', similarity: 1 }
  let phone = false
  let answer: (content: string) => Promise<void>

  beforeEach(() => {
    phone = false
    window.matchMedia = vi.fn((query: string) => ({
      matches: phone && query.startsWith('not all'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia
    localStorage.setItem('token', 'h.' + btoa(JSON.stringify({ sub: 'owner-a' })) + '.s')
    vi.mocked(getConversation).mockImplementation(async id => ({
      id, title: 'Bills', document_id: null, is_pinned: false,
      messages: [{ id: 'm0', role: 'assistant', content: `Earlier in ${id}.`, sources: null, action: null }],
    }) as never)
    vi.mocked(createConversation).mockResolvedValue({ id: 'c-new' } as never)
    vi.mocked(sendMessage).mockImplementation(() => new Promise(resolve => {
      answer = content => act(async () => { resolve({ assistant_message: { id: 'm9', role: 'assistant', content, sources: [source], action: null } } as never) })
    }))
  })
  afterEach(() => { localStorage.clear(); sessionStorage.clear(); delete (window as Partial<Window>).matchMedia })

  const open = (entry: string | object = '/app/ask/a', strict = false) => {
    const page = <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider><AuthProvider><MemoryRouter initialEntries={[entry]}>
        <Link to="/app/ask/b">Open B</Link>
        <Routes><Route path="/app/ask" element={<AskAI />} /><Route path="/app/ask/:conversationId" element={<AskAI />} /></Routes>
      </MemoryRouter></AuthProvider></ToastProvider>
    </QueryClientProvider>
    return render(strict ? <StrictMode>{page}</StrictMode> : page)
  }
  const box = () => screen.getByRole('textbox', { name: 'Message DocBot' })
  // As a browser does when the box is disabled, which jsdom does not do.
  const loseFocus = () => { const el = box() as HTMLTextAreaElement; el.disabled = false; el.blur(); el.disabled = true }
  const ask = async () => {
    await screen.findByText('Earlier in a.')
    await userEvent.type(box(), 'How much?{Enter}')
    await waitFor(() => expect(sendMessage).toHaveBeenCalled())
    loseFocus()
  }

  it.each([[NOT_FOUND, 'Looked in:', 'Sources:'], [` ${NOT_FOUND}\n`, 'Looked in:', 'Sources:'], [`${NOT_FOUND} Try the gas bill.`, 'Sources:', 'Looked in:'], ['It is €45.00.', 'Sources:', 'Looked in:']])(
    'heads the documents under "%s" with %s', async (content, label, other) => {
      open()
      await ask()
      await answer(content)
      expect(screen.getByText(label)).toHaveClass('text-xs')
      expect(screen.queryByText(other)).toBeNull()
      // A highlighted passage looks like the answer, so there is none when nothing was found.
      expect(screen.getByText(source.chunk_text).closest('mark') !== null).toBe(label === 'Sources:')
    })

  it('gives focus back to the message box after a reply', async () => {
    open()
    await ask()
    await answer('It is €45.00.')
    expect(box()).toHaveFocus()
  })

  it('leaves focus alone when the owner has moved it, or pressed somewhere else', async () => {
    open()
    await ask()
    act(() => screen.getByRole('link', { name: 'Recent chats' }).focus())
    await answer('It is €45.00.')
    expect(screen.getByRole('link', { name: 'Recent chats' })).toHaveFocus()
    act(() => (document.activeElement as HTMLElement).blur())

    await userEvent.type(box(), 'And when?{Enter}')
    loseFocus()
    fireEvent.pointerDown(document.body)
    await answer('On 23 November.')
    expect(box()).not.toHaveFocus()
  })

  it('gives focus to the message box after a question sent with its Send button', async () => {
    open()
    await screen.findByText('Earlier in a.')
    await userEvent.type(box(), 'How much?')
    await userEvent.click(screen.getByRole('button', { name: 'Send message' }))
    act(() => (document.activeElement as HTMLElement).blur())
    await answer('It is €45.00.')
    expect(box()).toHaveFocus()
  })

  it('does not open the keyboard over the reply on a phone', async () => {
    phone = true
    open()
    await ask()
    await answer('It is €45.00.')
    expect(box()).not.toHaveFocus()
  })

  it('does not focus the box of another chat opened meanwhile', async () => {
    open()
    await ask()
    // Without a press or a focus change, as the browser's Back does it.
    fireEvent.click(screen.getByRole('link', { name: 'Open B' }))
    await screen.findByText('Earlier in b.')
    await answer('It is €45.00.')
    expect(box()).not.toHaveFocus()
  })

  it('closes the conversation menu with Escape and returns to its button, which says whether it is open', async () => {
    open()
    await screen.findByText('Earlier in a.')
    const button = screen.getByRole('button', { name: 'Conversation options' })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    act(() => screen.getByRole('button', { name: 'Rename' }).focus())
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('button', { name: 'Rename' })).toBeNull()
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).toHaveFocus()
  })

  it('shows a question handed over from the Overview when React mounts the page twice', async () => {
    open({ pathname: '/app/ask', state: { question: 'When is my next bill due?' } }, true)
    expect(await screen.findByText('When is my next bill due?')).toBeInTheDocument()
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1))
    expect(createConversation).toHaveBeenCalledTimes(1)
    await answer('On 23 November.')
    expect(screen.getByText('When is my next bill due?')).toBeInTheDocument()
    expect(screen.getByText('On 23 November.')).toBeInTheDocument()
  })
})
