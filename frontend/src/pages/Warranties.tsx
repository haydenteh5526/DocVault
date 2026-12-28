import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ShieldCheck, AlertTriangle, Calendar, CheckCircle2, ChevronRight, CalendarPlus } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { QueryError } from '@/components/QueryError'
import { formatBillDate } from '@/components/BillReview'
import { getWarranties } from '@/lib/api'
import { warrantyState, daysUntil } from '@/lib/format'
import { downloadICS } from '@/lib/ics'
import { Skeleton } from '@/components/ui/skeleton'
import { useEntrance } from '@/lib/useEntrance'

export default function Warranties() {
  const { data: warranties = [], isLoading: loading, isError, refetch } = useQuery({
    queryKey: ['warranties'],
    queryFn: getWarranties,
  })
  const enter = useEntrance(loading || isError ? undefined : warranties.map(w => w.id))

  function statusFor(expiry: string | null): { label: string; color: string; icon: React.ReactNode; bg: string } {
    const days = daysUntil(expiry)
    const state = warrantyState(days)
    if (state === 'none') return { label: 'No expiry set', color: 'text-muted-foreground', bg: 'bg-muted/50 border-border/50', icon: <Calendar size={13} /> }
    if (state === 'expired') return { label: 'Expired', color: 'text-destructive', bg: 'bg-destructive/10 border-destructive/20', icon: <AlertTriangle size={13} /> }
    if (state === 'expiring') return { label: days === 0 ? 'Expires today' : days === 1 ? 'Expires in 1 day' : `Expires in ${days} days`, color: 'text-attention', bg: 'bg-amber-50 border-amber-200/60 dark:bg-amber-950/30 dark:border-amber-900/40', icon: <AlertTriangle size={13} /> }
    return { label: `Active (${days}d)`, color: 'text-success', bg: 'bg-emerald-50 border-emerald-200/60 dark:bg-emerald-950/30 dark:border-emerald-900/40', icon: <CheckCircle2 size={13} /> }
  }

  return (
    <div className="p-4 narrow:px-[16px] sm:p-8 max-w-4xl mx-auto h-full overflow-y-auto">
      {/* Header */}
      <div className="mb-8">
        {/* While loading, phones hold the calendar button's row open, so the list does not drop when it arrives. */}
        <div className={'flex items-center gap-3 mb-2' + (loading ? ' max-lg:min-h-11' : '')}>
          <div className="w-10 h-10 rounded-xl bg-primary flex items-center justify-center shadow-lg shadow-amber-500/20 max-lg:hidden">
            <ShieldCheck className="h-5 w-5 text-primary-foreground" />
          </div>
          {/* The one h1; on a phone the top bar shows the title (plan PR 7, Task 5). */}
          <h1 className="text-2xl font-semibold tracking-tight text-foreground/90 max-lg:sr-only">Warranties</h1>
          {warranties.some(w => w.expiry_date) && (
            <Button
              variant="outline"
              size="sm"
              className="ml-auto h-8 text-xs gap-1.5 rounded-full"
              onClick={() => downloadICS(
                'docvault-warranties.ics',
                warranties
                  .filter(w => w.expiry_date)
                  .map(w => ({ id: w.id, title: w.document_title, expiry: w.expiry_date!, notes: w.notes })),
              )}
            >
              <CalendarPlus size={14} /> Add all to calendar
            </Button>
          )}
        </div>
        <p className="text-muted-foreground text-sm mt-1.5 font-medium lg:ml-13">Track warranty expiry across your documents automatically.</p>
      </div>

      {isError ? (
        <QueryError message="Couldn't load your warranties." onRetry={() => refetch()} />
      ) : loading ? (
        <div role="status" className="grid gap-3">
          <span className="sr-only">Loading warranties…</span>
          {[...Array(4)].map((_, i) => (
            // Shaped like the loaded rows, which wrap the status under the title on phones.
            <div key={i} className="flex flex-wrap items-center gap-3 border-b bg-card p-3">
              <Skeleton className="size-12 rounded-xl" />
              <div className="flex-1 min-w-0 space-y-2 max-sm:basis-[calc(100%-3.75rem)]"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-3 w-1/3" /></div>
              <Skeleton className="h-8 w-24 rounded-full max-lg:my-1.5 min-[360px]:max-sm:ml-15" />
            </div>
          ))}
        </div>
      ) : warranties.length === 0 ? (
        <div className="" style={{ animationDelay: '100ms', animationFillMode: 'both' }}>
          <Card className="border-dashed border-2 border-border/50 bg-transparent shadow-none">
            <CardContent className="flex flex-col items-center justify-center py-24 text-center">
              <h3 className="font-bold text-xl tracking-tight text-foreground">No warranties tracked</h3>
              <p className="text-sm text-muted-foreground mt-2 max-w-sm leading-relaxed">
                Upload a receipt or warranty card and our AI will automatically detect and track the expiry dates for you.
              </p>
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="grid gap-3">
          {warranties.map(w => {
            const status = statusFor(w.expiry_date)
            const entering = enter(w.id)
            return (
              <Card
                key={w.id}
                className={'min-w-0 rounded-none border-0 border-b shadow-none ' + (entering.className ?? '')}
                style={entering.style}
              >

                
                <CardContent className="flex flex-wrap items-center gap-3 p-3 narrow:px-2">
                  <div className={`w-12 h-12 narrow:hidden rounded-xl border flex items-center justify-center shrink-0 transition-colors ${status.bg} ${status.color}`}>
                    <ShieldCheck size={20} />
                  </div>
                  
                  {/* On phones the title takes the row and the status wraps under it (PR 7b proof). The 3.75rem here and ml-15 on the
                      status row are the 48 px icon plus the 12 px gap, so the status lines up under the title. */}
                  <div className="flex-1 min-w-0 max-sm:basis-[calc(100%-3.75rem)] narrow:basis-full">
                    <Link to={'/app/documents/' + w.document_id} className="block truncate font-semibold hover:underline max-lg:min-h-[44px] max-lg:content-center">{w.document_title}</Link>
                    <div className="flex min-w-0 items-center gap-2 mt-1 max-sm:flex-wrap max-sm:gap-y-0.5">
                      <p className="text-sm text-muted-foreground">
                        {w.expiry_date ? `Expires ${formatBillDate(w.expiry_date)}` : 'No expiry date detected'}
                      </p>
                      {w.notes && (
                        <>
                          <span className="w-1 h-1 rounded-full bg-border max-sm:hidden" />
                          {/* On phones the note takes its own line, so it is never cut off (design review round 4). */}
                          <p className="text-xs text-muted-foreground sm:truncate max-sm:basis-full">{w.notes}</p>
                        </>
                      )}
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-4 shrink-0 min-[360px]:max-sm:ml-15 narrow:ml-0 max-sm:min-w-0 max-sm:flex-1 max-sm:shrink max-sm:gap-3">
                    {w.expiry_date && (
                      <button
                        onClick={(e) => { e.stopPropagation(); downloadICS(`warranty-${w.document_title}.ics`, [{ id: w.id, title: w.document_title, expiry: w.expiry_date!, notes: w.notes }]) }}
                        className="p-2 rounded-lg text-muted-foreground hover:text-attention hover:bg-amber-500/10 transition-colors"
                        aria-label="Add warranty expiry to calendar"
                        title="Add to calendar"
                      >
                        <CalendarPlus size={16} />
                      </button>
                    )}
                    <div className={`inline-flex items-center gap-1.5 whitespace-nowrap narrow:whitespace-normal narrow:rounded-2xl rounded-full px-3 py-1 text-xs font-semibold border ${status.bg} ${status.color}`}>
                      {status.icon} {status.label}
                    </div>
                    <ChevronRight size={18} className="shrink-0 text-muted-foreground group-hover:text-amber-500/60 transition-colors max-sm:ml-auto" />
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
