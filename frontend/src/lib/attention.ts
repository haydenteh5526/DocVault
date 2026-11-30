import type { AttentionItem, Overview } from './api'
import { formatBillDate } from '@/components/BillReview'

/** Every visible string derived from attention lives here, so DocBot, Documents and the bell print the same words. */

export function attentionStatusText(overview: Overview | undefined, { isPending, isError }: { isPending: boolean; isError: boolean }): string {
  if (overview) {
    const n = overview.attention_count
    if (n === 0) return 'All caught up'
    return n === 1 ? '1 item needs you' : `${n} items need you`
  }
  if (isError) return 'Status unavailable'
  if (isPending) return 'Checking…'
  return 'Status unavailable'
}

export function attentionReasonText(item: AttentionItem): string {
  switch (item.kind) {
    case 'bill_unconfirmed': return 'Needs confirming'
    case 'reminder_pending': return 'Reminder awaiting approval'
    case 'split_stale': return 'Split out of date'
    case 'processing_failed': return 'Could not read this file'
    case 'warranty_ending': return item.date ? 'Warranty ends ' + formatBillDate(item.date) : 'Warranty ending'
  }
}

export function attentionTarget(item: AttentionItem): string {
  const url = '/app/documents/' + item.document_id
  switch (item.kind) {
    case 'bill_unconfirmed': return url + '#bill-review-heading'
    case 'reminder_pending': return url + '#bill-reminder-heading'
    case 'split_stale': return url + '#bill-split-heading'
    default: return url
  }
}
