import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useFocusTrap } from '@/lib/useFocusTrap'
import { useReducedMotion } from '@/lib/useReducedMotion'

const EXIT_MS = 350

/**
 * An iOS bottom sheet. Closes on the dim, Escape, a grabber drag past a quarter of its height, or the
 * browser's back: opening pushes a history entry, so Android's back button closes the sheet first (M6).
 * Keep it mounted and drive `open`, so the entry is pushed once.
 */
export function Sheet({ open, onClose, label, detent = 'medium', className = '', children }: {
  open: boolean
  onClose: () => void
  label: string
  detent?: 'medium' | 'large'
  className?: string
  children: ReactNode
}) {
  const still = useReducedMotion()
  const trapRef = useFocusTrap<HTMLDivElement>(open)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  const [leaving, setLeaving] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)
  if (wasOpen !== open) { setWasOpen(open); if (!open && !still) setLeaving(true) }
  const [drag, setDrag] = useState<{ start: number; dy: number } | null>(null)

  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setLeaving(false), EXIT_MS)
    return () => clearTimeout(timer)
  }, [leaving])

  useEffect(() => {
    if (!open) return
    window.history.pushState({ ...window.history.state, sheet: true }, '')
    let popped = false
    const onPop = () => { popped = true; close.current() }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close.current() } }
    window.addEventListener('popstate', onPop)
    document.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('popstate', onPop)
      document.removeEventListener('keydown', onKey)
      // Closed some other way: take back the entry, unless a navigation from the sheet already replaced it.
      if (!popped && window.history.state?.sheet) window.history.back()
    }
  }, [open])

  if (!open && !leaving) return null
  const release = (dy: number, el: HTMLElement) => {
    setDrag(null)
    const height = el.closest('[role="dialog"]')?.getBoundingClientRect().height || window.innerHeight
    if (dy > height / 4) onClose()
  }
  return <div className="ios-sheet-root">
    <div className="ios-sheet-dim" data-leaving={leaving || undefined} onClick={onClose}/>
    <div ref={trapRef} role="dialog" aria-modal="true" aria-label={label} data-motion={still ? 'none' : 'slide'} data-leaving={leaving || undefined}
      className={`ios-sheet ios-sheet-${detent} ${className}`} style={drag ? { transform: `translateY(${Math.max(0, drag.dy)}px)`, transition: 'none' } : undefined}>
      <div className="ios-grabber-zone"
        onPointerDown={e => { e.currentTarget.setPointerCapture?.(e.pointerId); setDrag({ start: e.clientY, dy: 0 }) }}
        onPointerMove={e => { if (drag) setDrag({ ...drag, dy: e.clientY - drag.start }) }}
        onPointerUp={e => { if (drag) release(e.clientY - drag.start, e.currentTarget) }}
        onPointerCancel={() => setDrag(null)}>
        <span className="ios-grabber"/>
      </div>
      <div className="ios-sheet-body">{children}</div>
    </div>
  </div>
}
