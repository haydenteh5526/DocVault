import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { getDocument, type AttentionItem, type Document, type ReminderProposal, type UpcomingItem } from '@/lib/api'
import type { DocBotActivityData, PendingReminder } from '@/lib/useDocBotActivity'
import { attentionReasonText, attentionTarget } from '@/lib/attention'
import { formatBillDate } from '@/components/BillReview'

const upcomingLabel: Record<UpcomingItem['kind'], string> = {
  bill_due: 'Due',
  renewal: 'Renews',
  contract_end: 'Ends',
  warranty_end: 'Warranty ends',
}

function BillLinks({ id }: { id: string }) {
  const url = '/app/documents/' + id
  return <>
    <Link to={url}>Open bill to see its status</Link>
    <Link to={url + '#bill-reminder-heading'}>Review in bill</Link>
  </>
}

/** The exact proposal: what the owner approves in the bill's Reminder panel. */
function ProposalCard({ doc, proposal }: { doc: Pick<Document, 'id' | 'title'>; proposal: ReminderProposal }) {
  const details = proposal.details
  return (
    <article>
      <strong>{doc.title}</strong>
      <p>Remind on {formatBillDate(details.remind_on)}</p>
      <p>
        €{details.amount_due} · Due {formatBillDate(details.due_date)}
      </p>
      <p>
        Revision {details.bill_revision} ·{' '}
        {details.split ? 'Split ' + details.split.split_number : 'No split'}
      </p>
      {details.split?.shares.map((share) => (
        <p key={share.housemate_id}>
          {share.label} · €{share.amount}
        </p>
      ))}
      <BillLinks id={doc.id} />
    </article>
  )
}

/**
 * A reminder the overview names. Its bill is read through the bill page's own cache for the full card;
 * until then, or if that fails, the overview's title, remind-on date and amount are shown.
 */
function OverviewReminder({ item }: { item: AttentionItem }) {
  const bill = useQuery({
    queryKey: ['document', item.document_id],
    queryFn: () => getDocument(item.document_id),
  })
  // Only a proposal still awaiting approval gets the full card; a saved, cancelled or changed one falls back.
  const proposal = bill.data?.reminder_proposals?.find(p => p.id === item.proposal_id && p.status === 'pending' && !p.inputs_changed)
  if (bill.data && proposal) return <ProposalCard doc={bill.data} proposal={proposal} />
  return (
    <article>
      <strong>{item.title}</strong>
      {item.date && <p>Remind on {formatBillDate(item.date)}</p>}
      {item.amount_due && <p>€{item.amount_due}</p>}
      <BillLinks id={item.document_id} />
    </article>
  )
}

function Pending({ entry }: { entry: PendingReminder }) {
  return 'item' in entry ? <OverviewReminder item={entry.item} /> : <ProposalCard doc={entry.doc} proposal={entry.proposal} />
}

const pendingKey = (entry: PendingReminder) => ('item' in entry ? entry.item.proposal_id ?? entry.item.document_id : entry.proposal.id)

function Upcoming({ item }: { item: UpcomingItem }) {
  const facts = [upcomingLabel[item.kind] + ' ' + formatBillDate(item.date)]
  if (item.amount_due) facts.push('€' + item.amount_due)
  if (item.kind === 'bill_due' && !item.confirmed) facts.push('Not confirmed')
  return (
    <p>
      <Link to={'/app/documents/' + item.document_id}>{item.title}</Link>
      <br />
      {facts.join(' · ')}
    </p>
  )
}

export function DocBotActivity({ activity }: { activity: DocBotActivityData }) {
  const { pending, needsYou, upcoming, people, householdBill } = activity
  return (
    <div className="docbot-activity">
      {needsYou.length > 0 && (
        <section>
          <h2>Needs you</h2>
          {needsYou.map(item => (
            <p key={item.kind + '-' + item.document_id}>
              <Link to={attentionTarget(item)}>{item.title}</Link>
              <br />
              {attentionReasonText(item)}
            </p>
          ))}
        </section>
      )}
      {pending.length > 0 && (
        <section>
          <h2>Requires approval</h2>
          {pending.map(entry => <Pending key={pendingKey(entry)} entry={entry} />)}
        </section>
      )}
      {upcoming.length > 0 && (
        <section>
          <h2>Coming up</h2>
          {upcoming.map(item => <Upcoming key={item.kind + '-' + item.document_id + '-' + item.date} item={item} />)}
        </section>
      )}
      {people.length > 0 && (
        <section>
          <h2>Household</h2>
          <p>{people.map((p) => p.label).join(', ')}</p>
          {householdBill && (
            <Link to={'/app/documents/' + householdBill + '#bill-split-heading'}>
              Manage housemates in bill split
            </Link>
          )}
        </section>
      )}
    </div>
  )
}
