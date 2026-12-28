import { Link } from 'react-router-dom'
import type { UpcomingItem } from '@/lib/api'
import { useEntrance } from '@/lib/useEntrance'
import { fmtFullDate, fmtWeekdayDate, ledgerWeek } from '@/lib/vaultBrief'

const details = { bill_due: 'Due', renewal: 'Renewal', contract_end: 'Term ends', warranty_end: 'Warranty ends' }
const rowKey = (item: UpcomingItem) => `${item.document_id}-${item.kind}`

function LedgerRow({ item }: { item: UpcomingItem }) {
  const saved = item.kind === 'warranty_end'
  const confirmed = item.kind === 'bill_due' && item.confirmed
  const source = !saved && !confirmed && item.source
  return (
    <Link to={`/app/documents/${item.document_id}`} state={{ from: 'overview' }}
      className="press group grid grid-cols-[5.75rem_minmax(0,1fr)] narrow:grid-cols-1 rounded-md">
      <time dateTime={item.date} className="vault-ledger whitespace-nowrap pt-3 leading-6">{fmtWeekdayDate(item.date)}</time>
      <div className="relative grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-y-1 border-l border-[var(--vault-hairline)] py-3 pl-4">
        <span aria-hidden className="absolute top-[1.34375rem] -left-[3px] size-[5px] rounded-full bg-[var(--vault-muted)] group-hover:bg-[var(--vault-ink)]" />
        <span className="text-[0.9375rem] font-medium leading-6 [overflow-wrap:anywhere] group-hover:underline group-hover:underline-offset-4 max-sm:col-span-full">{item.title}</span>
        {item.amount_due && <span className="vault-ledger col-start-2 row-start-2 pl-2 sm:row-start-1">€{item.amount_due}</span>}
        <div className="col-start-1 row-start-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] text-[var(--vault-ink-2)]">
          {details[item.kind]}
          <span className={`shrink-0 rounded-full border border-[var(--vault-hairline)] px-2 text-[0.6875rem] font-medium uppercase leading-[1.125rem] tracking-[.06em] whitespace-nowrap ${confirmed ? 'text-[var(--vault-confirmed)]' : ''}`}>
            {saved ? 'Saved' : confirmed ? 'Confirmed' : 'From document'}
          </span>
        </div>
        {source && <p className="vault-ledger col-span-full text-balance text-[var(--vault-muted)] [overflow-wrap:anywhere]">L{source.line} {source.text}</p>}
      </div>
    </Link>
  )
}

export function ComingUp({ items, next }: { items: UpcomingItem[]; next: UpcomingItem | null }) {
  const enter = useEntrance(items.map(rowKey))
  if (!items.length) return (
    <div className="space-y-2 text-[0.9375rem] text-[var(--vault-ink-2)]">
      <p>No due dates, renewals or warranty ends in the next 60 days.</p>
      {next && (
        <Link to={`/app/documents/${next.document_id}`} state={{ from: 'overview' }}
          className="press block w-fit rounded-sm py-1 text-[var(--vault-ink)] underline underline-offset-4 [overflow-wrap:anywhere] max-lg:min-h-11">
          Next: {next.title} <span className="whitespace-nowrap">on <span className="vault-ledger">{fmtFullDate(next.date)}</span></span>
        </Link>
      )}
    </div>
  )

  const today = new Date()
  const groups: Record<string, UpcomingItem[]> = {}
  for (const item of items) {
    const week = ledgerWeek(item.date, today)
    groups[week] ??= []
    groups[week].push(item)
  }
  return (
    <div className="space-y-4">
      {Object.entries(groups).map(([label, rows]) => (
        <div key={label} className="space-y-2">
          <h3 className="text-sm font-medium text-[var(--vault-ink-2)]">{label}</h3>
          <ul aria-label={label}>
            {rows.map(item => <li key={rowKey(item)} {...enter(rowKey(item))}><LedgerRow item={item} /></li>)}
          </ul>
        </div>
      ))}
    </div>
  )
}
