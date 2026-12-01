import type { ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'

/**
 * The phone navigation bar: back button, an inline title that appears once the large title has scrolled away
 * (the page's own heading stays the accessible one), and trailing buttons.
 */
export function NavBar({ title, collapsed, back, children }: {
  title: string
  collapsed: boolean
  back?: { label: string; parent: string }
  children?: ReactNode
}) {
  const navigate = useNavigate()
  const location = useLocation()
  // 'default' is the entry the app was opened on, so there is nothing in-app to go back to.
  const goBack = () => location.key !== 'default' ? navigate(-1) : navigate(back!.parent)
  return <header className={'ios-navbar' + (collapsed ? ' ios-bar' : '')} data-collapsed={collapsed}>
    <div className="ios-navbar-leading">
      {back && <button className="ios-back" onClick={goBack}><ChevronLeft size={28} strokeWidth={2} aria-hidden/><span>{back.label}</span></button>}
    </div>
    <span className="ios-navbar-title" aria-hidden="true">{title}</span>
    <div className="ios-navbar-trailing">{children}</div>
  </header>
}
