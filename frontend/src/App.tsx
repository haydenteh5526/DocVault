import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { useState, useEffect, Suspense, lazy } from 'react'
import { Search } from 'lucide-react'
import { AppNav } from './components/AppNav'
import { AuthProvider, useAuth } from './lib/auth'
import { ToastProvider } from './components/Toast'
import { CommandPalette } from './components/CommandPalette'
import { PageLoadBoundary } from './components/PageLoadBoundary'
import { SettingsOverlay } from './components/SettingsOverlay'
import { Skeleton } from './components/ui/skeleton'
import { useVaultEntrance } from './lib/vaultEntrance'
import { PHONE, useMediaQuery } from './lib/useMediaQuery'
import { ScreenHeightContext, useShortScreen } from './lib/shortScreen'
import './components/phone/phone.css'
// Route pages are code-split so the initial bundle (landing + auth) stays small;
// each page loads on demand behind the <Suspense> boundary below.
const Landing = lazy(() => import('./pages/Landing'))
const AuthPage = lazy(() => import('./pages/Auth'))
const OAuthCallback = lazy(() => import('./pages/OAuthCallback'))
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'))
const ResetPassword = lazy(() => import('./pages/ResetPassword'))
const VerifyEmail = lazy(() => import('./pages/VerifyEmail'))
const Overview = lazy(() => import('./pages/Overview'))
const Dashboard = lazy(() => import('./pages/Dashboard'))
const UploadPage = lazy(() => import('./pages/Upload'))
const SearchPage = lazy(() => import('./pages/Search'))
const SearchChats = lazy(() => import('./pages/SearchChats'))
const AskAI = lazy(() => import('./pages/AskAI'))
const DocumentDetail = lazy(() => import('./pages/DocumentDetail'))
const Warranties = lazy(() => import('./pages/Warranties'))
const Settings = lazy(() => import('./pages/Settings'))
const ProfilePage = lazy(() => import('./pages/Profile'))

/** Fallback shown while a lazily-loaded route chunk is being fetched: a page-shaped skeleton, no spinner (plan PR 7, Revision 2). */
function PageLoader() {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-6 sm:px-8 sm:py-9" role="status" aria-label="Loading">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-4 w-72 max-w-full" />
      <Skeleton className="h-24" />
      <Skeleton className="h-24" />
    </div>
  )
}

function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  )
}

/** Tells the theme that the page changed, so the dark class follows /app and nothing else (lib/theme.ts). */
function ThemeRouteSync() {
  const { pathname } = useLocation()
  useEffect(() => { window.dispatchEvent(new Event('route-change')) }, [pathname])
  return null
}

function AppRoutes() {
  const { isAuthenticated, sessionId } = useAuth()
  const { pathname } = useLocation()
  const publicAccount = pathname !== '/' && !pathname.startsWith('/app')

  return (
    <Suspense fallback={<PageLoader />}>
      {publicAccount && <a href="#public-content" className="skip-link">Skip to content</a>}
      <ThemeRouteSync />
      <div id={publicAccount ? 'public-content' : undefined} tabIndex={publicAccount ? -1 : undefined}>
      <PageLoadBoundary path={pathname} plain>
      <Routes>
        <Route path="/" element={isAuthenticated ? <Navigate to="/app" /> : <Landing />} />
        <Route path="/login" element={isAuthenticated ? <Navigate to="/app" /> : <AuthPage mode="login" />} />
        <Route path="/register" element={isAuthenticated ? <Navigate to="/app" /> : <AuthPage mode="register" />} />
        <Route path="/verify" element={<VerifyEmail />} />
        <Route path="/auth/callback" element={<OAuthCallback />} />
        <Route path="/forgot-password" element={isAuthenticated ? <Navigate to="/app" /> : <ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/app/*" element={isAuthenticated ? <AppShell key={sessionId} /> : <Navigate to="/login" />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
      </PageLoadBoundary>
      </div>
    </Suspense>
  )
}

function AppShell() {
  const { pathname } = useLocation()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const entrance = useVaultEntrance()
  const phone = useMediaQuery(PHONE)
  const measured = useShortScreen()
  const height = phone ? measured : 'tall'
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); setPaletteOpen(o => !o) }
      if (e.key === 'Escape') { setPaletteOpen(false); setSettingsOpen(false) }
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [])
  return (
    <ScreenHeightContext.Provider value={height}>
    <div className={`flex h-dvh min-w-0 flex-col bg-background lg:flex-row ${phone ? 'phone ' : ''}${height === 'tall' ? '' : height === 'short' ? 'short-screen ' : 'short-screen low-screen '}${entrance}`}>
      <a className="skip-link" href="#content">Skip to content</a>
      <AppNav openSettings={() => setSettingsOpen(true)} openSearch={() => setPaletteOpen(true)} />
      <main id="content" tabIndex={-1} className={'vault-room flex min-h-0 min-w-0 flex-1 flex-col' + (phone ? ' phone-main' : '')}>
        <div className="hidden h-14 shrink-0 items-center justify-end border-b px-8 lg:flex">
          <button className="flex items-center gap-2 rounded-md border border-input px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent" aria-label="Open command palette" onClick={() => setPaletteOpen(true)}><Search size={16}/>Find a page or document <kbd>Ctrl K</kbd></button>
        </div>
        <div className="min-h-0 flex-1 overflow-hidden">
          <PageLoadBoundary path={pathname}><Suspense fallback={<PageLoader />}>
            <Routes>
              <Route index element={<Overview />} />
              <Route path="documents" element={<Dashboard />} />
              <Route path="upload" element={<UploadPage />} />
              <Route path="documents/:id" element={<DocumentDetail />} />
              <Route path="warranties" element={<Warranties />} />
              <Route path="search" element={<SearchPage />} />
              <Route path="ask" element={<AskAI />} />
              <Route path="ask/:conversationId" element={<AskAI />} />
              <Route path="chats" element={<SearchChats />} />
              <Route path="profile" element={<ProfilePage />} />
              <Route path="settings" element={<Settings />} />
            </Routes>
          </Suspense></PageLoadBoundary>
        </div>
      </main>

      {/* Global overlays */}
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />

      {/* Settings: the centred dialog on desktop, a large sheet on a phone */}
      <SettingsOverlay open={settingsOpen} phone={phone} onClose={() => setSettingsOpen(false)} />
    </div>
    </ScreenHeightContext.Provider>
  )
}

export default App
