// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, within, act, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import App from '../App'
import { setDocBotWorking } from '../lib/docbotWorking'
import { getDocument, getDocuments, getOverview, listConversations, updateProfile, type Conversation, type Document } from '../lib/api'
import { attentionFixture, overviewFixture } from '../lib/overviewFixture'

vi.mock('../lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('../lib/api')>()
  return {
    ...actual,
    listConversations: vi.fn(async () => []),
    getDocument: vi.fn(),
    getProfile: vi.fn(async () => ({ display_name: 'Test', email: 'test@example.com' })),
    updateProfile: vi.fn(),
    getDocuments: vi.fn(async () => ({ documents: [], total: 0 })),
    getExpiringWarranties: vi.fn(async () => []),
    getHousemates: vi.fn(async () => []),
    getOverview: vi.fn(async () => overviewFixture({ counts: { total: 1 } })),
  }
})

// The pages are not under test; each one just names itself.
vi.mock('../pages/Overview', () => ({ default: () => <p>Overview page</p> }))
vi.mock('../pages/AskAI', () => ({ default: () => <p>Ask page</p> }))
vi.mock('../pages/Dashboard', () => ({ default: () => <p>Documents page</p> }))
vi.mock('../pages/Upload', () => ({ default: () => <p>Upload page</p> }))
vi.mock('../pages/Search', () => ({ default: () => <p>Search page</p> }))
vi.mock('../pages/Warranties', () => ({ default: () => <p>Warranties page</p> }))
vi.mock('../pages/SearchChats', () => ({ default: () => <p>Chats page</p> }))
vi.mock('../pages/Profile', () => ({ default: () => <p>Profile page</p> }))
vi.mock('../pages/DocumentDetail', () => ({ default: () => <p>Document page</p> }))

const token = `h.${btoa(JSON.stringify({ sub: 'a1' }))}.s`

function mediaAt(width: number, font = 16) {
  window.matchMedia = vi.fn((query: string) => {
    const min = /min-width:\s*(\d+)(px|rem)/.exec(query)
    const max = /max-width:\s*([\d.]+)px/.exec(query)
    const matched = min ? width >= Number(min[1]) * (min[2] === 'rem' ? font : 1) : max ? width <= Number(max[1]) : false
    return {
      matches: query.startsWith('not all and') ? !matched : matched,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      onchange: null,
      dispatchEvent: vi.fn(),
    }
  }) as unknown as typeof window.matchMedia
}

function renderShell(path = '/app/documents') {
  localStorage.setItem('token', token)
  localStorage.setItem('docvault-onboarding-done', '1')
  window.history.pushState({}, '', path)
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <App />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  mediaAt(1366)
  vi.mocked(getOverview).mockResolvedValue(overviewFixture({ counts: { total: 1 } }))
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.clearAllMocks()
})

