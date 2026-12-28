import { useState, useEffect, useLayoutEffect, useCallback, useRef, createContext, useContext, type ReactNode } from 'react'
import { CheckCircle, AlertCircle, Info, X } from 'lucide-react'
import { PHONE } from '@/lib/useMediaQuery'
import { useReducedMotion } from '@/lib/useReducedMotion'

type ToastType = 'success' | 'error' | 'info'

interface Toast {
  id: string
  message: string
  type: ToastType
  about: string
  /** Its height, once it has gone while a later message offers Undo. Its space stays, so that Undo does not move. */
  gone?: number
  action?: { label: string; onClick: () => void }
}

type ToastOptions = {
  /** What the message is about, such as one document's star. A new one replaces the last with the same subject. */
  about?: string
  action?: { label: string; onClick: () => void }
  /** Default true. Set false when the caller already announces the same message in its own live region. */
  announce?: boolean
}

interface ToastContextType {
  toast: (message: string, type?: ToastType, options?: ToastOptions) => () => void
  /** Take away the message about something once it is no longer true. */
  clear: (about: string) => void
}

const ToastContext = createContext<ToastContextType>({ toast: () => () => {}, clear: () => {} })

/** A phone has room for this many besides the ones that offer Undo. */
const PHONE_LIMIT = 2

const CONTROL = 'button, a, input, select, textarea, label, [role^="menuitem"]'

/** The control the owner used last. Choosing from a menu or sheet removes the choice, so its opener, which has focus, counts. */
function useLastControl() {
  const last = useRef<Element | null>(null)
  useEffect(() => {
    const note = (event: Event) => {
      const control = event.target instanceof Element ? event.target.closest(CONTROL) : null
      if (control && !control.closest('.toast-stack')) last.current = control
    }
    for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, note, true)
    return () => { for (const type of ['pointerdown', 'keydown']) document.removeEventListener(type, note, true) }
  }, [])
  return useCallback(() => last.current?.isConnected ? last.current : document.activeElement, [])
}

const overlap = (a: DOMRect, b: DOMRect) =>
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) * Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left))

export function useToast() {
  return useContext(ToastContext)
}

// Longer than the 6 s a toast with an action stays, so later browsing does not find old text.
const ANNOUNCEMENT_MS = 7000

