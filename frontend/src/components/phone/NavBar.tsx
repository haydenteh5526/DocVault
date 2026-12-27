import type { ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'

/** The phone's compact top bar: a back button on pushed screens, the page title, then trailing buttons. */
export function NavBar({ title, subtitle, back, children }: {
  title: ReactNode
  subtitle?: ReactNode
  /** Without a label the button reads just "Back" (pushed screens reached from a sheet). */
  back?: { label?: string; parent: string }
  children?: ReactNode
}) {
  const navigate = useNavigate()
  const location = useLocation()
  // 'default' is the entry the app was opened on, so there is nothing in-app to go back to.
  const goBack = () => location.key !== 'default' ? navigate(-1) : navigate(back!.parent)
  return <header className="phone-navbar border-b bg-background">
    {back && <button className="phone-icon-button press -ml-[8px] text-foreground" aria-label={back.label ? `Back to ${back.label}` : 'Back'} onClick={goBack}><ChevronLeft size={24} strokeWidth={1.75} aria-hidden/></button>}
    {/* The page's own heading is the accessible one. */}
    <span className="phone-navbar-title" aria-hidden="true">
      <span className="flex min-w-0 items-center gap-1.5"><span className="truncate">{title}</span></span>
      {subtitle && <span className="block truncate text-xs font-normal text-muted-foreground">{subtitle}</span>}
    </span>
    <div className="phone-navbar-trailing">{children}</div>
  </header>
}
