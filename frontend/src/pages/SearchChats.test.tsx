// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { listConversations, deleteConversation, renameConversation, togglePinConversation, type Conversation } from '@/lib/api'
import { ToastProvider } from '@/components/Toast'
import SearchChats from './SearchChats'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    listConversations: vi.fn(),
    deleteConversation: vi.fn(),
    renameConversation: vi.fn(),
    togglePinConversation: vi.fn(),
  }
})

const chat = (id: string, title: string, pinned = false) =>
  ({ id, title, is_pinned: pinned, created_at: '2026-11-11T10:00:00', updated_at: '2026-11-11T10:00:00' }) as Conversation

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider>
        <MemoryRouter initialEntries={['/app/chats']}>
          <SearchChats />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
}

async function openMenu(user: ReturnType<typeof userEvent.setup>, title: string) {
  await user.click(await screen.findByRole('button', { name: 'Conversation options for ' + title }))
}

beforeEach(() => {
  vi.mocked(listConversations).mockResolvedValue([chat('c1', 'When is my bill due'), chat('c2', 'Split the gas bill', true)])
  vi.mocked(togglePinConversation).mockResolvedValue(undefined as never)
  vi.mocked(renameConversation).mockResolvedValue(undefined as never)
  vi.mocked(deleteConversation).mockResolvedValue(undefined as never)
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Recent chats', () => {
  it('says so when the chats cannot be loaded, and Try again loads them', async () => {
    vi.mocked(listConversations).mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
    renderPage()
    expect((await screen.findByText('Could not load your chats.')).closest('[role=alert]')).not.toBeNull()
    expect(screen.queryByText('Loading chats…')).toBeNull()
    expect(screen.queryByText('No conversations yet')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(listConversations).toHaveBeenCalledTimes(2))
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('When is my bill due')).toBeInTheDocument()
    expect(screen.queryByText('Could not load your chats.')).toBeNull()
  })

  it('is headed "Recent chats", shown on desktop and read out but not shown on a phone, where the top bar has it (plan PR 7, Task 5)', async () => {
    renderPage()
    const heading = await screen.findByRole('heading', { level: 1, name: 'Recent chats' })
    expect(heading).toHaveClass('max-lg:sr-only')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('shows content-shaped skeletons while loading, then fades the list up once', async () => {
    let finish: (value: Conversation[]) => void = () => {}
    vi.mocked(listConversations).mockImplementation(() => new Promise(resolve => { finish = resolve }))
    window.matchMedia = vi.fn((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
    renderPage()
    expect(document.querySelectorAll('.skeleton').length).toBeGreaterThan(0)
    expect(document.querySelector('.animate-pulse')).toBeNull()
    finish([chat('c1', 'When is my bill due')])
    expect((await screen.findByText('When is my bill due')).closest('li')).toHaveClass('list-enter')
  })

  it("lists every chat without a document, whatever its title, and no document's own chat", async () => {
    vi.mocked(listConversations).mockResolvedValue([
      { ...chat('c1', '[urgent] when is it due?'), document_id: null },
      { ...chat('c2', '[Bill] Chat'), document_id: null },
      { ...chat('c3', '[Gas] Chat'), document_id: 'd1' },
    ])
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByRole('link', { name: '[urgent] when is it due?' })).toHaveAttribute('href', '/app/ask/c1')
    expect(screen.getByRole('link', { name: 'Bill chat' })).toBeInTheDocument()
    expect(screen.queryByText('[Gas] Chat')).toBeNull()
    await openMenu(user, 'Bill chat')
    await user.click(await screen.findByRole('menuitem', { name: 'Pin conversation' }))
    await waitFor(() => expect(listConversations).toHaveBeenCalledTimes(2))
    expect(screen.queryByText('[Gas] Chat')).toBeNull()
  })

  it('shows an old "[Bill] Chat" as "Bill chat", found and renamed by that name, and leaves other titles alone', async () => {
    const titles = ['[Bill] Chat', '[Water [2026]] Chat', '[urgent] when is it due?', '[Bill] Chat about rent', '[] Chat', '[Bill] chat']
    vi.mocked(listConversations).mockResolvedValue(titles.map((title, i) => ({ ...chat(`c${i}`, title), document_id: null })))
    const user = userEvent.setup()
    renderPage()
    await screen.findByRole('link', { name: 'Bill chat' })
    expect(screen.getAllByRole('listitem').map(row => within(row).getByRole('link').textContent)).toEqual(
      ['Bill chat', 'Water [2026] chat', '[urgent] when is it due?', '[Bill] Chat about rent', '[] Chat', '[Bill] chat'])
    await user.type(screen.getByLabelText('Search chats'), 'bill chat')
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    await openMenu(user, 'Bill chat')
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    const field = await screen.findByRole('textbox', { name: 'Conversation title' })
    expect(field).toHaveValue('Bill chat')
    expect(field).toHaveAttribute('maxlength', '255')
    expect(renameConversation).not.toHaveBeenCalled()
  })

  it('pins a conversation', async () => {
    const user = userEvent.setup()
    renderPage()
    await openMenu(user, 'When is my bill due')
    await user.click(await screen.findByRole('menuitem', { name: 'Pin conversation' }))
    await waitFor(() => expect(togglePinConversation).toHaveBeenCalledWith('c1', true))
  })

  it('offers Unpin for a pinned conversation', async () => {
    const user = userEvent.setup()
    renderPage()
    await openMenu(user, 'Split the gas bill')
    await user.click(await screen.findByRole('menuitem', { name: 'Unpin' }))
    await waitFor(() => expect(togglePinConversation).toHaveBeenCalledWith('c2', false))
  })

  it('renames a conversation', async () => {
    const user = userEvent.setup()
    renderPage()
    await openMenu(user, 'When is my bill due')
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }))
    const field = await screen.findByRole('textbox', { name: 'Conversation title' })
    await waitFor(() => expect(field).toHaveFocus())
    await user.clear(field)
    await user.type(field, 'Electricity due date{Enter}')
    await waitFor(() => expect(renameConversation).toHaveBeenCalledWith('c1', 'Electricity due date'))
  })

  it("deletes a conversation once the owner confirms in the app's own dialog (plan PR 7, Revision 5)", async () => {
    const user = userEvent.setup()
    renderPage()
    await openMenu(user, 'When is my bill due')
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const ask = await screen.findByRole('alertdialog', { name: "Delete this conversation? This can't be undone." })
    expect(deleteConversation).not.toHaveBeenCalled()
    await user.click(within(ask).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleteConversation).toHaveBeenCalledWith('c1'))
  })

  it('keeps the conversation and sends no delete when the owner cancels', async () => {
    const user = userEvent.setup()
    renderPage()
    await openMenu(user, 'When is my bill due')
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }))
    const ask = await screen.findByRole('alertdialog', { name: "Delete this conversation? This can't be undone." })
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(deleteConversation).not.toHaveBeenCalled()
    expect(screen.getByText('When is my bill due')).toBeInTheDocument()
  })

  it('says so when an update fails', async () => {
    const user = userEvent.setup()
    vi.mocked(togglePinConversation).mockRejectedValue(new Error('offline'))
    renderPage()
    await openMenu(user, 'When is my bill due')
    await user.click(await screen.findByRole('menuitem', { name: 'Pin conversation' }))
    expect(await screen.findByText('Could not update the conversation.', { selector: 'p' })).toBeVisible()
  })
})

