import { useEffect, useRef, useState, type ReactNode, type PointerEvent } from 'react'
import { useFocusTrap } from '@/lib/useFocusTrap'
import { useReducedMotion } from '@/lib/useReducedMotion'

/** Matches --dur-base, the exit. */
const EXIT_MS = 200
/** A release faster than this (px/ms, downwards) dismisses a drag of at least FLICK_MIN px. */
const FLICK = 0.5
const FLICK_MIN = 24
/** A finger that rests this long (ms) before lifting has no speed left. */
const STALE = 80

/** Past the top the sheet gives a little and no more. */
function resist(dy: number) { return dy >= 0 ? dy : -24 * (1 - 1 / (1 - dy / 80)) }

/**
 * A bottom sheet on the desktop's popover surface. Closes on the dim, Escape, a drag past a quarter of its
 * height or a downward flick, or the browser's back: opening pushes a history entry, so Android's back
 * button closes the sheet first (M6). Keep it mounted and drive `open`, so the entry is pushed once.
 */
export function Sheet({ open, onClose, label, detent = 'medium', className = '', children }: {
  open: boolean
  onClose: () => void
  label: string
  /** 'fit' sizes to its content, capped at the medium height, and scrolls past it (Revision 5). */
  detent?: 'fit' | 'medium' | 'large'
  className?: string
  children: ReactNode
}) {
  const still = useReducedMotion()
  const trapRef = useFocusTrap<HTMLDivElement>(open)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  const [leaving, setLeaving] = useState(false)
  const [wasOpen, setWasOpen] = useState(open)
  // Where the finger has the sheet; the ref keeps the last sample for the release speed.
  const [offset, setOffset] = useState<number | null>(null)
  if (wasOpen !== open) { setWasOpen(open); if (open) { setOffset(null); setLeaving(false) } else if (!still) setLeaving(true) }
  const drag = useRef<{ start: number; y: number; t: number; v: number } | null>(null)

  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => { setLeaving(false); setOffset(null) }, EXIT_MS)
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

  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId)
    drag.current = { start: e.clientY, y: e.clientY, t: performance.now(), v: 0 }
    setOffset(0)
  }
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const t = performance.now()
    d.v = t > d.t ? (e.clientY - d.y) / (t - d.t) : d.v
    d.y = e.clientY
    d.t = t
    setOffset(resist(e.clientY - d.start))
  }
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    const dy = e.clientY - d.start
    const height = e.currentTarget.closest('[role="dialog"]')?.getBoundingClientRect().height || window.innerHeight
    const speed = performance.now() - d.t > STALE ? 0 : d.v
    if (dy > 0 && ((speed > FLICK && dy >= FLICK_MIN) || dy > height / 4)) onClose()
    else setOffset(null)
  }

  const motion = still ? 'none' : 'spring'
  return <div className="phone-sheet-root">
    <div className="phone-sheet-dim" data-motion={motion} data-leaving={leaving || undefined} onClick={onClose}/>
    <div ref={trapRef} role="dialog" aria-modal="true" aria-label={label} data-motion={motion} data-leaving={leaving || undefined}
      data-dragging={offset !== null && !leaving ? true : undefined}
      className={`phone-sheet phone-sheet-${detent} border-t bg-popover text-popover-foreground ${className}`}
      style={offset !== null ? { transform: `translateY(${offset}px)` } : undefined}>
      <div className="phone-grabber-zone" onPointerDown={down} onPointerMove={move} onPointerUp={up}
        onPointerCancel={() => { drag.current = null; setOffset(null) }}>
        <span className="phone-grabber"/>
      </div>
      <div className="phone-sheet-body">{children}</div>
    </div>
  </div>
}
