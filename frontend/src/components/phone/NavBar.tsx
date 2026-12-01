import type { ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'

/** The phone's compact top bar: a back button on pushed screens, the page title, then trailing buttons. */
export function NavBar({ title, back, children }: {
  title: string
  back?: { label: string; parent: string }
  children?: ReactNode
}) {
  const navigate = useNavigate()
  const location = useLocation()
  // 'default' is the entry the app was opened on, so there is nothing in-app to go back to.
  const goBack = () => location.key !== 'default' ? navigate(-1) : navigate(back!.parent)
  return <header className="phone-navbar border-b bg-background">
    {back && <button className="phone-icon-button press -ml-2 text-foreground" aria-label={`Back to ${back.label}`} onClick={goBack}><ChevronLeft size={24} strokeWidth={1.75} aria-hidden/></button>}
    {/* The page's own heading is the accessible one. */}
    <span className="phone-navbar-title" aria-hidden="true">{title}</span>
    <div className="phone-navbar-trailing">{children}</div>
  </header>
}
