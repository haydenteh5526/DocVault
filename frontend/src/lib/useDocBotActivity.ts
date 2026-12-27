import type { AttentionItem, Document, ReminderProposal } from './api'
import { useAuth } from './auth'
import { useHousemates } from './housemates'
import { daysUntil } from './format'
import { useOverview } from './useOverview'
import { attentionStatusText, ledState, type LedState } from './attention'

const COMING_UP_DAYS = 30

/** A reminder awaiting approval: from the overview, or with its bill and proposal already in hand. */
export type PendingReminder = { item: AttentionItem } | { doc: Pick<Document, 'id' | 'title'>; proposal: ReminderProposal }

/** What DocBot reports, from the same overview Documents and the bell read. */
export function useDocBotActivity() {
  const { accountId } = useAuth()
  const overview = useOverview()
  const people = useHousemates(Boolean(accountId))
  const data = overview.data
  const attention = data?.attention ?? []
  const pending: PendingReminder[] = attention.filter(item => item.kind === 'reminder_pending').map(item => ({ item }))
  const upcoming = (data?.upcoming ?? []).filter(item => {
    const days = daysUntil(item.date)
    return days !== null && days <= COMING_UP_DAYS
  })
  // Housemates are managed in a bill's split panel, so the Household group links to a confirmed bill.
  const householdBill = Object.entries(data?.statuses ?? {}).find(([, status]) => status.bill?.confirmed)?.[0]
  return {
    status: attentionStatusText(data, { isPending: overview.isPending, isError: overview.isError }),
    /** Idle while loading or unavailable, so the LED never claims a state it does not know. */
    led: (data ? ledState(data) : 'empty') as LedState,
    attention,
    pending,
    needsYou: attention.filter(item => item.kind !== 'reminder_pending'),
    needsApproval: pending.length > 0,
    upcoming,
    people: people.data ?? [],
    householdBill,
    suggestions: data?.suggestions ?? [],
  }
}

export type DocBotActivityData = ReturnType<typeof useDocBotActivity>
