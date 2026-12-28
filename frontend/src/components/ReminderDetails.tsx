import type { ReminderDetails } from '@/lib/api'
import { formatBillDate } from '@/components/BillReview'

export const WHAT_HAPPENED: Record<string, string> = {
  revision_changed: 'The confirmed bill changed while you were setting the reminder.',
  split_changed: 'The saved split changed while you were setting the reminder.',
  proposal_changed: 'The proposals for this bill changed while you were setting the reminder.',
  proposal_pending: 'A proposal is already waiting for your decision.',
  no_confirmed_bill: 'This bill has no confirmed values.',
  proposal_stale: 'The bill or its split changed after this was proposed.',
  proposal_cancelled: 'This proposal was cancelled.',
  details_mismatch: 'The proposal no longer matches what you reviewed.',
  already_saved: 'This reminder was already saved.',
}
export const DEFAULT_WHAT_HAPPENED = 'This reminder changed while you were reviewing it.'

export const REASON: Record<string, string> = {
  revision_changed: 'The confirmed bill changed after it was proposed.',
  split_changed: 'The saved split changed after it was proposed.',
}

export function daysWording(details: ReminderDetails) {
  const days = details.days_before_due
  if (days === 0) return '(on the due date)'
  if (days === 1) return '(1 day before the due date)'
  return `(${days} days before the due date)`
}

/** Everything an approval saves. The bill's Reminder section and DocBot's card both show this list. */
export function ReminderDetailsList({ details, title, today }: { details: ReminderDetails; title: string; today: string }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)] [&>dd]:mb-2 [&>dd]:break-words [&>dd]:tabular-nums sm:[&>dd]:mb-0">
      <dt className="text-muted-foreground">Bill</dt>
      <dd>{title}</dd>
      <dt className="text-muted-foreground">Amount due</dt>
      <dd>{`€${details.amount_due} (revision ${details.bill_revision})`}</dd>
      <dt className="text-muted-foreground">Due date</dt>
      <dd>{formatBillDate(details.due_date)}</dd>
      <dt className="text-muted-foreground">Billing period</dt>
      <dd>{`${formatBillDate(details.billing_period_start)} – ${formatBillDate(details.billing_period_end)}`}</dd>
      <dt className="text-muted-foreground">Remind on</dt>
      <dd>
        <span className="mr-2">{formatBillDate(details.remind_on)}</span>
        <span>{daysWording(details)}</span>
        {details.remind_on < today && <p className="text-attention">This date has already passed.</p>}
      </dd>
      <dt className="text-muted-foreground">Split</dt>
      <dd>
        {details.split ? (
          <>
            <p>{`Split ${details.split.split_number}, total €${details.split.total}`}</p>
            <ol className="list-decimal space-y-1 pl-6">
              {details.split.shares.map(share => (
                <li key={share.housemate_id}>
                  <span className="inline-flex narrow:flex-wrap w-full max-w-xs justify-between gap-4">
                    <span>{share.label}{share.days_home != null && `, ${share.days_home} days at home`}</span>
                    <span className="font-semibold">{`€${share.amount}`}</span>
                  </span>
                </li>
              ))}
            </ol>
          </>
        ) : (
          'No split is included.'
        )}
      </dd>
    </dl>
  )
}
