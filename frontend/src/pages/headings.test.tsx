// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ToastProvider } from '@/components/Toast'
import { AuthProvider } from '@/lib/auth'
import SearchPage from './Search'
import ProfilePage from './Profile'

vi.mock('@/lib/api', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    getProfile: vi.fn(async () => ({ id: 'u1', email: 'test@example.com', display_name: 'Test', created_at: '2026-11-01T10:00:00' })),
    searchDocuments: vi.fn(async () => ({ results: [] })),
    getDocuments: vi.fn(async () => ({ documents: [], total: 0 })),
    getCategories: vi.fn(async () => []),
  }
})

afterEach(cleanup)

function at(element: React.ReactNode) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ToastProvider><MemoryRouter>{element}</MemoryRouter></ToastProvider>
  </QueryClientProvider>)
}

// One visible title per phone screen (plan PR 7, Revision 3 and Task 5): the top bar shows it, the page keeps one h1.
describe('one h1 on the pushed screens', () => {
  it('Search keeps its visible heading on desktop as the h1, read out but not shown on a phone', async () => {
    at(<AuthProvider><SearchPage /></AuthProvider>)
    const heading = await screen.findByRole('heading', { level: 1, name: 'Search' })
    expect(heading).toHaveClass('max-lg:sr-only')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('Profile gains a heading for assistive technology only, so neither desktop nor phone shows a second title', async () => {
    at(<AuthProvider><ProfilePage /></AuthProvider>)
    const heading = await screen.findByRole('heading', { level: 1, name: 'Profile' })
    expect(heading).toHaveClass('sr-only')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })
})
