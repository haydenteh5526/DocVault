import { lazy, Suspense } from 'react'
import { useFocusTrap } from '@/lib/useFocusTrap'
import { PageLoadBoundary } from './PageLoadBoundary'
import { Sheet } from './phone/Sheet'
import { Skeleton } from './ui/skeleton'

const Settings = lazy(() => import('@/pages/Settings'))

function Loading() {
  return <div role="status" className="space-y-3 p-6"><span className="sr-only">Loading settings…</span><Skeleton className="h-6 w-40"/><Skeleton className="h-24"/><Skeleton className="h-24"/></div>
}

/** Settings: the 85vh centred dialog on desktop, a large sheet on a phone (plan PR 7, Task 4). */
export function SettingsOverlay({ open, phone, onClose }: { open: boolean; phone: boolean; onClose: () => void }) {
  const trapRef = useFocusTrap<HTMLDivElement>(open && !phone)
  if (phone) return <Sheet open={open} onClose={onClose} label="Settings" detent="large">
    {/* Kept while the sheet slides away (review L3); the sheet mounts nothing while closed. */}
    <PageLoadBoundary><Suspense fallback={<Loading/>}><Settings/></Suspense></PageLoadBoundary>
  </Sheet>
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div ref={trapRef} role="dialog" aria-modal="true" aria-label="Settings" className="relative w-full max-w-4xl h-[85vh] bg-card border border-border/50 rounded-2xl shadow-2xl overflow-hidden">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors z-10"
          aria-label="Close settings"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg>
        </button>
        <PageLoadBoundary><Suspense fallback={<Loading/>}>
          <Settings />
        </Suspense></PageLoadBoundary>
      </div>
    </div>
  )
}
