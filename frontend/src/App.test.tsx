// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { overviewFixture } from '@/lib/overviewFixture'
import { DESKTOP } from '@/lib/useMediaQuery'
import { ErrorBoundary } from './components/ErrorBoundary'
import App from './App'

// What the page a test opens throws, as React does when its file cannot be fetched.
const broken = vi.hoisted(() => ({ error: null as Error | null }))
const NOT_FETCHED = 'Failed to fetch dynamically imported module: http://localhost/src/pages/Warranties.tsx'
const page = (name: string) => () => { if (broken.error) throw broken.error; return <p>{name}</p> }
vi.mock('./pages/Warranties', () => ({ default: page('Warranties page') }))
vi.mock('./pages/ForgotPassword', () => ({ default: page('Forgot page') }))
vi.mock('./pages/Settings', () => ({ default: page('Settings page') }))
vi.mock('./pages/Upload', () => ({ default: () => <p>Upload page</p> }))
vi.mock('@/lib/api', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/api')>(),
  getOverview: vi.fn(async () => overviewFixture()), getHousemates: vi.fn(async () => []),
  getProfile: vi.fn(async () => ({ email: 'a@example.com', display_name: null })),
}))

beforeEach(() => {
  broken.error = new TypeError(NOT_FETCHED)
  window.matchMedia = vi.fn((query: string) => ({
    matches: query === DESKTOP, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); window.history.replaceState({}, '', '/') })

const open = (path: string, signedIn = true) => {
  if (signedIn) localStorage.setItem('token', 'h.' + btoa(JSON.stringify({ sub: 'owner-a', exp: 4102444800 })) + '.s')
  window.history.replaceState({}, '', path)
  render(<ErrorBoundary><QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><App /></QueryClientProvider></ErrorBoundary>)
}
const message = () => screen.findByRole('heading', { name: "This page didn't load" })

it('says so in the page area only, and opening another page clears it', async () => {
  open('/app/warranties')
  const heading = await message()
  expect(screen.getByRole('main')).toContainElement(heading)
  expect(screen.getByRole('main')).toHaveTextContent('Check your connection, then try again.')
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  expect(screen.getAllByRole('navigation').length).toBeGreaterThan(0)
  act(() => { window.history.pushState({}, '', '/app/upload'); window.dispatchEvent(new PopStateEvent('popstate')) })
  expect(await screen.findByText('Upload page')).toBeInTheDocument()
  expect(screen.queryByText("This page didn't load")).toBeNull()
})

it('shows the same message on a plain page when a public page fails', async () => {
  open('/forgot-password', false)
  const heading = await message()
  expect(screen.getByRole('main')).toContainElement(heading)
  expect(screen.queryByRole('navigation')).toBeNull()
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
})

it('keeps the page underneath when Settings fails to load in its own window', async () => {
  open('/app/upload')
  await screen.findByText('Upload page')
  await userEvent.click(screen.getByRole('button', { name: /^Account/ }))
  await userEvent.click(screen.getByRole('button', { name: 'Settings' }))
  expect(screen.getByRole('dialog', { name: 'Settings' })).toContainElement(await message())
  expect(screen.getByText('Upload page')).toBeInTheDocument()
})

it.each([
  'error loading dynamically imported module: http://localhost/a.js',
  'Importing a module script failed.',
  'Unable to preload CSS for /assets/landing.css',
])('knows how other browsers and the build say it: %s', async text => {
  broken.error = new Error(text)
  open('/app/warranties')
  expect(await message()).toBeInTheDocument()
})

it.each(['/app/warranties', '/forgot-password'])('sends any other error to the existing screen (%s)', async path => {
  broken.error = new Error('boom')
  open(path, path.startsWith('/app'))
  expect(await screen.findByText('Something went wrong')).toBeInTheDocument()
  expect(screen.queryByText("This page didn't load")).toBeNull()
})