describe('AppShell navigation', () => {
  it('shows the saved name in the sidebar without a reload', async () => {
    renderShell('/app/settings')
    const field = await screen.findByDisplayValue('Test')
    await userEvent.clear(field)
    await userEvent.type(field, 'Robin')
    vi.mocked(updateProfile).mockResolvedValueOnce({ display_name: 'Robin', email: 'test@example.com' })
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByRole('button', { name: /Account.*Robin/ })).toBeVisible()
  })
  it('the sidebar links to search and warranties, and Settings opens from the account menu', async () => {
    const user = userEvent.setup()
    renderShell()
    await screen.findByText('Documents page')

    await user.click(screen.getByRole('button', { name: 'Search' }))
    expect(await screen.findByText('Search page')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/app/search')

    await user.click(screen.getByRole('button', { name: 'Warranties' }))
    expect(await screen.findByText('Warranties page')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/app/warranties')

    await user.click(screen.getByRole('button', { name: /Account/ }))
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
  })

  it('on desktop, lists Settings in the account menu and opens the dialog from it', async () => {
    const user = userEvent.setup()
    renderShell()
    await screen.findByText('Documents page')
    expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Account/ }))
    for (const name of ['Profile', 'Settings', 'Theme', 'Log out']) expect(screen.getByRole('button', { name })).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(await screen.findByRole('dialog', { name: 'Settings' })).toBeInTheDocument()
  })

  it('opens the Overview at the home route and exposes the skip link first', async () => {
    const user = userEvent.setup()
    renderShell('/app')
    await screen.findByText('Overview page')
    await user.tab()
    expect(screen.getByRole('link', {name: 'Skip to content'})).toHaveFocus()
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    const overview = within(nav).getByRole('button', { name: 'Overview' })
    expect(overview).toHaveAttribute('aria-current', 'page')
    expect(overview.querySelector('svg[data-variant="head"]')).toBeNull()
    expect(within(nav).getByRole('button', { name: /^DocBot, / })).not.toHaveAttribute('aria-current')
    expect(document.getElementById('content')).toHaveClass('vault-room')
  })

  it('marks Overview current on /app/ too, and DocBot current on /app/ask and inside a conversation', async () => {
    renderShell('/app/')
    await screen.findByText('Overview page')
    expect(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('button', { name: 'Overview' })).toHaveAttribute('aria-current', 'page')
    cleanup()
    renderShell('/app/ask/123')
    await screen.findByText('Ask page')
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(within(nav).getByRole('button', {name: /^DocBot, /})).toHaveAttribute('aria-current','page')
    expect(within(nav).getByRole('button', {name: 'Overview'})).not.toHaveAttribute('aria-current')
    expect(within(nav).getByRole('button', {name: 'Documents'})).not.toHaveAttribute('aria-current')
  })

  it('shows the mascot with an idle face, the status light and its label when all is clear', async () => {
    renderShell('/app/documents')
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    const docBot = await within(nav).findByRole('button', { name: 'DocBot, All caught up' })
    const mark = docBot.querySelector('svg[data-variant="head"]')
    expect(mark).toHaveAttribute('data-state', 'idle')
    expect(mark).toHaveAttribute('width', '22')
    expect(docBot.querySelector('[data-part="led-tick"]')).toBeInTheDocument()
    expect(within(docBot).getByText('All caught up')).toBeVisible()
  })

  it('gives the mascot the needs-approval face and the amber bar when something needs a yes (Revision 3)', async () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({ attention: [attentionFixture('bill_unconfirmed', 'bill', 'October broadband bill')] }))
    renderShell('/app/documents')
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    const docBot = await within(nav).findByRole('button', { name: 'DocBot, 1 needs your yes' })
    expect(docBot.querySelector('svg[data-variant="head"]')).toHaveAttribute('data-state', 'needs-approval')
    // Beside the status text, not on the mascot, whose own badge it would double (review L2).
    expect(within(docBot).getByText('1 needs your yes').querySelector('[data-part="led-bar"]')).toBeInTheDocument()
  })

  it("keeps the light at the mascot's corner in the phone tab bar, where there is no status text", async () => {
    mediaAt(390)
    renderShell('/app/documents')
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    const docBot = await within(nav).findByRole('button', { name: 'DocBot, All caught up' })
    expect(docBot.querySelector('svg[data-variant="head"]')).toHaveAttribute('width', '24')
    expect(docBot.querySelector('svg.absolute [data-part="led-tick"]')).toBeInTheDocument()
  })

  it.each([16, 24, 32])('switches shell and navigation together at 64rem with a %ipx font', async font => {
    mediaAt(64 * font - 1, font)
    const { container, unmount } = renderShell('/app/documents')
    await screen.findByText('Documents page')
    expect(container.querySelector('.phone')).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toHaveClass('phone-tabbar')
    expect(document.getElementById('content')).toHaveClass('phone-main')
    unmount()
    mediaAt(64 * font, font)
    const desktop = renderShell('/app/documents')
    await screen.findByText('Documents page')
    expect(desktop.container.querySelector('.phone')).toBeNull()
    expect(desktop.container.querySelector('.phone-tabbar')).toBeNull()
  })

  it('puts the four labelled destinations in order in the phone tab bar, with the mascot only on DocBot', async () => {
    mediaAt(390)
    const user = userEvent.setup()
    renderShell('/app/ask')
    await screen.findByText('Ask page')
    const nav = screen.getByRole('navigation', {name:'Main navigation'})
    expect(within(nav).getAllByRole('button').map(b => b.getAttribute('aria-label')?.replace(/, .*/, ''))).toEqual(['Overview','Documents','Upload','DocBot'])
    expect(within(nav).getByRole('button', { name: 'Overview' }).querySelector('svg[data-variant="head"]')).toBeNull()
    expect(within(nav).getByRole('button', { name: /^DocBot, / }).querySelector('svg[data-variant="head"]')).toBeInTheDocument()
    await user.click(within(nav).getByRole('button', {name:'Upload'}))
    expect(await screen.findByText('Upload page')).toBeVisible()
    expect(screen.queryByRole('button', {name:'Open menu'})).not.toBeInTheDocument()
  })

  it('keeps secondary destinations reachable on a phone and closes the menu after navigation', async () => {
    mediaAt(390)
    const user = userEvent.setup()
    renderShell()
    await screen.findByText('Documents page')
    await user.click(await screen.findByRole('button', {name:/Account/}))
    expect(screen.getByRole('button',{name:'Warranties'})).toBeVisible()
    await user.click(screen.getByRole('button',{name:'Search'}))
    expect(await screen.findByText('Search page')).toBeVisible()
    await waitFor(() => expect(screen.queryByRole('button',{name:'Warranties'})).not.toBeInTheDocument())
  })

  it('moves between pages with a view transition', async () => {
    const start = vi.fn((update: () => void) => {
      update()
      return { finished: Promise.resolve(), ready: Promise.resolve(), updateCallbackDone: Promise.resolve(), skipTransition: vi.fn() }
    })
    ;(document as unknown as { startViewTransition: typeof start }).startViewTransition = start
    try {
      const user = userEvent.setup()
      renderShell('/app/documents')
      await screen.findByText('Documents page')
      const nav = screen.getByRole('navigation', { name: 'Main navigation' })
      await within(nav).findByRole('button', { name: 'DocBot, All caught up' })
      expect(within(nav).getAllByRole('button').map(b => b.getAttribute('aria-label'))).toEqual(['Overview', 'Documents', 'Upload', 'DocBot, All caught up'])
      await user.click(within(nav).getByRole('button', { name: /^DocBot, / }))
      expect(await screen.findByText('Ask page')).toBeVisible()
      expect(start).toHaveBeenCalled()
      expect(window.location.pathname).toBe('/app/ask')
      const presence = within(nav).getByRole('button', { name: /^DocBot, / })
      expect(presence).toBeVisible()
      expect(presence).not.toHaveAccessibleDescription(/\S/)
    } finally {
      delete (document as unknown as { startViewTransition?: unknown }).startViewTransition
    }
  })
})

