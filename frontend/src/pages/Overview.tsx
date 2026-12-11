import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getProfile } from '@/lib/api'
import { useOverview } from '@/lib/useOverview'
import { AgentHeader } from '@/components/overview/AgentHeader'
import { CommandBar } from '@/components/overview/CommandBar'
import { EmptyVault } from '@/components/overview/EmptyVault'
import { NeedsYourYes } from '@/components/overview/NeedsYourYes'
import '@/components/vault/vault.css'

export default function Overview() {
  const query = useOverview()
  const profile = useQuery({ queryKey: ['profile'], queryFn: getProfile })
  const overview = query.data
  const isEmpty = Boolean(overview && overview.counts.total === 0)
  const isCalm = Boolean(overview && overview.counts.total > 0 && overview.attention.length === 0 && overview.upcoming.length === 0)
  const showError = !overview && query.isError
  const [announcement, setAnnouncement] = useState('')
  const announceRef = useRef('')
  const announceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(announceTimer.current), [])
  const announce = useCallback((msg: string) => {
    clearTimeout(announceTimer.current)
    if (!msg) {
      announceRef.current = ''
      setAnnouncement('')
      return
    }
    if (announceRef.current === msg) {
      announceRef.current = ''
      setAnnouncement('')
      announceTimer.current = setTimeout(() => {
        announceRef.current = msg
        setAnnouncement(msg)
      }, 0)
      return
    }
    announceRef.current = msg
    setAnnouncement(msg)
  }, [])

  return (
    <div className="vault-canvas h-full overflow-y-auto">
      <p className="sr-only" aria-live="polite">{announcement}</p>
      <div className="overview-page mx-auto max-w-[72rem] space-y-6 px-4 pt-5 pb-4 lg:space-y-8 lg:px-10 lg:pt-10 lg:pb-10">
        <AgentHeader overview={overview} isPending={query.isPending} isError={query.isError} onRetry={() => void query.refetch()} name={profile.data?.display_name} />
        {isEmpty ? (
          <EmptyVault onAnnounce={announce} />
        ) : (
          <>
            <CommandBar calm={isCalm} />
            {!showError && (
              <NeedsYourYes
                items={overview?.attention}
                statuses={overview?.statuses}
                isPending={!overview && query.isPending}
                isError={showError}
                onAnnounce={announce}
              />
            )}
          </>
        )}
      </div>
    </div>
  )
}
