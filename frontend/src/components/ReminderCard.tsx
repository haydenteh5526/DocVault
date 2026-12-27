import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, buttonVariants } from '@/components/ui/button'
import { formatBillDate } from '@/components/BillReview'
import { DEFAULT_WHAT_HAPPENED, REASON, ReminderDetailsList, WHAT_HAPPENED } from '@/components/ReminderDetails'
import { StatusTag } from '@/components/StatusTag'
import { ApiError, approveReminder, cancelReminder, getDocument, type ReminderProposal } from '@/lib/api'
import { reloadDocument } from '@/lib/billConfirm'
import { storeReminderProposal } from '@/lib/billReminder'
import { cn } from '@/lib/utils'

type Decision = 'approve' | 'cancel'
type View = 'deleted' | 'checking' | 'unreadable' | 'blocked' | ReminderProposal['status']

/** Why the last decision did not go through. A refusal (409) also asks for the latest state. */
interface Problem {
  decision: Decision
  text: string
  refused: boolean
}

const TAGS = {
  pending: <StatusTag tone="attention">Requires approval</StatusTag>,
  saved: <StatusTag tone="positive">Saved</StatusTag>,
  cancelled: <StatusTag tone="neutral">Cancelled</StatusTag>,
  stale: <StatusTag tone="neutral">Out of date</StatusTag>,
}
const NOTHING_SENT = 'Nothing is sent to anyone. The reminder is saved in your account only.'
const TARGET = 'min-h-11 lg:min-h-8 pointer-coarse:min-h-11'

const isMissing = (error: unknown) => error instanceof ApiError && error.status === 404
/** The server never takes these back, so an older read cannot replace them. */
const isDecided = (proposal: ReminderProposal | undefined) => proposal?.status === 'saved' || proposal?.status === 'cancelled'

/**
 * A reminder proposal DocBot made, with its state as the server has it now. The owner can approve or cancel it here
 * only while the server says it is waiting, and approving sends back exactly the details on the card.
 */
