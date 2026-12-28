import { Upload } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { Overview } from '@/lib/api'
import { attentionStatusText, ledState, markState, type LedState } from '@/lib/attention'
import { DESKTOP, useMediaQuery } from '@/lib/useMediaQuery'
import { greeting, vaultBrief } from '@/lib/vaultBrief'
import { Skeleton } from '@/components/ui/skeleton'
import { DocBotMark } from '../DocBotMark'
import { StatusLed } from '../vault/StatusLed'

const LEDGER_TOKEN = /(€\d[\d.,]*|\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b|\b\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)(?: \d{4})?\b)/g
const ledgerLine = (text: string) => text.split(LEDGER_TOKEN).map((part, i) => (i % 2 === 1 ? <span key={i} className="vault-ledger whitespace-nowrap">{part}</span> : part))

export function AgentHeader({ overview, isPending, isError, onRetry, name, now }: {
  overview: Overview | undefined
  isPending: boolean
  isError: boolean
  onRetry: () => void
  name?: string | null
  now?: Date
}) {
  const desktop = useMediaQuery(DESKTOP)
  const today = now ?? new Date()
  const led: LedState = overview ? ledState(overview) : 'empty'
  const isEmpty = Boolean(overview && overview.counts.total === 0)
  const showError = !overview && isError
  const showLoading = !overview && isPending
  const pill = attentionStatusText(overview, { isPending: showLoading, isError: showError })
  const brief = overview && !isEmpty ? vaultBrief(overview, today) : null

  return (
    <header className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <DocBotMark variant="head" size={28} state={overview ? markState(led) : 'idle'} />
          <span className="inline-flex h-6 narrow:h-auto narrow:min-h-6 narrow:rounded-2xl max-w-full items-center gap-2 rounded-full border border-[var(--vault-hairline)] px-2.5">
            <StatusLed state={led} />
            <span className="truncate text-[0.6875rem] font-bold uppercase tracking-[.24em] text-[var(--vault-ink-2)]">{pill}</span>
          </span>
        </div>
        {desktop && !isEmpty && (
          <Link to="/app/upload" className="vault-key press inline-flex shrink-0 items-center gap-2 rounded-md px-3.5 py-2 text-sm font-semibold">
            <Upload size={15} aria-hidden="true" />Upload
          </Link>
        )}
      </div>

      <div>
        <h1 className="break-words [overflow-wrap:anywhere] text-[1.625rem] font-semibold leading-tight tracking-[-0.025em] text-[var(--vault-ink)] lg:text-[1.875rem]">{greeting(today, name)}</h1>
        {!isEmpty && (
          <div className="mt-2 min-h-[52px]">
            {showError ? (
              <div role="alert" className="flex flex-wrap items-center gap-3 text-[0.9375rem] text-[var(--vault-ink-2)]">
                <p>Could not load your overview.</p>
                <button type="button" onClick={onRetry} className="press rounded-md border border-[var(--vault-hairline)] px-3 py-1.5 text-sm font-medium text-[var(--vault-ink)] hover:border-[var(--vault-well-edge-focus)]">Try again</button>
              </div>
            ) : showLoading ? (
              <div role="status" aria-busy="true" aria-label="Loading overview" className="space-y-3 py-1.5">
                <Skeleton className="h-3 w-72 max-w-full" />
                <Skeleton className="h-3 w-52 max-w-[75%]" />
              </div>
            ) : brief && (
              <div className="vault-brief-enter break-words [overflow-wrap:anywhere] space-y-0.5 text-[0.9375rem] leading-relaxed text-[var(--vault-ink-2)]">
                <p>{ledgerLine(brief.line1)}</p>
                {brief.line2 && <p>{ledgerLine(brief.line2)}</p>}
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  )
}
