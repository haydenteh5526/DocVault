import type { Document, DocumentStatusInfo, StatusTone } from '@/lib/api'
import { Badge } from './ui/badge'

/** A document whose file was read and held no text. It can be viewed and downloaded, but not searched. */
export const NO_TEXT = 'No text found'
export function hasNoText(doc: Document): boolean {
  return doc.processing_status === 'complete' && doc.has_text === false
}

/**
 * A document's status as the overview gives it. Reading and failed come from the list itself,
 * so a new upload shows "Reading the text" before the overview refreshes.
 */
function statusOf(doc: Document, status?: DocumentStatusInfo): { label: string; tone: StatusTone } {
  if (doc.processing_status === 'failed') return { label: 'Could not read this file', tone: 'danger' }
  if (doc.processing_status && doc.processing_status !== 'complete') return { label: 'Reading the text', tone: 'neutral' }
  if (!status) return { label: 'Checking status', tone: 'neutral' }
  return { label: status.label, tone: status.tone }
}

/** The text DocumentStatus shows, so the list and its filters cannot drift apart. */
export function statusLabel(doc: Document, status?: DocumentStatusInfo): string {
  return statusOf(doc, status).label
}

export function DocumentStatus({ doc, status }: {doc: Document; status?: DocumentStatusInfo}) {
  const { label, tone } = statusOf(doc, status)
  if (!['attention', 'caution', 'danger'].includes(tone)) return <span className="text-sm text-muted-foreground">{label}</span>
  return <Badge variant={tone === 'danger' ? 'destructive' : 'attention'} className="whitespace-nowrap narrow:whitespace-normal">{label}</Badge>
}
