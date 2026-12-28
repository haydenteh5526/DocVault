import { Link } from 'react-router-dom'
import type { RecentDocument, RecentOutcome } from '@/lib/api'
import { useEntrance } from '@/lib/useEntrance'
import { useReducedMotion } from '@/lib/useReducedMotion'

function dot(outcome: RecentOutcome, still: boolean) {
  switch (outcome) {
    case 'processing': return `bg-[var(--vault-led-blue)] ${still ? '' : 'vault-led-pulse'}`
    case 'failed': return 'bg-[var(--vault-led-failed)]'
    case 'due_date_flagged':
    case 'no_text': return 'bg-[var(--vault-led-amber)]'
    default: return 'bg-[var(--vault-led-emerald)]'
  }
}

export function RecentActivity({ items }: { items: RecentDocument[] }) {
  const enter = useEntrance(items.map(item => item.id))
  const still = useReducedMotion()
  return (
    <>
      <ul className="space-y-3 lg:space-y-2">
        {items.map(item => (
          <li key={item.id} {...enter(item.id)}>
            <Link to={`/app/documents/${item.id}`} state={{ from: 'overview' }}
              className="press flex h-8 narrow:h-auto narrow:min-h-8 narrow:flex-wrap narrow:rounded-2xl narrow:py-1 w-fit max-w-full items-center gap-2 rounded-full border border-[var(--vault-hairline)] px-3 text-[0.8125rem] hover:border-[var(--vault-well-edge-focus)]">
              <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${dot(item.outcome, still)}`} />
              <span className="truncate" title={item.title}>{item.title}</span>
              <span className="text-[var(--vault-muted)]">·</span>
              <span className="shrink-0 text-[var(--vault-ink-2)]">{item.outcome_label}</span>
            </Link>
          </li>
        ))}
      </ul>
      <Link to="/app/documents" className="press flex min-h-11 w-fit items-center rounded-sm text-sm font-medium text-[var(--vault-ink-2)] hover:underline hover:underline-offset-4 lg:min-h-8">All documents</Link>
    </>
  )
}
