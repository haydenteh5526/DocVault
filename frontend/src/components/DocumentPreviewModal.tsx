import { parseTimestamp } from '@/lib/dates'
import { X, FileText, ExternalLink, Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import type { Document } from '@/lib/api'
import { isPdfLink, ORIGINAL_FAILED, useOriginalLink } from '@/lib/originalLink'
import { isGeneratedSummary, summaryOverview } from '@/lib/summary'
import { hasNoText } from './DocumentStatus'
import { useToast } from './Toast'
import { usePhone } from '@/lib/useMediaQuery'
import { Sheet } from './phone/Sheet'
import { afterSheetCloses } from './phone/sheetStack'

interface Props {
  doc: Document | null
  onClose: () => void
}

/** Quick preview: a centred dialog on desktop, a large sheet on a phone (plan PR 7, Task 4). Keep it mounted and drive `doc`. */
export function DocumentPreviewModal({ doc, onClose }: Props) {
  const phone = usePhone()
  const navigate = useNavigate()
  // The last document stays in the sheet while it slides away.
  const last = useRef(doc)
  if (doc) last.current = doc
  if (phone) {
    const shown = last.current
    return <Sheet open={doc !== null} onClose={onClose} label={shown ? 'Preview of ' + shown.title : 'Preview'} detent="large" closeButton={false}>
      {/* The sheet gives back its history entry first, so Back from the document returns to the list. */}
      {shown && <PreviewBody key={shown.id} doc={shown} onClose={onClose} onOpen={path => { void afterSheetCloses().then(() => navigate(path)); onClose() }}/>}
    </Sheet>
  }
  return doc ? <CentredPreview doc={doc} onClose={onClose}/> : null
}

function CentredPreview({ doc, onClose }: { doc: Document; onClose: () => void }) {
  const overlayRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()

  // Close on Escape
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  // Lock scroll while it shows
  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = '' }
  }, [])

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-6"
      onClick={(e) => { if (e.target === overlayRef.current) onClose() }}
    >
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60" />

      {/* Modal */}
      <div role="dialog" aria-modal="true" aria-label={'Preview of ' + doc.title} className="relative w-full sm:max-w-2xl bg-card rounded-t-3xl sm:rounded-2xl shadow-2xl border border-border/40 overflow-hidden sm:max-h-[90vh] flex flex-col">
        <PreviewBody key={doc.id} doc={doc} onClose={onClose} onOpen={path => { onClose(); navigate(path) }}/>
      </div>
    </div>
  )
}

