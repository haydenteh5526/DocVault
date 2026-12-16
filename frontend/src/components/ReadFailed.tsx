import { useLayoutEffect, useRef, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { refreshAfterRetry } from '@/lib/refreshDocuments'
import { ApiError, getDocument, RETRY_FAILED_MESSAGE, retryDocumentProcessing, type Document } from '@/lib/api'
import { useToast } from './Toast'
import { Button } from './ui/button'

export function ReadFailed({ doc, failedAgain, onAnnounce, onRetried }: {
  doc: Document
  failedAgain: boolean
  onAnnounce: (message: string) => void
  onRetried: (updated: Document) => void
}) {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState(false)
  const panel = useRef<HTMLElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  // A disabled button loses focus in Chromium. Keep it in the panel until the response arrives.
  useLayoutEffect(() => {
    if (!busy && (document.activeElement === panel.current || (failedAgain && document.activeElement === document.body))) {
      button.current?.focus()
    }
  }, [busy, failedAgain])

  async function retry() {
    onAnnounce('')
    panel.current?.focus({ preventScroll: true })
    setBusy(true)
    try {
      const updated = await retryDocumentProcessing(doc.id)
      if (!panel.current) return
      onRetried(updated)
      if (updated.processing_status === 'failed') {
        onAnnounce(`Still could not read ${updated.title}.`)
      } else if (updated.processing_status === 'pending' || updated.processing_status === 'processing') {
        onAnnounce(`Reading ${updated.title} again.`)
      }
    } catch (error) {
      if (!panel.current) return
      const message = error instanceof ApiError ? error.message : RETRY_FAILED_MESSAGE
      // Announced by the page's own status line.
      toast(message, 'error', { announce: false })
      onAnnounce(message)
      if (error instanceof ApiError && error.status === 409) {
        const fresh = await getDocument(doc.id).catch(() => null)
        if (fresh && panel.current) onRetried(fresh)
      }
    } finally {
      void refreshAfterRetry(queryClient, doc.id)
      if (panel.current) setBusy(false)
    }
  }

  return (
    <section ref={panel} tabIndex={-1} aria-labelledby="read-failed-heading"
      className="mt-5 flex flex-col gap-3 rounded-xl border border-destructive/35 bg-destructive/[0.03] p-4 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex-1 space-y-1 text-sm text-foreground/80">
        <h2 id="read-failed-heading" className="flex items-center gap-2 font-semibold text-foreground">
          <AlertTriangle size={18} aria-hidden="true" className="shrink-0 text-destructive" />
          Could not read this file
        </h2>
        <p>DocVault could not get any text from it, so search, DocBot and the summary cannot use it yet.</p>
        {failedAgain && <p>It failed again, so the file itself may be damaged. Try uploading a clearer copy.</p>}
      </div>
      <Button type="button" ref={button} disabled={busy} onClick={retry} className="shrink-0 pointer-coarse:min-h-11">
        {busy ? 'Reading again…' : 'Try again'}
      </Button>
    </section>
  )
}
