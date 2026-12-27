// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { getProfile, getDocuments, getCategories, updateProfile } from '@/lib/api'
import { ToastProvider } from '@/components/Toast'
import Profile from './Profile'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, getProfile: vi.fn(), getDocuments: vi.fn(), getCategories: vi.fn(), updateProfile: vi.fn() }
})

vi.mock('@/lib/auth', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useAuth: () => ({ accountId: 'a1' }),
}))

const signInAs = (account: string) => localStorage.setItem('token', `h.${btoa(JSON.stringify({ sub: account }))}.s`)
beforeEach(() => signInAs('a1'))
afterEach(() => { cleanup(); vi.clearAllMocks() })

function renderProfile() {
  const client = new QueryClient()
  render(<QueryClientProvider client={client}><ToastProvider><MemoryRouter><Profile /></MemoryRouter></ToastProvider></QueryClientProvider>)
  return client
}

describe('Profile on a phone (PR 7b design review round 2)', () => {
  it('shapes the loading card like the loaded one: a round avatar that never shrinks, stacked above the name below 640 px', () => {
    vi.mocked(getProfile).mockImplementation(() => new Promise(() => {}))
    vi.mocked(getDocuments).mockImplementation(() => new Promise(() => {}))
    vi.mocked(getCategories).mockImplementation(() => new Promise(() => {}))
    renderProfile()
    const avatar = document.querySelector('[role="status"] .skeleton.rounded-full')!
    expect(avatar).toHaveClass('size-20', 'shrink-0')
    expect(avatar.parentElement).toHaveClass('max-sm:flex-col', 'max-sm:items-start', 'max-sm:gap-4', 'max-sm:p-5')
  })

  it('puts Account Settings under its text below 640 px, at its normal padding', async () => {
    vi.mocked(getProfile).mockResolvedValue({ email: 'owner@example.com', display_name: 'Owner', created_at: '2026-01-01T00:00:00' } as never)
    vi.mocked(getDocuments).mockResolvedValue({ documents: [] } as never)
    vi.mocked(getCategories).mockResolvedValue([] as never)
    renderProfile()
    const button = await screen.findByRole('button', { name: 'Account Settings' })
    expect(button.parentElement).toHaveClass('max-sm:flex-col', 'max-sm:items-start', 'gap-3')
    expect(button).not.toHaveClass('w-full')
  })
})

describe('Profile loading is the loaded page\'s shape (PR 7b design review round 3)', () => {
  it('shows three bars in the card, three stat cards and the action card while loading', () => {
    vi.mocked(getProfile).mockImplementation(() => new Promise(() => {}))
    vi.mocked(getDocuments).mockImplementation(() => new Promise(() => {}))
    vi.mocked(getCategories).mockImplementation(() => new Promise(() => {}))
    renderProfile()
    const status = document.querySelector('[role="status"]')!
    expect(status.querySelectorAll('[data-skeleton="name"] > .skeleton')).toHaveLength(3)
    expect(status.querySelectorAll('[data-skeleton="stat"]')).toHaveLength(3)
    expect(status.querySelector('[data-skeleton="action"]')).not.toBeNull()
  })
})

describe('Profile name edit (PR 7b design review round 4)', () => {
  it('keeps the field to the height of the name it replaces, so the card does not grow', async () => {
    vi.mocked(getProfile).mockResolvedValue({ email: 'owner@example.com', display_name: 'Owner', created_at: '2026-01-01T00:00:00' } as never)
    vi.mocked(getDocuments).mockResolvedValue({ documents: [] } as never)
    vi.mocked(getCategories).mockResolvedValue([] as never)
    renderProfile()
    ;(await screen.findByRole('heading', { name: 'Owner' })).click()
    expect(await screen.findByPlaceholderText('Your name')).toHaveClass('h-7', 'py-0')
  })
})

