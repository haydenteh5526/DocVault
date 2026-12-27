// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { act, render, screen, cleanup, waitFor, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query'
import {
  ApiError,
  addHousemate,
  confirm2FA,
  deleteAccount,
  disable2FA,
  getHouseholdPreferences,
  getHousemates,
  getProfile,
  removeHousemate,
  saveHouseholdPreferences,
  setup2FA,
  updateProfile,
  type HouseholdPreferences,
  type Housemate,
  exportDocuments,
} from '@/lib/api'
import { endSession } from '@/lib/session'
import { ToastProvider } from '@/components/Toast'
import Settings from './Settings'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    setup2FA: vi.fn(),
    exportDocuments: vi.fn(),
    confirm2FA: vi.fn(),
    disable2FA: vi.fn(),
    deleteAccount: vi.fn(),
    updateProfile: vi.fn(),
    getProfile: vi.fn(),
    getHouseholdPreferences: vi.fn(),
    saveHouseholdPreferences: vi.fn(),
    getHousemates: vi.fn(),
    addHousemate: vi.fn(),
    removeHousemate: vi.fn(),
  }
})

const logout = vi.fn()
vi.mock('@/lib/auth', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useAuth: () => ({ logout, accountId: 'a1' }),
}))

const signInAs = (account: string) => localStorage.setItem('token', `h.${btoa(JSON.stringify({ sub: account }))}.s`)
beforeEach(() => signInAs('a1'))

const owner = { email: 'owner@example.com', display_name: 'Owner', created_at: '2026-01-01', two_factor_enabled: false }

function renderAccount() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>
        <MemoryRouter>
          <Settings initialTab="account" />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
}

async function startSetup() {
  await userEvent.click(await screen.findByRole('button', { name: /enable 2fa/i }))
  return screen.findByLabelText('Code from your authenticator app')
}