describe('the phone account menu (L5, M2)', () => {
  it('closes when the page changes within the same section', async () => {
    mediaAt(390)
    const user = userEvent.setup()
    renderShell('/app/documents/d1')
    await screen.findByText('Document page')
    await user.click(await screen.findByRole('button', { name: /Account/ }))
    expect(screen.getByRole('button', { name: 'Warranties' })).toBeVisible()
    act(() => {
      window.history.pushState({}, '', '/app/documents')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await screen.findByText('Documents page')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Warranties' })).not.toBeInTheDocument())
  })

  it('stays closed when history returns to the page it was opened on (L-B)', async () => {
    mediaAt(390)
    const user = userEvent.setup()
    renderShell('/app/documents')
    await screen.findByText('Documents page')
    await user.click(await screen.findByRole('button', { name: /Account/ }))
    expect(screen.getByRole('button', { name: 'Warranties' })).toBeVisible()
    const goTo = (path: string) => act(() => {
      window.history.pushState({}, '', path)
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    goTo('/app/ask')
    await screen.findByText('Ask page')
    goTo('/app/documents')
    await screen.findByText('Documents page')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Warranties' })).not.toBeInTheDocument())
  })

  it('shows no wordmark on a phone, where the navigation bar carries the title instead', async () => {
    mediaAt(390)
    renderShell()
    await screen.findByText('Documents page')
    expect(screen.queryByRole('button', { name: 'DocVault' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Search commands' }).closest('header')).toHaveClass('phone-navbar')
  })

  it('gives a document a back button to Documents on a phone', async () => {
    mediaAt(390)
    const user = userEvent.setup()
    renderShell('/app/documents/d1')
    await screen.findByText('Document page')
    await user.click(screen.getByRole('button', { name: 'Back to Documents' }))
    expect(await screen.findByText('Documents page')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Back to Documents' })).toBeNull()
  })

  it('gives a document opened from the Overview a back button to Overview while keeping Documents selected (S4)', async () => {
    mediaAt(390)
    const user = userEvent.setup()
    localStorage.setItem('token', token)
    localStorage.setItem('docvault-onboarding-done', '1')
    window.history.pushState({ usr: { from: 'overview' } }, '', '/app/documents/d1')
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <App />
      </QueryClientProvider>,
    )
    await screen.findByText('Document page')
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(within(nav).getByRole('button', { name: 'Documents' })).toHaveAttribute('aria-current', 'page')
    expect(within(nav).getByRole('button', { name: 'Overview' })).not.toHaveAttribute('aria-current')
    await user.click(screen.getByRole('button', { name: 'Back to Overview' }))
    expect(await screen.findByText('Overview page')).toBeVisible()
    expect(window.location.pathname).toBe('/app')
  })

  it('gives Warranties, Search, Recent chats and Profile a back button on a phone, and none on desktop (plan PR 7, Task 5)', async () => {
    for (const [path, page, title] of [['/app/warranties', 'Warranties page', 'Warranties'], ['/app/search', 'Search page', 'Search'], ['/app/chats', 'Chats page', 'Recent chats'], ['/app/profile', 'Profile page', 'Profile']]) {
      mediaAt(390)
      renderShell(path)
      await screen.findByText(page)
      expect(screen.getByRole('button', { name: 'Back' }).closest('header')).toHaveClass('phone-navbar')
      expect(document.querySelector('.phone-navbar-title')).toHaveTextContent(title)
      cleanup()
      mediaAt(1366)
      renderShell(path)
      await screen.findByText(page)
      expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
      cleanup()
    }
  })

  it("goes back in the app's history from those screens, or to the Overview when opened directly, and to DocBot from Recent chats", async () => {
    mediaAt(390)
    const user = userEvent.setup()
    renderShell('/app/warranties')
    await screen.findByText('Warranties page')
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByText('Overview page')).toBeVisible()
    cleanup()
    renderShell('/app/chats')
    await screen.findByText('Chats page')
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByText('Ask page')).toBeVisible()
    expect(window.location.pathname).toBe('/app/ask')
  })

  it('closes when you tap the dim behind the sheet', async () => {
    mediaAt(390)
    const user = userEvent.setup()
    renderShell()
    await screen.findByText('Documents page')
    await user.click(await screen.findByRole('button', { name: /Account/ }))
    expect(screen.getByRole('button', { name: 'Warranties' })).toBeVisible()
    await user.click(document.querySelector('.phone-sheet-dim')!)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Warranties' })).not.toBeInTheDocument())
  })

  it('does not remount the navigation when moving between sections', async () => {
    const user = userEvent.setup()
    renderShell('/app/documents')
    await screen.findByText('Documents page')
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    await user.click(within(nav).getByRole('button', { name: /^DocBot, / }))
    await screen.findByText('Ask page')
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBe(nav)
  })
})

describe('the desktop design on phones (plan PR 7, Revision 2)', () => {
  it("keeps the app's own surface and font: no iOS class, the shell on bg-background", async () => {
    mediaAt(390)
    const { container } = renderShell('/app/documents')
    await screen.findByText('Documents page')
    const shell = container.querySelector('.phone') as HTMLElement
    expect(shell).toHaveClass('bg-background')
    expect(container.querySelector('.ios')).toBeNull()
    expect(shell.getAttribute('style')).toBeNull()
  })

  it("carries DocBot's header in the phone top bar: name, light and status, the page's slot, the bell and account, and no search (Revision 3)", async () => {
    mediaAt(390)
    renderShell('/app/ask')
    await screen.findByText('Ask page')
    const bar = document.querySelector('header.phone-navbar') as HTMLElement
    expect(within(bar).getByText('DocBot')).toBeInTheDocument()
    expect(await within(bar).findByText('All caught up')).toHaveClass('truncate')
    expect(bar.querySelector('[data-part="led-tick"]')).toBeInTheDocument()
    expect(bar.querySelector('#phone-bar-slot')).toBeInTheDocument()
    expect(within(bar).queryByRole('button', { name: 'Search commands' })).toBeNull()
    expect(within(bar).getByRole('button', { name: /^Notifications/ })).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: /^Account/ })).toBeInTheDocument()
  })

  it("shows Working and the processing light in DocBot's phone bar while DocBot writes", async () => {
    mediaAt(390)
    renderShell('/app/ask')
    await screen.findByText('Ask page')
    const bar = document.querySelector('header.phone-navbar') as HTMLElement
    await within(bar).findByText('All caught up')
    act(() => setDocBotWorking(true))
    expect(within(bar).getByText('Working')).toBeInTheDocument()
    // The current light is the top layer; the old colour may sit underneath while it fades in.
    expect(bar.querySelector('.phone-navbar-title svg g circle')).toHaveAttribute('fill', 'var(--vault-led-blue)')
    act(() => setDocBotWorking(false))
    expect(within(bar).getByText('All caught up')).toBeInTheDocument()
  })

  it('shows Overview in the phone top bar on /app with Search, bell and account, and no DocBot LED', async () => {
    mediaAt(390)
    renderShell('/app')
    await screen.findByText('Overview page')
    const bar = document.querySelector('header.phone-navbar') as HTMLElement
    expect(bar.querySelector('.phone-navbar-title')).toHaveTextContent('Overview')
    expect(bar.querySelector('[data-part="led-tick"]')).toBeNull()
    expect(within(bar).getByRole('button', { name: 'Search commands' })).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: /^Notifications/ })).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: /^Account/ })).toBeInTheDocument()
  })

  it('keeps search in the top bar on every other screen', async () => {
    mediaAt(390)
    renderShell('/app/documents')
    await screen.findByText('Documents page')
    expect(within(document.querySelector('header.phone-navbar') as HTMLElement).getByRole('button', { name: 'Search commands' })).toBeInTheDocument()
  })

  it("titles the top bar with the page's name", async () => {
    mediaAt(390)
    renderShell('/app/upload')
    await screen.findByText('Upload page')
    expect(document.querySelector('header.phone-navbar .phone-navbar-title')).toHaveTextContent('Upload')
  })
})

