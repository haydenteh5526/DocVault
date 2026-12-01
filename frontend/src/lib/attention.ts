import type { AttentionItem, Overview } from './api'
import { formatBillDate } from '@/components/BillReview'

/** Every visible string derived from attention lives here, so DocBot, Documents and the bell print the same words. */

export function attentionStatusText(overview: Overview | undefined, { isPending, isError }: { isPending: boolean; isError: boolean }): string {
  if (overview) return ledLabel(overview)
  if (isError) return 'Status unavailable'
  if (isPending) return 'Checking…'
  return 'Status unavailable'
}

export type LedState = 'attention' | 'processing' | 'clear' | 'empty'

/** The vault's one state, in precedence order: empty, then attention > processing > clear. */
export function ledState(overview: Overview): LedState {
  if (!overview.counts.total) return 'empty'
  if (overview.attention_count > 0) return 'attention'
  if (overview.processing > 0) return 'processing'
  return 'clear'
}

/** The mascot's face for each LED state (Revision 3). "done" stays on the landing page. */
export function markState(state: LedState): 'needs-approval' | 'working' | 'idle' {
  if (state === 'attention') return 'needs-approval'
  if (state === 'processing') return 'working'
  return 'idle'
}

/** "1 needs your yes" / "{n} need your yes": the pill, the menu and the bell share it. */
export function needYourYes(n: number): string {
  return n === 1 ? '1 needs your yes' : `${n} need your yes`
}

/** The LED pill's words, in sentence case (CSS uppercases them on screen). */
export function ledLabel(overview: Overview): string {
  switch (ledState(overview)) {
    case 'empty': return 'Vault empty'
    case 'attention': return needYourYes(overview.attention_count)
    case 'processing': return overview.processing === 1 ? 'Reading 1 document' : `Reading ${overview.processing} documents`
    case 'clear': return 'All caught up'
  }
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