describe('Recent chats on a phone (PR 7b design review round 3)', () => {
  const media = window.matchMedia
  afterEach(() => { window.matchMedia = media })
  function width(phone: boolean) {
    window.matchMedia = vi.fn((query: string) => ({ matches: query.startsWith('not all and (min-width: 64rem)') ? phone : false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
  }

  it('lines the rows up with the 16 px edge, as the label and hairlines are', async () => {
    renderPage()
    const row = (await screen.findByText('When is my bill due')).closest('li')!
    expect(row).toHaveClass('px-2', 'max-lg:px-0')
  })

  it('does not focus the search field on arrival on a phone, but does on desktop', async () => {
    width(true)
    renderPage()
    await screen.findByText('When is my bill due')
    expect(screen.getByPlaceholderText('Search chats')).not.toHaveFocus()
    cleanup()
    width(false)
    renderPage()
    await screen.findByText('When is my bill due')
    expect(screen.getByPlaceholderText('Search chats')).toHaveFocus()
  })
})

describe('Recent chats loading (PR 7b design review round 4)', () => {
  it('holds the "Recent" label open while loading, so the list does not drop when it loads', () => {
    vi.mocked(listConversations).mockImplementation(() => new Promise(() => {}))
    renderPage()
    const status = screen.getByText('Loading chats…').closest<HTMLElement>('[role="status"]')!
    expect(status.querySelector('[data-skeleton="label"]')).toHaveClass('mb-3', 'h-4')
    expect(status.querySelector('.divide-y')).not.toBeNull()
  })
})
