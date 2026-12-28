import { parseTimestamp } from '@/lib/dates'
import { useEffect, useId, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell } from 'lucide-react'
import type { RecentDocument } from '@/lib/api'
import { useOverview } from '@/lib/useOverview'
import { attentionReasonText, attentionTarget, needYourYes } from '@/lib/attention'
import { relativeTime } from '@/lib/format'
import { usePhone } from '@/lib/useMediaQuery'
import { useReducedMotion } from '@/lib/useReducedMotion'
import { NO_TEXT } from './DocumentStatus'
import { Sheet } from './phone/Sheet'
import { Row, Section } from './phone/GroupedList'
import { afterSheetCloses } from './phone/sheetStack'

/** The keys the old browser-only feed used. The bell now reads the server, so they are cleared once. */
const LEGACY_FEED_KEY = 'docvault-notifications'
const LEGACY_WARRANTY_KEY = 'docvault-warranty-checked'

function recentState(doc: RecentDocument) {
  if (doc.processing_status === 'failed') return 'Could not read this file'
  if (doc.processing_status === 'pending' || doc.processing_status === 'processing') return 'Reading the text'
  if (doc.outcome === 'no_text') return NO_TEXT
  return 'Ready'
}

/**
 * The bell: what needs the owner (the overview's attention, so its badge matches DocBot and Documents)
 * and the newest documents. Nothing to dismiss or mark read: attention resolves by acting on it.
 */
