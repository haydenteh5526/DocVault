import { useEffect, useRef, useState } from 'react'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { TabBar } from './phone/TabBar'
import { NavBar } from './phone/NavBar'
import { Sheet } from './phone/Sheet'
import { Row, Section } from './phone/GroupedList'
import { useDocBotWorking } from '@/lib/docbotWorking'
import { useTheme } from '@/lib/theme'
import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronsUpDown, FileSearch, FileText, House, LogOut, Search, Settings, ShieldCheck, SunMoon, Upload, UserRound } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useTransitionNavigate } from '@/lib/useTransitionNavigate'
import { getProfile } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { ASSISTANT_NAME, DOCBOT_PATH } from '@/lib/assistant'
import { useDocBotActivity } from '@/lib/useDocBotActivity'
import { markState } from '@/lib/attention'
import { DocBotMark } from './DocBotMark'
import { StatusLed } from './vault/StatusLed'
import './vault/vault.css'
import { Wordmark } from './Wordmark'
import { NotificationCenter } from './NotificationCenter'

export { DOCBOT_PATH }
export const primary = [
  { label: 'Overview', path: '/app', icon: House },
  { label: 'Documents', path: '/app/documents', icon: FileText },
  { label: 'Upload', path: '/app/upload', icon: Upload },
  { label: ASSISTANT_NAME, path: DOCBOT_PATH, icon: null },
]
const more = [
  { label: 'Search', path: '/app/search', icon: FileSearch },
  { label: 'Warranties', path: '/app/warranties', icon: ShieldCheck },
]
/** Pushed screens on a phone, with the parent the bar's back button returns to when there is no in-app history. */
function backFor(pathname: string, state?: unknown) {
  if (/^\/app\/documents\/[^/]+/.test(pathname)) {
    return (state as { from?: unknown } | null)?.from === 'overview'
      ? { label: 'Overview', parent: '/app' }
      : { label: 'Documents', parent: '/app/documents' }
  }
  if (/^\/app\/chats(\/|$)/.test(pathname)) return { parent: DOCBOT_PATH }
  // Reached from the account sheet, so they go back to wherever that was (plan PR 7, Task 5).
  if (/^\/app\/(warranties|search|profile)(\/|$)/.test(pathname)) return { parent: '/app' }
  return undefined
}
const titles: [RegExp, string][] = [
  [/^\/app\/?$/, 'Overview'],
  [/^\/app\/ask(\/|$)/, ASSISTANT_NAME],
  [/^\/app\/documents\/[^/]+/, 'Document'],
  [/^\/app\/documents\/?$/, 'Documents'],
  [/^\/app\/upload/, 'Upload'],
  [/^\/app\/warranties/, 'Warranties'],
  [/^\/app\/search/, 'Search'],
  [/^\/app\/chats/, 'Recent chats'],
  [/^\/app\/profile/, 'Profile'],
  [/^\/app\/settings/, 'Settings'],
]
/** The phone top bar's title for a page. */
function titleFor(pathname: string) {
  return titles.find(([pattern]) => pattern.test(pathname.toLowerCase()))?.[1] ?? 'DocVault'
}
const menuButton = 'block w-full px-3 py-2 text-left text-sm rounded-md hover:bg-accent'