describe('Profile name save', () => {
  const owner = { email: 'owner@example.com', display_name: 'Owner', created_at: '2026-01-01T00:00:00', two_factor_enabled: false }

  async function edit(value: string) {
    vi.mocked(getProfile).mockResolvedValue(owner)
    vi.mocked(getDocuments).mockResolvedValue({ documents: [] } as never)
    vi.mocked(getCategories).mockResolvedValue([] as never)
    const client = renderProfile()
    await userEvent.click(await screen.findByRole('heading', { name: 'Owner' }))
    const field = screen.getByPlaceholderText('Your name')
    await userEvent.clear(field)
    await userEvent.type(field, value)
    return { client, field }
  }

  it('limits the name, keeps it after a failed save, and updates the shared profile once saved', async () => {
    const { client, field } = await edit('N'.repeat(101))
    expect(field).toHaveValue('N'.repeat(100))
    let refuse!: () => void
    vi.mocked(updateProfile).mockReturnValueOnce(new Promise((_, reject) => { refuse = () => reject(new Error('private')) }))
    const save = screen.getByRole('button', { name: 'Save' })
    await userEvent.click(save)
    expect(updateProfile).toHaveBeenCalledOnce()
    expect(save).toBeDisabled()
    refuse()
    expect(await screen.findByText('Could not save your name. Try again.')).toHaveAttribute('role', 'alert')
    expect(field).toHaveValue('N'.repeat(100))
    expect(save).toBeEnabled()

    await userEvent.clear(field)
    await userEvent.type(field, 'Robin')
    vi.mocked(updateProfile).mockResolvedValueOnce({ email: owner.email, display_name: 'Robin' })
    await userEvent.click(save)
    expect(await screen.findByRole('heading', { name: 'Robin' })).toBeVisible()
    expect(client.getQueryData(['profile'])).toMatchObject({ display_name: 'Robin' })
  })

  it('saves once when the owner leaves the field, and not at all on Escape', async () => {
    const { field } = await edit('Robin')
    await userEvent.type(field, '{Escape}')
    expect(screen.getByRole('heading', { name: 'Owner' })).toBeVisible()
    expect(updateProfile).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('heading', { name: 'Owner' }))
    vi.mocked(updateProfile).mockResolvedValueOnce({ email: owner.email, display_name: 'Owner Jr' })
    await userEvent.type(screen.getByPlaceholderText('Your name'), ' Jr')
    await userEvent.click(document.body)
    expect(await screen.findByRole('heading', { name: 'Owner Jr' })).toBeVisible()
    expect(updateProfile).toHaveBeenCalledOnce()
  })

  it('leaves the new account alone when another tab switches account during a save', async () => {
    const { client, field } = await edit('Robin')
    let finish!: () => void
    vi.mocked(updateProfile).mockReturnValueOnce(new Promise(resolve => { finish = () => resolve({ email: owner.email, display_name: 'Robin' }) }))
    await userEvent.type(field, '{Enter}')
    signInAs('a2')
    const other = { ...owner, email: 'other@example.com', display_name: 'Other' }
    client.setQueryData(['profile'], other)
    finish()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(client.getQueryData(['profile'])).toEqual(other)
    expect(client.getQueryState(['profile'])?.isInvalidated).toBe(false)
    expect(screen.queryByText('Profile updated')).toBeNull()
  })

  it('stops if the switch lands while the old reads are being cancelled', async () => {
    const { client, field } = await edit('Robin')
    vi.mocked(updateProfile).mockResolvedValueOnce({ email: owner.email, display_name: 'Robin' })
    vi.spyOn(client, 'cancelQueries').mockImplementationOnce(async () => { signInAs('a2') })
    await userEvent.type(field, '{Enter}')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(client.getQueryData(['profile'])).toMatchObject({ display_name: 'Owner' })
    expect(client.getQueryState(['profile'])?.isInvalidated).toBe(false)
    expect(screen.queryByText('Profile updated')).toBeNull()
  })
})