function PreviewBody({ doc, onClose, onOpen }: { doc: Document; onClose: () => void; onOpen: (path: string) => void }) {
  const isPdf = isPdfLink(doc.image_url)
  // The list can have been open for longer than its links last.
  const { url, failed, retry } = useOriginalLink(doc)
  const { clear } = useToast()
  const isProcessing = doc.processing_status && doc.processing_status !== 'complete' && doc.processing_status !== 'failed'
  // An image's pane shows only once the image has loaded, and one that cannot load takes its pane with it, so no empty
  // band ever shows (design review L1 and round 2). The hidden pane still loads the image.
  const [image, setImage] = useState<'loading' | 'loaded' | 'broken'>('loading')
  const isImage = Boolean(doc.image_url) && !isPdf
  const paneHidden = isImage && !failed && image !== 'loaded'
  const showPane = !(isImage && image === 'broken')
  const subtitle = [doc.brand, doc.document_type].filter(Boolean).join(' · ')

  return (
    <>
        {/* Header */}
        <div className="flex items-center gap-3 px-5 py-4 border-b border-border/40 shrink-0">
          <div className="w-9 h-9 narrow:hidden rounded-xl bg-red-500/10 flex items-center justify-center shrink-0">
            <FileText size={17} className="text-red-600" />
          </div>
          <div className="flex-1 min-w-0">
            <h3 className="text-sm font-semibold truncate">{doc.title}</h3>
            {subtitle && <p className="mt-0.5 truncate text-[0.6875rem] text-muted-foreground">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-colors max-lg:-my-2 max-lg:-mr-3 max-lg:flex max-lg:size-11 max-lg:items-center max-lg:justify-center"
            aria-label="Close preview"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto">
          {isProcessing ? (
            <div className="flex flex-col items-center justify-center py-20 text-center">
              <Loader2 size={28} className="animate-spin text-primary mb-3" />
              <p className="text-sm font-medium">Processing document…</p>
              <p className="text-xs text-muted-foreground mt-1">AI is extracting text. Check back shortly.</p>
            </div>
          ) : (
            <div className={'grid divide-y divide-border/40' + (showPane && !paneHidden ? ' sm:grid-cols-2 sm:divide-y-0 sm:divide-x' : '')}>
              {/* Preview pane */}
              {showPane && <div className="p-4" hidden={paneHidden}>
                {doc.image_url ? (
                  isPdf ? (
                    <div className="h-56 rounded-lg bg-muted/50 flex items-center justify-center text-sm text-muted-foreground">
                      <FileText size={32} className="mr-2 opacity-40" />
                      PDF document
                    </div>
                  ) : failed ? (
                    <div role="alert" className="flex h-56 flex-col items-center justify-center gap-3 rounded-lg bg-muted/50 p-4 text-center">
                      <p className="text-sm font-medium">{ORIGINAL_FAILED}</p>
                      <Button variant="outline" size="sm" className="pointer-coarse:min-h-11" onClick={retry}>Try again</Button>
                    </div>
                  ) : url && (
                    <img
                      src={url}
                      alt={doc.title}
                      className="w-full rounded-lg object-contain max-h-56 bg-muted/30"
                      onLoad={() => { setImage('loaded'); clear('original-' + doc.id) }}
                      onError={() => setImage('broken')}
                    />
                  )
                ) : (
                  <div className="h-40 rounded-lg bg-muted/50 flex items-center justify-center">
                    <FileText size={32} className="text-muted-foreground" />
                  </div>
                )}
              </div>}

              {/* Text/metadata pane */}
              <div className="p-4 space-y-4">
                <dl className="grid grid-cols-[6rem_1fr] narrow:grid-cols-1 gap-x-4 gap-y-2 text-sm">
                  {doc.brand && (
                    <>
                      <dt className="text-muted-foreground text-xs">Brand</dt>
                      <dd className="text-xs font-medium truncate">{doc.brand}</dd>
                    </>
                  )}
                  {doc.document_type && (
                    <>
                      <dt className="text-muted-foreground text-xs">Type</dt>
                      <dd className="text-xs font-medium truncate">{doc.document_type}</dd>
                    </>
                  )}
                  <dt className="text-muted-foreground text-xs">Size</dt>
                  <dd className="text-xs font-medium">{doc.file_size ? `${(doc.file_size / 1024).toFixed(0)} KB` : '—'}</dd>
                  <dt className="text-muted-foreground text-xs">Uploaded</dt>
                  <dd className="text-xs font-medium">{parseTimestamp(doc.created_at).toLocaleDateString('en-IE', { day: 'numeric', month: 'short', year: 'numeric' })}</dd>
                </dl>

                {isGeneratedSummary(doc.summary) && summaryOverview(doc.summary) !== null && (
                  <div>
                    <p className="text-[0.625rem] text-muted-foreground uppercase tracking-wider font-medium mb-1.5">Summary</p>
                    <p className="text-[0.75rem] text-foreground/80 leading-relaxed line-clamp-4">{summaryOverview(doc.summary)}</p>
                  </div>
                )}

                {!isGeneratedSummary(doc.summary) && doc.raw_text && !hasNoText(doc) && (
                  <div>
                    <p className="text-[0.625rem] text-muted-foreground uppercase tracking-wider font-medium mb-1.5">Extracted text</p>
                    <p className="text-[0.75rem] text-foreground/70 leading-relaxed line-clamp-5 font-mono">{doc.raw_text.slice(0, 300)}{doc.raw_text.length > 300 ? '…' : ''}</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-4 border-t border-border/40 flex flex-wrap gap-2 justify-end shrink-0 bg-muted/10">
          <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
          <Button
            size="sm"
            className="bg-primary border-0 text-primary-foreground shadow-sm"
            onClick={() => onOpen(`/app/documents/${doc.id}`)}
          >
            <ExternalLink size={13} className="mr-1.5" /> Open full view
          </Button>
        </div>
    </>
  )
}