export function ReminderCard({ documentId, title, proposal: made, onOpenDocument }: {
  documentId: string
  title: string
  /** The copy kept with the message. It is shown until the first read finishes, and never decided on. */
  proposal: ReminderProposal
  onOpenDocument: (documentId: string) => void
}) {
  const queryClient = useQueryClient()
  const queryKey = ['document', documentId]
  // The shared defaults trust a cached bill for 30 seconds, which would leave buttons on a proposal decided elsewhere.
  const query = useQuery({
    queryKey,
    queryFn: () => getDocument(documentId),
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
    retry: (failures, error) => !isMissing(error) && failures < 1,
  })
  // How the last finished read went. It keeps its value during the next one, so the card does not flicker on focus.
  const [lastRead, setLastRead] = useState<'none' | 'ok' | 'failed' | 'deleted'>('none')
  const outcome = query.fetchStatus !== 'idle' ? lastRead : !query.isError ? 'ok' : isMissing(query.error) ? 'deleted' : 'failed'
  if (outcome !== lastRead) setLastRead(outcome)

  const [result, setResult] = useState<ReminderProposal | null>(null)
  const [deleted, setDeleted] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  // A refusal whose follow-up read failed: how many times the bill had loaded by then. The next load lifts it.
  const [blockedAt, setBlockedAt] = useState<number | null>(null)
  const loads = () => queryClient.getQueryState(queryKey)?.dataUpdateCount ?? 0
  if (blockedAt !== null && query.fetchStatus === 'idle' && !query.isError && loads() > blockedAt) setBlockedAt(null)
  const [busy, setBusy] = useState<Decision | 'read' | null>(null)
  const sending = useRef(false)

  const listed = query.data?.reminder_proposals?.find(item => item.id === made.id)
  const known = isDecided(listed) ? listed : result ?? listed
  const reading = query.fetchStatus === 'fetching'
  let view: View
  if (deleted || outcome === 'deleted') view = 'deleted'
  else if (result && known) view = known.status
  else if (blockedAt !== null) view = 'blocked'
  else if (outcome !== 'ok' && reading) view = 'checking'
  else if (known && (outcome === 'ok' || (outcome === 'failed' && isDecided(known)))) view = known.status
  else view = reading ? 'checking' : 'unreadable'

  // The one object the card shows and an approval sends.
  const proposal = known ?? made
  const { details, proposal_number: number } = proposal

  // Focus follows the owner's own action. A focused line is read out, so the line needs no live region, and opening a
  // long chat does not read out every old card.
  const [focusRequest, setFocusRequest] = useState<{ prefer: Decision | null } | null>(null)
  const card = useRef<HTMLElement>(null)
  const line = useRef<HTMLParagraphElement>(null)
  const approveButton = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const latestButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!focusRequest) return
    const active = document.activeElement
    // The owner has moved on, to the message box for example: leave them there.
    if (active && active !== document.body && !card.current?.contains(active)) return
    const wanted = focusRequest.prefer === 'approve' ? approveButton : focusRequest.prefer === 'cancel' ? cancelButton : null
    ;(wanted?.current ?? latestButton.current ?? line.current)?.focus()
  }, [focusRequest])

  async function decide(decision: Decision) {
    if (sending.current || view !== 'pending') return
    sending.current = true
    setBusy(decision)
    setProblem(null)
    try {
      const decided = decision === 'approve'
        ? await approveReminder(documentId, proposal.id, details)
        : await cancelReminder(documentId, proposal.id)
      setResult(decided)
      storeReminderProposal(queryClient, documentId, decided)
      void queryClient.invalidateQueries({ queryKey })
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
      setFocusRequest({ prefer: null })
    } catch (error) {
      if (isMissing(error)) setDeleted(true)
      else if (error instanceof ApiError && error.status === 409) {
        const nothing = decision === 'approve' ? 'No reminder was saved.' : 'Nothing was changed.'
        await readAgain()
        setProblem({ decision, refused: true, text: `${WHAT_HAPPENED[error.code ?? ''] ?? DEFAULT_WHAT_HAPPENED} ${nothing}` })
      } else {
        setProblem({
          decision,
          refused: false,
          text: decision === 'approve'
            ? 'Could not confirm that the reminder was saved. Try again: approving again cannot save it twice.'
            : 'Could not cancel the proposal. Try again.',
        })
      }
      setFocusRequest({ prefer: decision })
    } finally {
      sending.current = false
      setBusy(null)
    }
  }

  async function readAgain() {
    try {
      await reloadDocument(queryClient, documentId)
      setBlockedAt(null)
    } catch {
      setBlockedAt(loads())
    }
  }

  async function loadLatest() {
    setBusy('read')
    await readAgain()
    setBusy(null)
    setFocusRequest({ prefer: null })
  }

  async function tryAgain() {
    setFocusRequest({ prefer: null })
    await query.refetch()
    setFocusRequest({ prefer: null })
  }

  // "Could not confirm" and "No reminder was saved" must not sit beside a reminder the server has saved.
  const showProblem = problem && view !== 'deleted' && view !== 'checking' && view !== 'unreadable'
    && (problem.refused ? !(problem.decision === 'approve' && view === 'saved') : view === 'pending')
  // Next to whatever has focus: the buttons while there is something to press, the status line once it is settled. A card
  // is often taller than the chat, so a message at the other end of it would not be seen.
  const besideButtons = view === 'pending' || view === 'blocked'
  const alert = showProblem && (
    <p role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
      {view === 'blocked' ? `${problem.text} The latest version could not be loaded.` : problem.text}
    </p>
  )
  const hasOtherSaved = !!query.data?.reminder_proposals?.some(item => item.status === 'saved' && item.id !== proposal.id)
  const reason = REASON[proposal.inputs_changed ?? '']
  const savedLine = `Saved · reminder for ${formatBillDate(proposal.reminder?.remind_on ?? details.remind_on)}`
  const lines: Record<Exclude<View, 'blocked'>, string> = {
    deleted: 'This bill has been deleted.',
    checking: 'Checking this reminder…',
    unreadable: 'Could not check this reminder.',
    pending: `Proposal ${number} · not saved yet`,
    saved: proposal.inputs_changed ? `${savedLine}. ${reason} This reminder still shows the values it was saved with.` : savedLine,
    cancelled: `Proposal ${number} was cancelled. ${hasOtherSaved ? 'Your saved reminder is unchanged.' : 'No reminder was saved.'}`,
    stale: [`Proposal ${number} is out of date and was not saved.`, reason, hasOtherSaved && 'Your saved reminder is unchanged.', 'Ask again for a new one.'].filter(Boolean).join(' '),
  }
  const tag = view === 'blocked' ? TAGS.pending : view in TAGS ? TAGS[view as keyof typeof TAGS] : null

  return (
    <section ref={card} aria-label="Reminder proposal" className="mt-2 space-y-3 rounded-lg border border-border bg-card p-3 text-sm">
      {tag ? <div>{tag}</div> : view === 'checking' && <div aria-hidden className="invisible">{TAGS.pending}</div>}
      {!besideButtons && alert}
      {view !== 'blocked' && <p ref={line} tabIndex={-1} className="font-medium">{lines[view]}</p>}
      {view !== 'deleted' && <ReminderDetailsList details={details} title={title} today={new Date().toLocaleDateString('en-CA')} />}
      {view === 'pending' && <p className="text-muted-foreground">{NOTHING_SENT}</p>}
      {view === 'checking' && <p aria-hidden className="invisible">{NOTHING_SENT}</p>}
      {besideButtons && alert}
      {view !== 'deleted' && (
        <div className="flex flex-wrap gap-2">
          {/* While checking, hold the room a waiting proposal needs. Without it the card grows under the message box, and
              "Approve and save" appears where the owner was about to press "Open bill". */}
          {view === 'checking' && ['Approve and save', 'Cancel proposal'].map(label => (
            <span key={label} aria-hidden className={cn(buttonVariants({ size: 'sm' }), TARGET, 'invisible')}>{label}</span>
          ))}
          {view === 'pending' && (
            <>
              <Button ref={approveButton} type="button" size="sm" className={TARGET} disabled={busy !== null} onClick={() => decide('approve')}>Approve and save</Button>
              <Button ref={cancelButton} type="button" size="sm" variant="outline" className={TARGET} disabled={busy !== null} onClick={() => decide('cancel')}>Cancel proposal</Button>
            </>
          )}
          {view === 'blocked' && (
            <Button ref={latestButton} type="button" size="sm" variant="outline" className={TARGET} disabled={busy !== null} onClick={loadLatest}>Load latest</Button>
          )}
          {view === 'unreadable' && (
            <Button type="button" size="sm" variant="outline" className={TARGET} onClick={tryAgain}>Try again</Button>
          )}
          <Button type="button" size="sm" variant="outline" className={TARGET} onClick={() => onOpenDocument(documentId)}>Open bill</Button>
        </div>
      )}
    </section>
  )
}
