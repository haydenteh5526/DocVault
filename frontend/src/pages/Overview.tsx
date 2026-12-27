import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getProfile } from '@/lib/api'
import { useOverview } from '@/lib/useOverview'
import { AgentHeader } from '@/components/overview/AgentHeader'
import { CommandBar } from '@/components/overview/CommandBar'
import { EmptyVault } from '@/components/overview/EmptyVault'
import { NeedsYourYes } from '@/components/overview/NeedsYourYes'
import { ComingUp } from '@/components/overview/ComingUp'
import { RecentActivity } from '@/components/overview/RecentActivity'
import { VaultIndex } from '@/components/overview/VaultIndex'
import { Skeleton } from '@/components/ui/skeleton'
import { usePhone } from '@/lib/useMediaQuery'
import '@/components/vault/vault.css'

function Section({ title, children, loadingClass = '' }: { title: string; children: ReactNode; loadingClass?: string }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="flex min-h-8 items-center text-base font-semibold tracking-[-0.01em]">{title}</h2>
      {children ?? (
        <div aria-busy="true" className={`space-y-5 py-2.5 ${loadingClass}`}>
          <Skeleton className="h-3 w-5/6" />
          <Skeleton className="h-3 w-2/3" />
          <Skeleton className="h-3 w-3/4" />
        </div>
      )}
    </section>
  )
}

export default function Overview() {
  const query = useOverview()
  const phone = usePhone()
  const canvas = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const page = canvas.current
    const stack = document.querySelector<HTMLElement>('.toast-stack')
    if (!phone || !page || !stack || typeof ResizeObserver === 'undefined') return
    // The menu already has space reserved. Allow for wrapping messages and stacked toasts too, unless they are at the top.
    const observer = new ResizeObserver(([entry]) => {
      page.style.paddingBottom = entry.contentRect.height && stack.dataset.place !== 'top' ? `${entry.contentRect.height + 12}px` : ''
    })
    observer.observe(stack)
    return () => { observer.disconnect(); page.style.paddingBottom = '' }
  }, [phone])
  const profile = useQuery({ queryKey: ['profile'], queryFn: getProfile })
  const overview = query.data
  const isEmpty = Boolean(overview && overview.counts.total === 0)
  const isCalm = Boolean(overview && overview.counts.total > 0 && overview.attention.length === 0 && overview.upcoming.length === 0)
  const showError = !overview && query.isError
  const [announcement, setAnnouncement] = useState('')
  const lastMsg = useRef('')
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const announce = useCallback((msg: string) => {
    clearTimeout(timer.current)
    if (!msg || lastMsg.current === msg) {
      lastMsg.current = ''
      setAnnouncement('')
      if (msg) timer.current = setTimeout(() => { lastMsg.current = msg; setAnnouncement(msg) }, 0)
      return
    }
    lastMsg.current = msg
    setAnnouncement(msg)
  }, [])

  return (
    <div ref={canvas} className="vault-canvas h-full overflow-y-auto">
      <p className="sr-only" aria-live="polite">{announcement}</p>
      <div className="overview-page mx-auto max-w-[72rem] max-lg:max-w-[1152px] space-y-6 px-4 pt-5 pb-4 lg:space-y-8 lg:px-10 lg:pt-10 lg:pb-10">
        <AgentHeader overview={overview} isPending={query.isPending} isError={query.isError} onRetry={() => void query.refetch()} name={profile.data?.display_name} />
        {isEmpty ? <EmptyVault onAnnounce={announce} /> : (
          <>
            <CommandBar calm={isCalm} suggestions={overview?.suggestions} />
            {!showError && (
              <div className="grid gap-6 lg:gap-8 xl:grid-cols-12">
                <div className="min-w-0 space-y-6 lg:space-y-8 xl:col-span-8">
                  <NeedsYourYes items={overview?.attention} statuses={overview?.statuses} isPending={!overview && query.isPending} onAnnounce={announce} />
                  <Section title="Coming up">
                    {overview && <ComingUp items={overview.upcoming} next={overview.next_after_window} />}
                  </Section>
                </div>
                <div className="min-w-0 space-y-6 lg:space-y-8 xl:col-span-4">
                  {/* Reserve three 32 px chips, two 8 px gaps and the footer while the count is unknown. */}
                  <Section title="Recent activity" loadingClass="lg:min-h-[156px] lg:space-y-7">
                    {overview && <RecentActivity items={overview.recent} />}
                  </Section>
                  {!phone && <Section title="Vault index">{overview && <VaultIndex counts={overview.counts} />}</Section>}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