export function NotificationCenter() {
  const [open, setOpen] = useState(false)
  const bell = useRef<HTMLButtonElement>(null)
  const navigate = useNavigate()
  const overview = useOverview()
  const needsId = useId()
  const recentId = useId()
  const attention = overview.data?.attention ?? []
  const recent = overview.data?.recent ?? []
  const count = overview.data?.attention_count ?? 0
  const phone = usePhone()
  const still = useReducedMotion()
  // The badge pops when the count rises after the first load, never on the first load or a fall (Revision 2 motion).
  // A new key replays the pop on each rise.
  const [seen, setSeen] = useState<number | null>(null)
  const [pops, setPops] = useState(0)
  const [rose, setRose] = useState(false)
  if (overview.data && seen !== count) {
    const up = seen !== null && count > seen && !still
    if (up) setPops(pops + 1)
    setRose(up)
    setSeen(count)
  }

  useEffect(() => {
    localStorage.removeItem(LEGACY_FEED_KEY)
    sessionStorage.removeItem(LEGACY_WARRANTY_KEY)
  }, [])

  // Close on any click anywhere (OS-style). Deferred by a tick so the opening
  // click itself doesn't immediately re-close it. Clicks inside the panel call
  // stopPropagation, so they never reach this listener. A phone's sheet closes itself.
  useEffect(() => {
    if (!open || phone) return
    function onClick() { setOpen(false) }
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      setOpen(false)
      bell.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    const timer = setTimeout(() => document.addEventListener('click', onClick), 0)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('click', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, phone])

  function go(url: string) {
    // From the sheet, the page opens once the sheet has given back its history entry, so Back returns here.
    if (phone) void afterSheetCloses().then(() => navigate(url))
    setOpen(false)
    if (!phone) navigate(url)
  }

  return (
    <div className="relative">
      <button
        ref={bell}
        onClick={() => setOpen(o => !o)}
        className="relative p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
        aria-label={count > 0 ? `Notifications, ${needYourYes(count)}` : 'Notifications'}
        aria-expanded={open}
      >
        <Bell size={18} />
        {count > 0 && (
          <span /* picture text: a count drawn on the bell, which it would cover if it grew further; the button's name has it too */ key={pops} data-badge className={'absolute top-1 right-1 size-[min(1rem,20px)] rounded-full bg-primary text-primary-foreground text-[min(0.5625rem,12px)] font-bold flex items-center justify-center' + (rose ? ' bell-badge-pop' : '')}>
            {count > 9 ? '9+' : count}
          </span>
        )}
      </button>

      {phone && <Sheet open={open} onClose={() => setOpen(false)} label="Notifications" detent="large">
        <p className="mb-4 px-4 font-semibold tracking-tight">Notifications</p>
        {attention.length === 0 && recent.length === 0 ? (
          <div className="flex flex-col items-center px-4 py-10 text-center">
            <Bell size={24} className="mb-2 text-muted-foreground" aria-hidden />
            <p className="text-sm font-medium">All caught up</p>
            <p className="mt-1 text-sm text-muted-foreground">DocBot tells you here when a bill, renewal or warranty needs you.</p>
          </div>
        ) : <>
          {attention.length > 0 && <Section header="Needs you">
            {attention.map(item => <Row key={item.kind + '-' + item.document_id + '-' + (item.proposal_id ?? '')} title={item.title}
              detail={<span className="text-attention">{attentionReasonText(item)}</span>} accessory="chevron" onSelect={() => go(attentionTarget(item))}/>)}
          </Section>}
          {recent.length > 0 && <section className="phone-section">
            <h2 className="mb-1 px-4 text-xs font-medium text-muted-foreground">Recent</h2>
            <ul className="divide-y">{recent.map(doc => <li key={doc.id} className="px-4 py-2.5 text-[0.9375rem]">
              <span className="block truncate">{doc.title}</span>
              <span className="block text-xs text-muted-foreground">{[doc.kind, relativeTime(parseTimestamp(doc.created_at)), recentState(doc)].filter(Boolean).join(' · ')}</span>
            </li>)}</ul>
          </section>}
        </>}
      </Sheet>}
      {open && !phone && (
        // Fixed to the bottom-left so the sidebar can't clip it; clicks inside are stopped so the global close listener ignores them.
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed bottom-16 left-3 z-50 w-80 max-w-[calc(100vw-1.5rem)] bg-card border border-border/50 rounded-xl shadow-2xl shadow-black/20 overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-border/40">
            <p className="text-sm font-semibold">Notifications</p>
          </div>

          <div className="max-h-80 overflow-auto">
            {attention.length === 0 && recent.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-10 text-center px-4">
                <Bell size={24} className="text-muted-foreground mb-2" />
                <p className="text-sm font-medium text-foreground/70">All caught up</p>
                <p className="text-xs text-muted-foreground mt-1">DocBot tells you here when a bill, renewal or warranty needs you.</p>
              </div>
            ) : (
              <>
                {attention.length > 0 && (
                  <section aria-labelledby={needsId}>
                    <h3 id={needsId} className="px-4 pt-3 pb-1 text-xs font-semibold text-muted-foreground">Needs you</h3>
                    <ul>
                      {attention.map(item => (
                        <li key={item.kind + '-' + item.document_id + '-' + (item.proposal_id ?? '')}>
                          <button
                            onClick={() => go(attentionTarget(item))}
                            className="block w-full px-4 py-2.5 text-left hover:bg-accent/40 focus-visible:bg-accent/40"
                          >
                            <span className="block text-[0.8125rem] font-medium truncate">{item.title}</span>
                            <span className="block text-xs text-attention">{attentionReasonText(item)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                {recent.length > 0 && (
                  <section aria-labelledby={recentId} className={attention.length > 0 ? 'border-t border-border/40' : undefined}>
                    <h3 id={recentId} className="px-4 pt-3 pb-1 text-xs font-semibold text-muted-foreground">Recent</h3>
                    <ul className="pb-2">
                      {recent.map(doc => (
                        <li key={doc.id} className="px-4 py-2">
                          <span className="block text-[0.8125rem] font-medium truncate">{doc.title}</span>
                          <span className="block text-xs text-muted-foreground">{[doc.kind, relativeTime(parseTimestamp(doc.created_at))].filter(Boolean).join(' · ')}</span>
                          <span className="block text-xs">{recentState(doc)}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