describe('two-factor setup', () => {
  beforeEach(() => {
    vi.mocked(getProfile).mockResolvedValue(owner)
    vi.mocked(setup2FA).mockResolvedValue({ secret: 'ABCDEF', qr_code: 'data:image/png;base64,AAAA', uri: 'otpauth://x' })
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('does not report 2FA as enabled until a code is confirmed', async () => {
    renderAccount()
    await startSetup()

    expect(screen.queryByText('2FA is enabled')).not.toBeInTheDocument()
    expect(screen.getByText('ABCDEF')).toBeInTheDocument()
    expect(confirm2FA).not.toHaveBeenCalled()
  })

  it('reads the confirmed state on each mount and keeps it on after a refused disable', async () => {
    const first = renderAccount()
    expect(await screen.findByText('Enable 2FA')).toBeVisible()
    first.unmount()
    const enabled = { ...owner, two_factor_enabled: true }
    vi.mocked(getProfile).mockResolvedValue(enabled)
    vi.mocked(disable2FA).mockRejectedValueOnce(new Error('private'))
    renderAccount()
    expect(screen.queryByRole('button', { name: /enable|disable/i })).toBeNull()
    await userEvent.click(await screen.findByText('Disable 2FA'))
    expect(await screen.findByText('Could not turn off two-factor sign-in. Try again.')).toHaveAttribute('role', 'alert')
    expect(screen.getByText('2FA is enabled')).toBeVisible()
    await userEvent.click(screen.getByText('Disable 2FA'))
    expect(await screen.findByText('Enable 2FA')).toBeVisible()
  })

  it('offers a retry instead of guessing the state, and handles a failed setup', async () => {
    vi.mocked(getProfile).mockRejectedValueOnce(new Error('private'))
    vi.mocked(setup2FA).mockRejectedValueOnce(new Error('private'))
    renderAccount()
    expect(await screen.findByText('Could not check two-factor sign-in.')).toBeVisible()
    expect(screen.queryByRole('button', { name: /enable|disable/i })).toBeNull()
    await userEvent.click(screen.getByText('Try again'))
    await userEvent.click(await screen.findByText('Enable 2FA'))
    expect(await screen.findByText('Could not turn on two-factor sign-in. Try again.')).toHaveAttribute('role', 'alert')
    expect(screen.getByText('Enable 2FA')).toBeEnabled()
  })

  it('keeps an open setup in place while the profile is read again', async () => {
    renderAccount()
    const input = await startSetup()
    await userEvent.type(input, '123')
    let answer!: () => void
    vi.mocked(getProfile).mockReturnValueOnce(new Promise((_, reject) => { answer = () => reject(new Error('offline')) }))
    onlineManager.setOnline(false)
    onlineManager.setOnline(true)
    await waitFor(() => expect(getProfile).toHaveBeenCalledTimes(2))
    expect(screen.getByLabelText('Code from your authenticator app')).toBe(input)
    answer()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(screen.getByLabelText('Code from your authenticator app')).toBe(input)
    expect(input).toHaveValue('123')
  })

  it('shows the reason the server gives when setup has to be started again', async () => {
    vi.mocked(confirm2FA).mockRejectedValue(new Error('Start two-factor setup first.'))
    renderAccount()
    await userEvent.type(await startSetup(), '123456')
    await userEvent.click(screen.getByRole('button', { name: 'Turn on 2FA' }))
    expect(await screen.findByText('Start two-factor setup first.')).toHaveAttribute('role', 'alert')
  })

  it('puts Cancel where Delete account was, and ignores the rest of a double click', async () => {
    renderAccount()
    await userEvent.click(screen.getByText('Delete account'))
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    const confirm = screen.getByRole('button', { name: 'Yes, delete everything' })
    expect(cancel.compareDocumentPosition(confirm)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    // It holds the old button's label unseen, so it is as wide at any font size and the red button cannot sit there.
    const space = within(cancel).getByText('Delete account')
    expect(space).toHaveClass('invisible')
    expect(space).toHaveAttribute('aria-hidden', 'true')
    fireEvent.click(cancel, { detail: 2 })
    fireEvent.click(confirm, { detail: 2 })
    expect(confirm).toBeInTheDocument()
    expect(deleteAccount).not.toHaveBeenCalled()
    fireEvent.click(cancel, { detail: 1 })
    expect(screen.getByText('Delete account')).toBeVisible()
  })

  it('shows only the latest error of a two-factor change and a deletion', async () => {
    vi.mocked(getProfile).mockResolvedValue({ ...owner, two_factor_enabled: true })
    vi.mocked(disable2FA).mockRejectedValueOnce(new Error('private')).mockRejectedValueOnce(new Error('private'))
    vi.mocked(deleteAccount).mockRejectedValueOnce(new Error('private'))
    renderAccount()
    await userEvent.click(await screen.findByText('Disable 2FA'))
    await screen.findByText(/Could not turn off/)
    await userEvent.click(screen.getByText('Delete account'))
    await userEvent.click(screen.getByText('Yes, delete everything'))
    await screen.findByText(/Could not delete your account/)
    expect(screen.queryByText(/Could not turn off/)).toBeNull()
    await userEvent.click(screen.getByText('Disable 2FA'))
    await screen.findByText(/Could not turn off/)
    expect(screen.queryByText(/Could not delete your account/)).toBeNull()
  })

  it('blocks repeat deletion and only logs out after success', async () => {
    let refuse!: () => void
    vi.mocked(deleteAccount).mockReturnValueOnce(new Promise((_, reject) => { refuse = () => reject(new Error('private')) }))
    renderAccount()
    await userEvent.click(screen.getByText('Delete account'))
    const confirm = screen.getByText('Yes, delete everything')
    await userEvent.click(confirm)
    expect(confirm).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    refuse()
    expect(await screen.findByText('Could not delete your account. Some files may already be gone. Try again.')).toHaveAttribute('role', 'alert')
    expect(logout).not.toHaveBeenCalled()
    // A later, separate click. userEvent would count it as the second half of a double click.
    fireEvent.click(confirm, { detail: 1 })
    await waitFor(() => expect(logout).toHaveBeenCalled())
    expect(logout).toHaveBeenCalledOnce()
  })

  describe('when another tab switches account while a request runs', () => {
    function pending<T>() {
      let finish!: (value: T) => void
      let fail!: () => void
      const promise = new Promise<T>((resolve, reject) => { finish = resolve; fail = () => reject(new Error('private')) })
      return { promise, finish, fail }
    }
    const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })

    it('a finished deletion does not sign the new account out', async () => {
      const request = pending<void>()
      vi.mocked(deleteAccount).mockReturnValueOnce(request.promise)
      renderAccount()
      await userEvent.click(screen.getByText('Delete account'))
      await userEvent.click(screen.getByText('Yes, delete everything'))
      signInAs('a2')
      request.finish()
      await settle()
      expect(logout).not.toHaveBeenCalled()
    })

    it.each(['finish', 'fail'] as const)('a two-factor change says nothing (%s)', async outcome => {
      vi.mocked(getProfile).mockResolvedValue({ ...owner, two_factor_enabled: true })
      const request = pending<void>()
      vi.mocked(disable2FA).mockReturnValueOnce(request.promise)
      renderAccount()
      await userEvent.click(await screen.findByText('Disable 2FA'))
      signInAs('a2')
      if (outcome === 'finish') request.finish()
      else request.fail()
      await settle()
      expect(screen.queryByText('2FA disabled')).toBeNull()
      expect(screen.queryByText(/Could not turn off/)).toBeNull()
      expect(screen.getByText('2FA is enabled')).toBeVisible()
    })

    it('a setup that finishes does not show the old account\'s key', async () => {
      const request = pending<Awaited<ReturnType<typeof setup2FA>>>()
      vi.mocked(setup2FA).mockReturnValueOnce(request.promise)
      renderAccount()
      await userEvent.click(await screen.findByText('Enable 2FA'))
      signInAs('a2')
      request.finish({ secret: 'ABCDEF', qr_code: 'data:image/png;base64,AAAA', uri: 'otpauth://x' })
      await settle()
      expect(screen.queryByText('ABCDEF')).toBeNull()
    })

    it('a confirmed code says nothing', async () => {
      const request = pending<void>()
      vi.mocked(confirm2FA).mockReturnValueOnce(request.promise)
      renderAccount()
      await userEvent.type(await startSetup(), '123456')
      await userEvent.click(screen.getByRole('button', { name: 'Turn on 2FA' }))
      signInAs('a2')
      request.finish()
      await settle()
      expect(screen.queryByText('Two-factor sign-in is on.')).toBeNull()
    })
  })

  it('keeps Turn on 2FA disabled until six digits are entered', async () => {
    renderAccount()
    const input = await startSetup()
    const button = screen.getByRole('button', { name: 'Turn on 2FA' })

    expect(button).toBeDisabled()
    await userEvent.type(input, '12345')
    expect(button).toBeDisabled()
    await userEvent.type(input, '6')
    expect(button).toBeEnabled()
    expect(input).toHaveAttribute('inputmode', 'numeric')
  })

  it('shows the message from the API when the code is wrong', async () => {
    vi.mocked(confirm2FA).mockRejectedValue(new Error("That code didn't match. Check the time on your phone and try again."))
    renderAccount()
    const input = await startSetup()
    await userEvent.type(input, '000000')
    await userEvent.click(screen.getByRole('button', { name: 'Turn on 2FA' }))

    expect(await screen.findByText("That code didn't match. Check the time on your phone and try again.")).toBeInTheDocument()
    expect(screen.queryByText('2FA is enabled')).not.toBeInTheDocument()
  })

  it('reports 2FA as enabled after a correct code', async () => {
    vi.mocked(confirm2FA).mockResolvedValue(undefined)
    renderAccount()
    const input = await startSetup()
    await userEvent.type(input, '123456')
    await userEvent.click(screen.getByRole('button', { name: 'Turn on 2FA' }))

    await waitFor(() => expect(screen.getByText('2FA is enabled')).toBeInTheDocument())
    expect(confirm2FA).toHaveBeenCalledWith('123456')
    expect(screen.getByRole('button', { name: /disable 2fa/i })).toBeInTheDocument()
  })
})

const defaults: HouseholdPreferences = {
  reminder_days_before_due: 3,
  default_split_rule: 'equal',
  routines_enabled: true,
  saved: false,
}
const aoife: Housemate = { id: 'h1', label: 'Aoife', position: 1, created_at: '2026-11-12T10:00:00' }
const ben: Housemate = { id: 'h2', label: 'Ben', position: 2, created_at: '2026-11-12T10:00:00' }

function renderHousehold() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const invalidate = vi.spyOn(client, 'invalidateQueries')
  render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <MemoryRouter>
          <Settings initialTab="household" />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  )
  return { client, invalidate }
}

