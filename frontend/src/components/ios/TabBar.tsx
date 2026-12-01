import type { LucideIcon } from 'lucide-react'
import { ASSISTANT_NAME } from '@/lib/assistant'
import { markState, type LedState } from '@/lib/attention'
import { DocBotMark } from '../DocBotMark'
import { StatusLed } from '../vault/StatusLed'

export type TabItem = { label: string; path: string; icon: LucideIcon | null }

/** The phone tab bar: icon above a 10 px label, the selected tab in the tint, no pill. */
export function TabBar({ items, isCurrent, go, activity }: {
  items: TabItem[]
  isCurrent: (path: string) => boolean
  go: (path: string) => void
  activity: { led: LedState; status: string }
}) {
  return <nav aria-label="Main navigation" className="ios-tabbar ios-bar">
    {items.map(({ label, path, icon: Icon }) => {
      const current = isCurrent(path)
      const docBot = path === '/app'
      return <button key={path} aria-label={docBot ? `${ASSISTANT_NAME}, ${activity.status}` : label} aria-current={current ? 'page' : undefined}
        className={'ios-tab' + (current ? ' ios-tab-selected' : '')} onClick={() => go(path)}>
        {docBot
          ? <span className="relative"><DocBotMark size={24} state={markState(activity.led)}/><StatusLed state={activity.led} className="absolute -right-1 -top-1"/></span>
          : Icon && <Icon size={24} strokeWidth={1.75} aria-hidden/>}
        <span>{label}</span>
      </button>
    })}
  </nav>
}
