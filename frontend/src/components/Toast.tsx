import { useState, useEffect, useCallback, createContext, useContext, type ReactNode } from 'react'
import { CheckCircle, AlertCircle, Info, X } from 'lucide-react'
import { useReducedMotion } from '@/lib/useReducedMotion'

type ToastType = 'success' | 'error' | 'info'

interface Toast {
  id: string
  message: string
  type: ToastType
  action?: { label: string; onClick: () => void }
}

interface ToastContextType {
  toast: (message: string, type?: ToastType, action?: Toast['action']) => () => void
}

const ToastContext = createContext<ToastContextType>({ toast: () => () => {} })

export function useToast() {
  return useContext(ToastContext)
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])

  const removeToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  const addToast = useCallback((message: string, type: ToastType = 'success', action?: Toast['action']) => {
    const id = Math.random().toString(36).slice(2)
    setToasts(prev => [...prev, { id, message, type, action }])
    return () => removeToast(id)
  }, [removeToast])

  return (
    <ToastContext.Provider value={{ toast: addToast }}>
      {children}
      {/* Above the phone's bottom menu, or clear of DocBot's composer on desktop (index.css, plan PR 7 Revision 6). */}
      <div className="toast-stack">
        {toasts.map(t => (
          <ToastItem key={t.id} toast={t} onDismiss={removeToast} />
        ))}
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
    <div className={'pointer-events-auto flex items-center gap-3 bg-background border border-border/60 shadow-lg rounded-xl px-4 py-3 lg:min-w-[280px] max-w-sm' + (still ? '' : ' toast-enter')}>
      {icons[toast.type]}
      <p className="text-sm flex-1 wrap-anywhere">{toast.message}</p>
      {toast.action && (
        <button onClick={() => { toast.action!.onClick(); onDismiss(toast.id) }} className="-my-3 min-h-11 shrink-0 rounded-lg px-3 text-xs font-medium text-primary hover:underline">
          {toast.action.label}
        </button>
      )}
      {/* 44 px targets that keep the toast's height: the negative margins take back the extra (design review M3). */}
      <button onClick={() => onDismiss(toast.id)} aria-label="Dismiss" className="-my-3 -mr-3 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground transition-colors">
        <X size={14} />
      </button>
    </div>
  )
}
