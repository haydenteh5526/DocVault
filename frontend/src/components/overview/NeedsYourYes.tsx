import { irishToday } from '@/lib/dates'
import { Fragment, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { refreshAfterRetry, refreshDocuments } from '@/lib/refreshDocuments'
import { ApiError, checkBillsNow, RETRY_FAILED_MESSAGE, retryDocumentProcessing, type AttentionItem, type DocumentStatusInfo } from '@/lib/api'
import { ASSISTANT_NAME } from '@/lib/assistant'
import { useEntrance } from '@/lib/useEntrance'
import { fmtDayMonth, fmtFullDate } from '@/lib/vaultBrief'
import { usePageSession } from '@/lib/session'
import { useToast } from '@/components/Toast'
import { Skeleton } from '@/components/ui/skeleton'
import { StatusLed } from '../vault/StatusLed'

const ACTION = 'press inline-flex min-h-11 w-full shrink-0 items-center justify-center whitespace-nowrap narrow:whitespace-normal narrow:text-center rounded-[6px] border border-[var(--vault-hairline)] px-4 py-2 text-sm font-medium text-[var(--vault-ink)] hover:border-[var(--vault-well-edge-focus)] lg:w-auto'
const stripKey = (item: AttentionItem) => `${item.kind}-${item.document_id}-${item.proposal_id ?? ''}`
const ledger = (text: string) => <span className="vault-ledger whitespace-nowrap">{text}</span>

const checkMessage = (n: number) =>
  n === 0 ? `${ASSISTANT_NAME} checked your bills: no new reminders.` : `${ASSISTANT_NAME} checked your bills: ${n} ${n === 1 ? 'reminder' : 'reminders'} proposed.`

function duePhrase(amount: string | null, date: string | null): ReactNode {
  if (amount && date) return <span className="whitespace-nowrap">{ledger(`€${amount}`)} due{'\u00A0'}{ledger(fmtDayMonth(date))}</span>
  if (amount) return ledger(`€${amount}`)
  return date ? <span className="whitespace-nowrap">due{'\u00A0'}{ledger(fmtDayMonth(date))}</span> : null
}

function joinParts(parts: ReactNode[]): ReactNode {
  return parts.filter(Boolean).map((part, i) => <Fragment key={i}>{i > 0 && ' · '}{part}</Fragment>)
}

function summaryOf(item: AttentionItem, statuses?: Record<string, DocumentStatusInfo>): ReactNode {
  const title = <span className="font-medium text-[var(--vault-ink)]">{item.title}</span>
  switch (item.kind) {
    case 'bill_unconfirmed': return joinParts([title, duePhrase(item.amount_due, item.date)])
    case 'reminder_pending':
      return joinParts([
        title,
        item.date ? <span className="whitespace-nowrap">remind{'\u00A0'}{ledger(fmtDayMonth(item.date))}</span> : null,
        item.date && item.date < irishToday() ? <span className="text-attention">date has passed</span> : null,
        duePhrase(item.amount_due, statuses?.[item.document_id]?.bill?.due_date ?? null),
      ])
    case 'split_stale': return joinParts([title, item.amount_due ? ledger(`€${item.amount_due}`) : null, 'the bill changed after the split'])
    case 'processing_failed': return joinParts([title, 'could not be read'])
    case 'warranty_ending':
      return joinParts([title, item.date ? <span className="whitespace-nowrap">warranty ends{'\u00A0'}{ledger(fmtFullDate(item.date))}</span> : 'warranty ending'])
  }
}

export function NeedsYourYes({ items, statuses, isPending, isError, onAnnounce }: {
  items?: AttentionItem[]
  statuses?: Record<string, DocumentStatusInfo>
  isPending?: boolean
  isError?: boolean
  onAnnounce?: (msg: string) => void
}) {
  const session = usePageSession()
  const [checking, setChecking] = useState(false)
  const [retrying, setRetrying] = useState<Set<string>>(() => new Set())
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const enter = useEntrance(items ? items.map(stripKey) : undefined)

  if (!items && isError) return null

  async function checkNow() {
    if (checking) return
    setChecking(true)
    onAnnounce?.('')
    let message: string
    try {
      const { proposed } = await checkBillsNow()
      if (!session.isCurrent()) return
      message = checkMessage(proposed.length)
      // Announced by the page's own status line.
      toast(message, 'success', { announce: false })
    } catch (failure) {
      if (!session.isCurrent()) return
      message = failure instanceof ApiError && failure.status === 409 ? failure.message
        : failure instanceof ApiError && failure.status === 429 ? `${ASSISTANT_NAME} has checked several times this hour. Try again later.`
          : `${ASSISTANT_NAME} could not check your bills. Try again.`
      // Announced by the page's own status line.
      toast(message, 'error', { announce: false })
    }
    onAnnounce?.(message)
    await Promise.all([
      refreshDocuments(queryClient),
      queryClient.invalidateQueries({ queryKey: ['overview'] }),
      queryClient.invalidateQueries({ queryKey: ['document'] }),
    ])
    setChecking(false)
  }

  async function retryFailed(item: AttentionItem) {
    if (retrying.has(item.document_id)) return
    setRetrying(prev => new Set(prev).add(item.document_id))
    onAnnounce?.('')
    try {
      await retryDocumentProcessing(item.document_id)
      await refreshAfterRetry(queryClient, item.document_id)
      onAnnounce?.(`Reading ${item.title} again.`)
    } catch (error) {
      const message = error instanceof ApiError ? error.message : RETRY_FAILED_MESSAGE
      // Announced by the page's own status line.
      toast(message, 'error', { announce: false })
      onAnnounce?.(message)
      if (error instanceof ApiError && error.status === 409) {
        await refreshAfterRetry(queryClient, item.document_id)
      }
    } finally {
      setRetrying(prev => { const next = new Set(prev); next.delete(item.document_id); return next })
    }
  }

  function actionOf(item: AttentionItem) {
    const id = item.document_id
    switch (item.kind) {
      case 'bill_unconfirmed': return <Link to={`/app/documents/${id}?tab=info#bill-review-heading`} state={{ from: 'overview' }} className={ACTION}>Confirm bill</Link>
      // The Overview never approves a reminder; this opens the document's Reminder panel.
      case 'reminder_pending': return <Link to={`/app/documents/${id}?tab=info#bill-reminder-heading`} state={{ from: 'overview' }} className={ACTION}>Approve reminder</Link>
      case 'split_stale': return <Link to={`/app/documents/${id}#bill-split-heading`} state={{ from: 'overview' }} className={ACTION}>Update split</Link>
      case 'processing_failed': {
        const busy = retrying.has(id)
        return (
          <button type="button" aria-label={`Try again: ${item.title}`} disabled={busy}
            onClick={() => void retryFailed(item)} className={`${ACTION} disabled:opacity-50`}>
            {busy ? 'Reading again…' : 'Try again'}
          </button>
        )
      }
      case 'warranty_ending': return <Link to={`/app/documents/${id}`} state={{ from: 'overview' }} className={ACTION}>View document</Link>
    }
  }

  return (
    <section aria-labelledby="needs-your-yes-heading" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="needs-your-yes-heading" className="text-base font-semibold tracking-[-0.01em] text-[var(--vault-ink)]">Needs your yes</h2>
        <button type="button" onClick={() => void checkNow()} disabled={checking} className="press -mr-2 inline-flex min-h-11 shrink-0 items-center rounded-md px-2 text-sm font-medium text-[var(--vault-ink-2)] hover:text-[var(--vault-ink)] disabled:opacity-50 lg:min-h-8">Check now</button>
      </div>
      {!items && isPending ? (
        <div role="status" aria-busy="true" aria-label="Loading approvals" className="space-y-3">
          {[0, 1].map(i => (
            <div key={i} className="vault-well flex min-h-[72px] flex-col justify-center gap-3 px-4 py-3.5 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
              <div className="min-w-0 flex-1 space-y-3 lg:space-y-2.5">
                <Skeleton className={i === 0 ? 'h-3.5 w-3/4 max-w-sm' : 'h-3.5 w-2/3 max-w-xs'} />
                <Skeleton className="h-3.5 w-2/5 lg:hidden" />
                <Skeleton className={i === 0 ? 'h-3 w-1/2 max-w-xs' : 'h-3 w-2/5 max-w-[14rem]'} />
              </div>
              <Skeleton className="h-11 w-full rounded-[6px] lg:w-28" />
            </div>
          ))}
        </div>
      ) : items && items.length > 0 ? (
        <ul className="space-y-3">
          {items.map(item => {
            const key = stripKey(item)
            const entrance = enter(key)
            return (
              <li key={key} style={entrance.style} className={`vault-well flex flex-col gap-3 px-4 py-3.5 lg:flex-row lg:items-center lg:justify-between lg:gap-4 ${entrance.className ?? ''}`}>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="break-words [overflow-wrap:anywhere] text-[0.9375rem] font-normal leading-snug text-[var(--vault-ink-2)]">{summaryOf(item, statuses)}</p>
                  {item.source && <p className="vault-ledger truncate text-[var(--vault-muted)]" title={`L${item.source.line} ${item.source.text}`}>L{item.source.line} {item.source.text}</p>}
                </div>
                {actionOf(item)}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="flex items-center gap-2 text-[0.9375rem] text-[var(--vault-ink-2)]"><StatusLed state="clear" />Nothing needs your yes.</p>
      )}
    </section>
  )
}
