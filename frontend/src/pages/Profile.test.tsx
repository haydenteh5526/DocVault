// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { getProfile, getDocuments, getCategories } from '@/lib/api'
import { ToastProvider } from '@/components/Toast'
import Profile from './Profile'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, getProfile: vi.fn(), getDocuments: vi.fn(), getCategories: vi.fn(), updateProfile: vi.fn() }
})

afterEach(() => { cleanup(); vi.clearAllMocks() })

function renderProfile() {
  return render(<ToastProvider><MemoryRouter><Profile /></MemoryRouter></ToastProvider>)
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