describe('the phone account sheet (plan PR 7, Task 3)', () => {
  it('opens as a sheet labelled Account with the name, email and grouped rows', async () => {
    mediaAt(390)
    const user = userEvent.setup()
    renderShell()
    await screen.findByText('Documents page')
    await user.click(await screen.findByRole('button', { name: /Account/ }))
    const sheet = screen.getByRole('dialog', { name: 'Account' })
    expect(within(sheet).getByText('Test')).toBeVisible()
    expect(within(sheet).getByText('test@example.com')).toBeVisible()
    const sections = sheet.querySelectorAll('section')
    expect([...sections].map(section => within(section as HTMLElement).getAllByRole('button').map(b => b.textContent))).toEqual([
      ['Profile', 'Search', 'Warranties'], ['Settings', 'ThemeDark'], ['Log out'],
    ])
    expect(within(sheet).getByRole('button', { name: 'Log out' })).toHaveClass('text-destructive')
    // The Theme row says what the theme is now.
    expect(within(sheet).getByRole('button', { name: /^Theme/ })).toHaveTextContent('Dark')
  })

  it('logs out from the sheet', async () => {
    mediaAt(390)
    const user = userEvent.setup()
    renderShell()
    await screen.findByText('Documents page')
    await user.click(await screen.findByRole('button', { name: /Account/ }))
    await user.click(within(screen.getByRole('dialog', { name: 'Account' })).getByRole('button', { name: 'Log out' }))
    await waitFor(() => expect(localStorage.getItem('token')).toBeNull())
    await waitFor(() => expect(window.location.pathname).not.toMatch(/^\/app/))
  })

  it('keeps the pop-over menu on desktop', async () => {
    const user = userEvent.setup()
    renderShell()
    await screen.findByText('Documents page')
    await user.click(screen.getByRole('button', { name: /Account/ }))
    expect(screen.queryByRole('dialog', { name: 'Account' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Log out' })).toBeVisible()
  })
})

describe('a rail without chats (plan 0R-4, R13)', () => {
  const chats = [{ id: 'c1', title: 'When is my bill due', is_pinned: false, created_at: '2026-11-11T10:00:00', updated_at: '2026-11-11T10:00:00' }] as Conversation[]

  it('shows no Recent chats and no conversation menus, even when conversations exist', async () => {
    vi.mocked(listConversations).mockResolvedValue(chats)
    renderShell()
    await screen.findByText('Documents page')
    expect(screen.queryByText('Recent chats')).not.toBeInTheDocument()
    expect(screen.queryByText('When is my bill due')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Conversation options/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Search chats' })).not.toBeInTheDocument()
  })

  it('keeps Search and Warranties in a plain group on the desktop rail', async () => {
    const { container } = renderShell()
    await screen.findByText('Documents page')
    expect(container.querySelector('aside details')).toBeNull()
    for (const name of ['Search', 'Warranties']) expect(screen.getByRole('button', { name })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Settings' })).not.toBeInTheDocument()
    expect(await screen.findByText('All caught up')).toBeVisible()
  })

  it('offers Search and Warranties, but not Search chats, from the phone account menu', async () => {
    mediaAt(390)
    const user = userEvent.setup()
    renderShell()
    await screen.findByText('Documents page')
    await user.click(await screen.findByRole('button', { name: /Account/ }))
    expect(screen.getByRole('button', { name: 'Search' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Warranties' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Settings' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Search chats' })).not.toBeInTheDocument()
  })
})
it('does not open every completed bill when visiting Profile', async () => {
  vi.mocked(getDocuments).mockResolvedValueOnce({documents:[{id:'bill',processing_status:'complete'} as Document],total:1})
  renderShell('/app/profile')
  await screen.findByText('Profile page')
  expect(getDocument).not.toHaveBeenCalled()
})

describe("DocBot's status in the nav (the 21 November live run)", () => {
  it('says one needs your yes for one unconfirmed bill and no proposals, never "All caught up"', async () => {
    vi.mocked(getOverview).mockResolvedValue(overviewFixture({
      attention: [attentionFixture('bill_unconfirmed', 'bill', 'October broadband bill', { amount_due: '45.00' })],
      counts: { total: 1 },
      statuses: {},
    }))
    renderShell('/app/documents')
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(await within(nav).findByRole('button', { name: 'DocBot, 1 needs your yes' })).toBeVisible()
    expect(within(nav).getByText('1 needs your yes')).toBeVisible()
    expect(screen.queryByText('All caught up')).not.toBeInTheDocument()
  })
})