const days = () => screen.findByRole('spinbutton', { name: 'Remind me before a bill is due' })

describe('household settings', () => {
  beforeEach(() => {
    vi.mocked(getHouseholdPreferences).mockResolvedValue(defaults)
    vi.mocked(getHousemates).mockResolvedValue([aoife])
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('shows the defaults and the housemates before anything is saved', async () => {
    renderHousehold()

    expect(await screen.findByRole('heading', { level: 2, name: 'Household' })).toBeInTheDocument()
    expect(await days()).toHaveValue(3)
    expect(screen.getByRole('radio', { name: 'Equally' })).toBeChecked()
    expect(screen.getByRole('radio', { name: 'By days at home' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Let DocBot check my bills each morning' })).toBeChecked()
    expect(screen.getByText(
      'DocBot proposes a reminder for bills due in the next two weeks. Nothing is saved until you approve it.',
    )).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'People you live with' })).toBeInTheDocument()
    expect(await screen.findByText('Aoife')).toBeInTheDocument()
    expect(screen.queryByText('Saved.')).not.toBeInTheDocument()
  })

  it('shows what was saved', async () => {
    vi.mocked(getHouseholdPreferences).mockResolvedValue({
      reminder_days_before_due: 7, default_split_rule: 'days_home', routines_enabled: false, saved: true,
    })
    renderHousehold()

    expect(await days()).toHaveValue(7)
    expect(screen.getByRole('radio', { name: 'By days at home' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Let DocBot check my bills each morning' })).not.toBeChecked()
  })

  it('saves the chosen values, says so and refreshes the saved preferences', async () => {
    vi.mocked(saveHouseholdPreferences).mockResolvedValue({
      reminder_days_before_due: 5, default_split_rule: 'days_home', routines_enabled: false, saved: true,
    })
    const { invalidate } = renderHousehold()
    const input = await days()

    await userEvent.clear(input)
    await userEvent.type(input, '5')
    await userEvent.click(screen.getByRole('radio', { name: 'By days at home' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Let DocBot check my bills each morning' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(saveHouseholdPreferences).toHaveBeenCalledWith({
      reminder_days_before_due: 5, default_split_rule: 'days_home', routines_enabled: false,
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['household-preferences', 'a1'] })
  })

  it('shows the days message when the server refuses the number', async () => {
    vi.mocked(saveHouseholdPreferences).mockRejectedValue(new ApiError(422, 'Unprocessable'))
    renderHousehold()
    const input = await days()

    await userEvent.clear(input)
    await userEvent.type(input, '99')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Enter a number of days from 0 to 60.', { selector: '[role="alert"]' })).toBeVisible()
    expect(screen.queryByText('Saved.')).not.toBeInTheDocument()
  })

  it('does not send an empty or fractional number of days', async () => {
    renderHousehold()
    const input = await days()

    await userEvent.clear(input)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Enter a number of days from 0 to 60.', { selector: '[role="alert"]' })).toBeVisible()

    await userEvent.type(input, '2.5')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Enter a number of days from 0 to 60.', { selector: '[role="alert"]' })).toBeVisible()
    expect(saveHouseholdPreferences).not.toHaveBeenCalled()
  })

  it('says when saving failed for another reason', async () => {
    vi.mocked(saveHouseholdPreferences).mockRejectedValue(new ApiError(500, 'Server error'))
    renderHousehold()
    await days()

    await userEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Could not save. Try again.', { selector: '[role="alert"]' })).toBeVisible()
  })

  it('adds a housemate', async () => {
    vi.mocked(addHousemate).mockResolvedValue(ben)
    renderHousehold()
    await screen.findByText('Aoife')

    await userEvent.type(screen.getByLabelText('Add a housemate'), 'Ben')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))

    expect(addHousemate).toHaveBeenCalledWith('Ben')
    expect(await screen.findByText('Ben')).toBeInTheDocument()
  })

  it('gives the same messages as the bill split when a name cannot be added', async () => {
    vi.mocked(addHousemate).mockRejectedValue(new ApiError(409, 'duplicate', 'duplicate_label'))
    renderHousehold()
    await screen.findByText('Aoife')
    const field = screen.getByLabelText('Add a housemate')

    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByText('Enter a name.', { selector: '[role="alert"]' })).toBeVisible()

    await userEvent.type(field, 'Aoife')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(await screen.findByText('That name is already in your list.')).toBeInTheDocument()

    vi.mocked(addHousemate).mockRejectedValue(new ApiError(409, 'full', 'too_many_housemates'))
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(await screen.findByText('You can save up to 12 housemates.')).toBeInTheDocument()

    await userEvent.clear(field)
    await userEvent.type(field, 'x'.repeat(41))
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByText('Use 40 characters or fewer.', { selector: '[role="alert"]' })).toBeVisible()
  })

  it('removes a housemate', async () => {
    vi.mocked(getHousemates).mockResolvedValue([aoife, ben])
    vi.mocked(removeHousemate).mockResolvedValue(undefined)
    renderHousehold()
    await screen.findByText('Ben')

    await userEvent.click(screen.getByRole('button', { name: 'Remove Ben' }))

    expect(removeHousemate).toHaveBeenCalledWith('h2')
    await waitFor(() => expect(screen.queryByText('Ben')).not.toBeInTheDocument())
    expect(screen.getByText('Aoife')).toBeInTheDocument()
  })

  it('says when a housemate could not be removed', async () => {
    vi.mocked(removeHousemate).mockRejectedValue(new ApiError(500, 'Server error'))
    renderHousehold()
    await screen.findByText('Aoife')

    await userEvent.click(screen.getByRole('button', { name: 'Remove Aoife' }))

    expect(await screen.findByText('Could not remove that name. Try again.')).toBeInTheDocument()
    expect(screen.getByText('Aoife')).toBeInTheDocument()
  })

  it('says when the preferences could not be loaded', async () => {
    vi.mocked(getHouseholdPreferences).mockRejectedValue(new ApiError(500, 'Server error'))
    renderHousehold()

    expect(await screen.findByText('Could not load your household settings.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
  })
})

describe('Settings on a phone (plan PR 7, Revision 7)', () => {
  const media = window.matchMedia
  function width(phone: boolean) {
    window.matchMedia = vi.fn((query: string) => ({ matches: query.startsWith('not all and (min-width: 1024px)') ? phone : false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
  }
  beforeEach(() => {
    vi.mocked(getProfile).mockResolvedValue({ email: 'owner@example.com', display_name: 'Owner', created_at: '2026-01-01T00:00:00' } as never)
    vi.mocked(getHouseholdPreferences).mockResolvedValue({ reminder_days_before: 3, default_split_rule: 'equal', home_label: null } as never)
    vi.mocked(getHousemates).mockResolvedValue([])
  })
  afterEach(() => { cleanup(); vi.clearAllMocks(); window.matchMedia = media })

  function renderSettings() {
    return render(<QueryClientProvider client={new QueryClient()}><ToastProvider><MemoryRouter><Settings /></MemoryRouter></ToastProvider></QueryClientProvider>)
  }

  it('shows the three sections as a tab row over one column, and each tab shows its section', async () => {
    width(true)
    renderSettings()
    const tabs = within(screen.getByRole('tablist', { name: 'Settings sections' })).getAllByRole('tab')
    expect(tabs.map(t => t.textContent)).toEqual(['General', 'Household', 'Account'])
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    // The sheet shows its title, as Notifications does; the section heading stays for screen readers only (PR 7b design review round 2).
    expect(screen.getByText('Settings', { selector: 'p' })).toBeVisible()
    expect(screen.getByRole('heading', { name: 'General' })).toHaveClass('max-lg:sr-only')
    await userEvent.click(tabs[1])
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('heading', { name: 'Household' })).toBeInTheDocument()
    await userEvent.click(tabs[2])
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Account')
  })

  it('moves between tabs with the arrow keys, Home and End, with one tab in the Tab order', async () => {
    width(true)
    renderSettings()
    const tabs = within(screen.getByRole('tablist', { name: 'Settings sections' })).getAllByRole('tab')
    expect(tabs.map(t => t.tabIndex)).toEqual([0, -1, -1])
    // The selected tab stands out from the track by fill and edge, not by text colour alone (design review round 3).
    expect(tabs[0]).toHaveClass('bg-background', 'shadow-sm', 'ring-1', 'ring-border')
    expect(tabs[1]).not.toHaveClass('bg-background')
    tabs[0].focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(tabs[1]).toHaveFocus()
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true')
    expect(tabs.map(t => t.tabIndex)).toEqual([-1, 0, -1])
    await userEvent.keyboard('{End}')
    expect(tabs[2]).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    expect(tabs[0]).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(tabs[2]).toHaveFocus()
    await userEvent.keyboard('{Home}')
    expect(tabs[0]).toHaveFocus()
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
  })

  it('matches Save to the 44 px name field on phones', async () => {
    width(true)
    renderSettings()
    await userEvent.type(await screen.findByDisplayValue('Owner'), ' Jr')
    expect(screen.getByRole('button', { name: 'Save' })).toHaveClass('max-lg:h-11')
  })

  it('limits the name and lets the owner retry after a failed save', async () => {
    width(false)
    renderSettings()
    const field = await screen.findByDisplayValue('Owner')
    await userEvent.clear(field)
    await userEvent.type(field, 'N'.repeat(101))
    expect(field).toHaveValue('N'.repeat(100))
    vi.mocked(updateProfile).mockRejectedValueOnce(new Error('private'))
    await userEvent.click(screen.getByText('Save'))
    const failed = await screen.findByText('Could not save your name. Try again.')
    expect(failed).toHaveAttribute('role', 'alert')
    expect(failed).toHaveClass('lg:text-right')
    expect(screen.getByText('Save')).toBeEnabled()
  })

  it('keeps "days" beside its field, shows section lines in dark mode, and makes the delete confirm a filled button (design review round 4)', async () => {
    width(true)
    renderSettings()
    for (const hr of document.querySelectorAll('hr')) expect(hr).toHaveClass('dark:border-border')
    const tabs = within(screen.getByRole('tablist', { name: 'Settings sections' })).getAllByRole('tab')
    await userEvent.click(tabs[1])
    const field = await screen.findByRole('spinbutton', { name: 'Remind me before a bill is due' })
    expect(field.parentElement).toHaveClass('whitespace-nowrap')
    expect(field.parentElement).toHaveTextContent('days')
    await userEvent.click(tabs[2])
    await userEvent.click(await screen.findByRole('button', { name: /Delete account/ }))
    expect(screen.getByRole('button', { name: 'Yes, delete everything' })).toHaveClass('bg-destructive', 'text-white', 'dark:text-background')
  })

  it('keeps the desktop sidebar from 1024 px', () => {
    width(false)
    renderSettings()
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.getByText('Settings', { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Household' })).toBeInTheDocument()
  })
})

it.each(['finishes', 'fails'])('says nothing about an export that %s in the next session', async how => {
  window.matchMedia = vi.fn((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
  let finish!: () => void
  vi.mocked(exportDocuments).mockReturnValueOnce(new Promise((resolve, reject) => {
    finish = () => how === 'finishes' ? resolve() : reject(new Error('offline'))
  }))
  render(<QueryClientProvider client={new QueryClient()}><ToastProvider><MemoryRouter><Settings initialTab="general" /></MemoryRouter></ToastProvider></QueryClientProvider>)
  await userEvent.click(await screen.findByRole('button', { name: 'Export all documents as JSON' }))
  endSession()
  await act(async () => { finish() })
  expect(screen.queryAllByText(/^Export(ed your| failed)/)).toHaveLength(0)
  cleanup()
})