export function AppNav({ openSettings, openSearch }: {openSettings: () => void; openSearch: () => void}) {
  const goTo = useTransitionNavigate()
  const navigate = useNavigate()
  const { pathname, state } = useLocation()
  const { logout } = useAuth()
  const profile = useQuery({queryKey:['profile'], queryFn: getProfile})
  // The same overview Documents and the bell read, so the three cannot disagree.
  const activity = useDocBotActivity()
  const working = useDocBotWorking()
  const { mode: themeMode } = useTheme()
  const desktop = useMediaQuery('(min-width: 1024px)')
  // The account menu belongs to the page it was opened on, so any change of page closes it.
  const [openFor, setOpenFor] = useState<string | null>(null)
  // A change of page closes the menu for good, so history returning to this page does not bring it back.
  if (openFor !== null && openFor !== pathname) setOpenFor(null)
  const open = openFor === pathname
  const setOpen = (value: boolean) => setOpenFor(value ? pathname : null)
  const accountRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // On a phone the menu is a sheet, which closes itself.
    if (!open || !desktop) return
    const closeOutside = (e: MouseEvent) => { if (!accountRef.current?.contains(e.target as Node)) setOpenFor(null) }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpenFor(null); accountRef.current?.querySelector('button')?.focus() } }
    document.addEventListener('click',closeOutside)
    document.addEventListener('keydown',escape)
    return () => {document.removeEventListener('click',closeOutside); document.removeEventListener('keydown',escape)}
  }, [open, desktop])
  const go = (path: string) => { setOpen(false); goTo(path) }
  const settings = () => {setOpen(false); openSettings()}
  // From the sheet, the new page replaces the sheet's history entry, so back returns to the page beneath it.
  const sheetGo = (path: string) => { navigate(path, { replace: true }); setOpen(false) }
  const logOut = (replace = false) => { logout(); setOpen(false); navigate('/', { replace }) }
  const accountName = profile.data?.display_name || 'Account'
  const account = <div ref={accountRef} className={desktop ? 'relative min-w-0 flex-1' : 'relative'}>
    <button className={desktop ? 'flex w-full items-center gap-2 rounded-md p-2 text-sm hover:bg-accent' : 'phone-icon-button press'} aria-label={['Account', accountName, profile.data?.email].filter(Boolean).join(' · ')} aria-expanded={open} onClick={() => setOpen(!open)}>
      {desktop ? <UserRound size={18}/> : <span className="phone-avatar"><UserRound size={18} aria-hidden/></span>}{desktop && <><span className="flex-1 truncate text-left">{accountName}</span><ChevronsUpDown size={14}/></>}
    </button>
    {open && desktop && <div className="absolute bottom-full left-0 z-50 mb-2 min-w-48 rounded-lg border bg-popover p-1 shadow-lg">
      <button className={menuButton} onClick={() => go('/app/profile')}>Profile</button>
      <button className={menuButton} onClick={settings}>Settings</button>
      <button className={menuButton} onClick={settings}>Theme</button>
      <button className={menuButton} onClick={() => logOut()}>Log out</button>
    </div>}
  </div>
  const navItems = (items: typeof primary) => items.map(({label, path, icon: Icon}) => {
    const current = isCurrent(path)
    const docBot = path === DOCBOT_PATH
    return <button key={path} aria-label={docBot ? `${ASSISTANT_NAME}, ${activity.status}` : label} aria-current={current ? 'page' : undefined} onClick={() => go(path)}
      className={'flex min-h-9 w-full items-center gap-3 rounded-md px-3 text-sm' + (current ? ' bg-accent font-semibold text-foreground' : ' text-muted-foreground hover:bg-accent hover:text-foreground')}>
      {docBot
        ? <DocBotMark size={22} state={markState(activity.led)}/>
        : Icon && <Icon size={18} strokeWidth={1.75}/>}
      {docBot ? <span className="text-left">{ASSISTANT_NAME}<small className="flex items-center gap-1.5 font-normal text-muted-foreground"><StatusLed state={activity.led}/>{activity.status}</small></span> : label}
    </button>
  })
  const isCurrent = (path: string) => path === '/app'
    ? pathname === '/app' || pathname === '/app/'
    : pathname === path || pathname.startsWith(path + '/')
  const docBotPage = isCurrent(DOCBOT_PATH)
  const brand = <button aria-label="DocVault" onClick={() => go('/app')}><Wordmark /></button>
  const bell = <NotificationCenter/>
  if (!desktop) return <>
    {/* DocBot's page has no header row on a phone: the bar carries its name, light and status, and the page puts its own buttons in the slot (Revision 3). */}
    <NavBar title={docBotPage ? <span className="inline-flex items-center gap-1.5">{ASSISTANT_NAME}<StatusLed state={working ? 'processing' : activity.led}/></span> : titleFor(pathname)} subtitle={docBotPage ? (working ? 'Working' : activity.status) : undefined} back={backFor(pathname, state)}>
      <div id="phone-bar-slot" className="contents"/>
      {!docBotPage && <button aria-label="Search commands" className="phone-icon-button press" onClick={openSearch}><Search size={20}/></button>}{bell}{account}
    </NavBar>
    <TabBar items={primary} isCurrent={isCurrent} go={go} activity={activity}/>
    <Sheet open={open} onClose={() => setOpen(false)} label="Account" detent="fit">
      <div className="mb-6 flex items-center gap-3 px-4">
        <span className="phone-avatar size-11 shrink-0"><UserRound size={22} aria-hidden/></span>
        <span className="min-w-0"><span className="block truncate font-semibold tracking-tight">{accountName}</span>{profile.data?.email && <span className="block truncate text-sm text-muted-foreground">{profile.data.email}</span>}</span>
      </div>
      <Section>
        <Row icon={UserRound} title="Profile" accessory="chevron" onSelect={() => sheetGo('/app/profile')}/>
        {more.map(item => <Row key={item.path} icon={item.icon} title={item.label} accessory="chevron" onSelect={() => sheetGo(item.path)}/>)}
      </Section>
      <Section>
        <Row icon={Settings} title="Settings" onSelect={settings}/>
        <Row icon={SunMoon} title="Theme" accessory={<span className="text-sm text-muted-foreground">{themeMode[0].toUpperCase() + themeMode.slice(1)}</span>} onSelect={settings}/>
      </Section>
      <Section><Row icon={LogOut} title="Log out" destructive onSelect={() => logOut(true)}/></Section>
    </Sheet>
  </>
  return <aside className="flex w-60 shrink-0 flex-col border-r bg-sidebar">
    <div className="px-5 py-6">{brand}</div>
    <div className="flex-1 overflow-y-auto px-3">
      <nav aria-label="Main navigation" className="relative space-y-1">
        {navItems(primary)}
      </nav>
      <div className="mt-5"><p className="mb-2 px-2 text-sm text-muted-foreground">More</p>
        {navItems(more)}
      </div>
    </div>
    <div className="flex items-center gap-1 border-t p-3">{account}{bell}</div>
  </aside>
}
