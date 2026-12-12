import { Link } from 'react-router-dom'
import { KINDS } from '@/lib/api'

const labels: Record<string, string> = {
  Bill: 'Bills', Insurance: 'Insurance', Warranty: 'Warranties', Receipt: 'Receipts',
  Contract: 'Contracts', Manual: 'Manuals', Other: 'Other', total: 'All documents',
}

export function VaultIndex({ counts }: { counts: Record<string, number> }) {
  return (
    <ul className="divide-y divide-[var(--vault-hairline)] text-sm">
      {[...KINDS, 'total'].filter(kind => counts[kind] > 0).map(kind => (
        <li key={kind} className="text-[var(--vault-ink-2)] last:font-medium last:text-[var(--vault-ink)]">
          <Link to={kind === 'total' ? '/app/documents' : `/app/documents?type=${kind}`}
            className="press group flex min-h-10 items-center justify-between rounded-sm">
            <span className="group-hover:underline group-hover:underline-offset-4">{labels[kind]}</span>{' '}
            <span className="vault-ledger">{counts[kind]}</span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
