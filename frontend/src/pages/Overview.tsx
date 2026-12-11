import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { getProfile } from '@/lib/api'
import { useOverview } from '@/lib/useOverview'
import { AgentHeader } from '@/components/overview/AgentHeader'
import { CommandBar } from '@/components/overview/CommandBar'
import '@/components/vault/vault.css'

export default function Overview() {
  const query = useOverview()
  const profile = useQuery({ queryKey: ['profile'], queryFn: getProfile })
  const overview = query.data
  const isEmpty = Boolean(overview && overview.counts.total === 0)

  return (
    <div className="vault-canvas h-full overflow-y-auto">
      <div className="overview-page mx-auto max-w-[72rem] space-y-6 px-4 pt-5 pb-4 lg:space-y-8 lg:px-10 lg:pt-10 lg:pb-10">
        <AgentHeader overview={overview} isPending={query.isPending} isError={query.isError} onRetry={() => void query.refetch()} name={profile.data?.display_name} />
        {isEmpty ? (
          <section className="space-y-4 border-t border-[var(--vault-hairline)] pt-6">
            <p className="text-[15px] text-[var(--vault-ink-2)]">Nothing in the vault yet.</p>
            <Link to="/app/upload" className="vault-key press inline-flex min-h-11 items-center justify-center rounded-md px-4 py-2.5 text-sm font-semibold">Upload your first document</Link>
          </section>
        ) : (
          <CommandBar />
        )}
      </div>
    </div>
  )
}