/** The text of one live region. A repeated message is cleared first and set on the next tick, so it is heard again. */
function useAnnouncement() {
  const [text, setText] = useState('')
  const latest = useRef('')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const announce = useCallback((message: string) => {
    function set(next: string) {
      latest.current = next
      setText(next)
      if (next) timer.current = setTimeout(() => set(''), ANNOUNCEMENT_MS)
    }
    clearTimeout(timer.current)
    if (latest.current === message) {
      setText('')
      timer.current = setTimeout(() => set(message), 0)
    } else {
      set(message)
    }
  }, [])
  return [text, announce] as const
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const [politeText, announcePolitely] = useAnnouncement()
  const [assertiveText, announceAssertively] = useAnnouncement()

  const stack = useRef<HTMLDivElement>(null)
  const lastControl = useLastControl()
  const empty = toasts.length === 0

  // On a phone the messages sit just above the menu, where the control that caused one can be. They go to the top then.
  // Chosen once, for the first message, and kept until none is left: an Undo must not move away from a finger.
  useLayoutEffect(() => {
    const element = stack.current
    if (!element || empty) return
    element.dataset.place = 'bottom'
    const control = window.matchMedia?.(PHONE).matches ? lastControl() : null
    if (!control || control === document.body) return
    const used = control.getBoundingClientRect()
    const below = overlap(element.getBoundingClientRect(), used)
    if (!below) return
    element.dataset.place = 'top'
    if (overlap(element.getBoundingClientRect(), used) >= below) element.dataset.place = 'bottom'
  }, [empty, lastControl])

  /** The list without some messages. One before an Undo leaves its space behind. */
  const without = useCallback((list: Toast[], leaves: (t: Toast) => boolean) => {
    const left = list.map(t => t.gone === undefined && leaves(t)
      ? { ...t, gone: stack.current?.querySelector<HTMLElement>(`[data-toast="${t.id}"]`)?.offsetHeight ?? 0 } : t)
    return left.filter((t, i) => t.gone === undefined || left.slice(i + 1).some(later => later.action && later.gone === undefined))
  }, [])

  const removeToast = useCallback((id: string) => {
    setToasts(prev => without(prev, t => t.id === id))
  }, [without])

  const addToast = useCallback((message: string, type: ToastType = 'success', { action, about = message, announce = true }: ToastOptions = {}) => {
    const id = Math.random().toString(36).slice(2)
    const limited = window.matchMedia?.(PHONE).matches
    setToasts(prev => {
      const next = [...without(prev, t => t.about === about), { id, message, type, about, action }]
      if (!limited) return next
      const extra = next.filter(t => !t.action && t.gone === undefined).slice(0, -PHONE_LIMIT)
      return without(next, t => extra.includes(t))
    })
    if (announce) (type === 'error' ? announceAssertively : announcePolitely)(message)
    return () => removeToast(id)
  }, [removeToast, without, announcePolitely, announceAssertively])

  const clear = useCallback((about: string) => setToasts(prev => prev.some(t => t.about === about) ? without(prev, t => t.about === about) : prev), [without])

  return (
    <ToastContext.Provider value={{ toast: addToast, clear }}>
      {children}
      {/* Always on the page: a region that is already there is announced more reliably than a toast that mounts as one. */}
      <div role="status" aria-live="polite" className="sr-only">{politeText}</div>
      <div role="alert" aria-live="assertive" className="sr-only">{assertiveText}</div>
      {/* Above the phone's bottom menu, or clear of DocBot's composer on desktop (index.css, plan PR 7 Revision 6). */}
      <div ref={stack} className="toast-stack">
        {toasts.map(t => t.gone === undefined
          ? <ToastItem key={t.id} toast={t} onDismiss={removeToast} />
          : <div key={t.id} aria-hidden="true" style={{ height: t.gone }} />)}
      </div>
    </ToastContext.Provider>
  )
}

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: string) => void }) {
  useEffect(() => {
    const timer = setTimeout(() => onDismiss(toast.id), toast.action ? 6000 : 4000)
    return () => clearTimeout(timer)
  }, [toast.id, toast.action, onDismiss])
  const still = useReducedMotion()

  const icons = {
    success: <CheckCircle size={16} className="text-green-600 shrink-0" />,
    error: <AlertCircle size={16} className="text-destructive shrink-0" />,
    info: <Info size={16} className="text-primary shrink-0" />,
  }

  return (
    <div data-toast={toast.id} className={'pointer-events-auto flex narrow:flex-wrap items-center gap-3 bg-background border border-border/60 shadow-lg rounded-xl px-4 py-3 lg:min-w-[280px] max-w-sm' + (still ? '' : ' toast-enter')}>
      {icons[toast.type]}
      <p className="text-sm flex-1 narrow:basis-[calc(100%-2rem)] wrap-anywhere">{toast.message}</p>
      {toast.action && (
        <button onClick={() => { toast.action!.onClick(); onDismiss(toast.id) }} className="-my-3 narrow:my-0 narrow:ml-auto min-h-11 shrink-0 rounded-lg px-3 text-xs font-medium text-primary hover:underline">
          {toast.action.label}
        </button>
      )}
      {/* 44 px targets that keep the toast's height: the negative margins take back the extra (design review M3). */}
      <button onClick={() => onDismiss(toast.id)} aria-label="Dismiss" className="-my-3 narrow:my-0 narrow:first-of-type:ml-auto -mr-3 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground transition-colors">
        <X size={14} />
      </button>
    </div>
  )
}
