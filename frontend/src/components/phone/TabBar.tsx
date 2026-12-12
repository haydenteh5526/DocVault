import type { CSSProperties, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { ASSISTANT_NAME, DOCBOT_PATH } from '@/lib/assistant'
import { markState, type LedState } from '@/lib/attention'
import { useReducedMotion } from '@/lib/useReducedMotion'
import { DocBotMark } from '../DocBotMark'
import { StatusLed } from '../vault/StatusLed'

export type TabItem = { label: string; path: string; icon: LucideIcon | null }

/** Muted underneath, foreground on top: selecting fades between them (opacity only). */
function Layered({ children }: { children: ReactNode }) {
  return <span className="phone-tab-layer">
    <span className="phone-tab-off text-muted-foreground">{children}</span>
    <span className="phone-tab-on" aria-hidden>{children}</span>
  </span>
}

/** The phone's bottom menu, in the desktop menu's colours, with one marker that slides to the selected item. */
export function TabBar({ items, isCurrent, go, activity }: {
  items: TabItem[]
  isCurrent: (path: string) => boolean
  go: (path: string) => void
  activity: { led: LedState; status: string }
}) {
  const still = useReducedMotion()
  const selected = items.findIndex(item => isCurrent(item.path))
  return <nav aria-label="Main navigation" className="phone-tabbar">
    <span aria-hidden className="phone-tab-marker" data-motion={still ? 'none' : 'slide'}
      style={{ '--tabs': items.length, transform: `translateX(${Math.max(selected, 0) * 100}%)`, opacity: selected < 0 ? 0 : 1 } as CSSProperties}>
      <span/>
    </span>
    {items.map(({ label, path, icon: Icon }) => {
      const current = isCurrent(path)
      const docBot = path === DOCBOT_PATH
      return <button key={path} aria-label={docBot ? `${ASSISTANT_NAME}, ${activity.status}` : label} aria-current={current ? 'page' : undefined}
        className="phone-tab press" onClick={() => go(path)}>
        {docBot
          ? <span className="relative"><DocBotMark size={24} state={markState(activity.led)}/><StatusLed state={activity.led} className="absolute -right-1 -top-1"/></span>
          : Icon && <Layered><Icon size={24} strokeWidth={1.75} aria-hidden/></Layered>}
        <Layered>{label}</Layered>
      </button>
    })}
  </nav>
}
