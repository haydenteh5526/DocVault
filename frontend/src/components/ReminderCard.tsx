import { irishToday } from '@/lib/dates'
import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, buttonVariants } from '@/components/ui/button'
import { formatBillDate } from '@/components/BillReview'
import { DECIDING, DecisionButton } from '@/components/DecisionButton'
import { DEFAULT_WHAT_HAPPENED, REASON, ReminderDetailsList, WHAT_HAPPENED } from '@/components/ReminderDetails'
import { StatusTag } from '@/components/StatusTag'
import { ApiError, approveReminder, cancelReminder, getDocument, type ReminderProposal } from '@/lib/api'
import { reloadDocument } from '@/lib/billConfirm'
import { recordReminderProposal, refreshOverviewAfterDeletion } from '@/lib/billReminder'
import { isMissing, useBillReads } from '@/lib/useBillReads'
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
  // The shared defaults trust a cached bill for 30 seconds, which would leave buttons on a proposal decided elsewhere.
  // Once a proposal is settled its bill is left alone, so a long chat does not read every bill on every focus.
  const undecided = useRef(true)
  const query = useQuery({
    queryKey: ['document', documentId],
    queryFn: () => getDocument(documentId),
    refetchOnMount: 'always',
    refetchOnWindowFocus: () => (undecided.current ? 'always' : false),
    refetchOnReconnect: () => (undecided.current ? 'always' : false),
    retry: (failures, error) => !isMissing(error) && failures < 1,
  })
  // The state on the card comes only from what the server sent, never from the cached bill, which other parts of the
  // app write to.
  const { outcome, proposals, loads } = useBillReads(documentId)
  const [result, setResult] = useState<ReminderProposal | null>(null)
  const [deleted, setDeleted] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  // A refusal whose follow-up read failed: how many times the server had sent the bill by then. The next one lifts it.
  const [blockedAt, setBlockedAt] = useState<number | null>(null)
  if (blockedAt !== null && loads() > blockedAt) setBlockedAt(null)
  const [busy, setBusy] = useState<Decision | 'read' | null>(null)
  const sending = useRef(false)

  const listed = proposals.find(item => item.id === made.id)
  const known = isDecided(listed) ? listed : result ?? listed
  const reading = query.fetchStatus === 'fetching'
  let view: View
  if (deleted || outcome === 'deleted') view = 'deleted'
  else if (result && known) view = known.status
  else if (blockedAt !== null) view = 'blocked'
  else if (known && (outcome === 'ok' || isDecided(known))) view = known.status
  else view = reading ? 'checking' : 'unreadable'

  undecided.current = view === 'pending' || view === 'blocked' || view === 'unreadable' || view === 'checking'

  const isDeleted = view === 'deleted'
  useEffect(() => {
    if (isDeleted) refreshOverviewAfterDeletion(queryClient, documentId)
  }, [isDeleted, queryClient, documentId])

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
      recordReminderProposal(queryClient, documentId, decided)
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
    const before = loads()
    await reloadDocument(queryClient, documentId).catch(() => {})
    setBlockedAt(loads() === before ? before : null)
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

  // Beside the buttons, which have focus. A card is often taller than the chat, so a message at its top would not be seen.
  const alert = problem && (view === 'blocked' || view === 'pending') && (
    <p role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
      {view === 'blocked' ? `${problem.text} The latest version could not be loaded.` : problem.text}
    </p>
  )
  // A refusal that turned out to be settled needs no second message: the status line says why, and is announced itself.
  const refusal = problem?.refused ? 'alert' : undefined
  const hasOtherSaved = proposals.some(item => item.status === 'saved' && item.id !== proposal.id)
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
    <section ref={card} aria-label="Reminder proposal" className="relative mt-2 space-y-3 rounded-lg border border-border bg-card p-3 text-sm">
      {tag ? <div>{tag}</div> : view === 'checking' && <div aria-hidden className="invisible">{TAGS.pending}</div>}
      {view !== 'blocked' && (
        // A new element for the refusal, so that screen readers announce it even if focus is elsewhere.
        <p key={view === 'pending' ? undefined : refusal} role={view === 'pending' ? undefined : refusal} ref={line} tabIndex={-1} className="font-medium">{lines[view]}</p>
      )}
      {view !== 'deleted' && <ReminderDetailsList details={details} title={title} today={irishToday()} />}
      {view === 'pending' && <p className="text-muted-foreground">{NOTHING_SENT}</p>}
      {view === 'checking' && <p aria-hidden className="invisible">{NOTHING_SENT}</p>}
      {alert}
      {view !== 'deleted' && (
        <div className="flex flex-wrap gap-2">
          {/* While checking, hold the room a waiting proposal needs. Without it the card grows under the message box, and
              "Approve and save" appears where the owner was about to press "Open bill". */}
          {view === 'checking' && (['default', 'outline'] as const).map((variant, i) => (
            <span key={variant} aria-hidden className={cn(buttonVariants({ size: 'sm', variant }), TARGET, 'invisible')}>{['Approve and save', 'Cancel proposal'][i]}</span>
          ))}
          {view === 'pending' && (
            <>
              <DecisionButton ref={approveButton} decision="approve" running={busy === 'approve'} className={TARGET} disabled={busy !== null} onClick={() => decide('approve')} />
              <DecisionButton ref={cancelButton} decision="cancel" running={busy === 'cancel'} className={TARGET} disabled={busy !== null} onClick={() => decide('cancel')} />
              {/* On the page before its text, so screen readers announce the change. */}
              <p role="status" className="sr-only">{busy && busy !== 'read' ? DECIDING[busy] : null}</p>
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
