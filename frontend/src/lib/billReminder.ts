import type { QueryClient } from '@tanstack/react-query'
import type { AssistantAction, Document, Overview, ReminderProposal } from './api'

/**
 * Put a proposal returned by a successful call into the cached document, so it survives a failed reload.
 * Replaces the proposal with the same id or adds it, keeping the list newest first.
 *
 * A read of the bill already on its way may have left the server before this write, so it is cancelled first: it must
 * not put the old proposals back. This runs in one go, so a caller that reads the bill again starts a new read.
 */
export function storeReminderProposal(queryClient: QueryClient, documentId: string, proposal: ReminderProposal): void {
  const queryKey = ['document', documentId]
  const current = queryClient.getQueryData<Document>(queryKey)
  void queryClient.cancelQueries({ queryKey, exact: true })
  // Cancelling puts back the bill as it was when that read began, which would lose a local change made since.
  if (current && queryClient.getQueryData(queryKey) !== current) queryClient.setQueryData(queryKey, current)
  queryClient.setQueryData<Document>(queryKey, doc => {
    if (!doc) return doc
    const others = (doc.reminder_proposals ?? []).filter(item => item.id !== proposal.id)
    const reminder_proposals = [proposal, ...others].sort((a, b) => b.proposal_number - a.proposal_number)
    return { ...doc, reminder_proposals }
  })
}

/** Store a proposal the chat has just made or decided, then read the bill and the overview (DocBot, Documents, the bell) again. */
export function recordReminderProposal(queryClient: QueryClient, documentId: string, proposal: ReminderProposal | null | undefined): void {
  if (proposal) storeReminderProposal(queryClient, documentId, proposal)
  void queryClient.invalidateQueries({ queryKey: ['document', documentId] })
  void queryClient.invalidateQueries({ queryKey: ['overview'] })
}

/** DocBot has just proposed a reminder. Call this before showing the reply, so a bill in the cache has the proposal. */
export function recordAssistantProposal(queryClient: QueryClient, action: AssistantAction | null | undefined): void {
  if (action?.kind === 'reminder_proposal' && action.document_id) recordReminderProposal(queryClient, action.document_id, action.proposal)
}

/**
 * A card has found that its bill was deleted. Read an overview that still lists the bill again, so Activity, the menu
 * and the bell stop showing it as waiting. An overview that isn't loaded, or doesn't list the bill, needs nothing.
 *
 * The bill leaves the cached list at once, so its other cards find nothing left to do. That list is the only record,
 * and signing out clears it.
 */
export function refreshOverviewAfterDeletion(queryClient: QueryClient, documentId: string): void {
  if (dropFromOverview(queryClient, documentId)) return
  // A read already on its way may have left before the deletion, so look once more when it lands. If it fails or is
  // replaced, the next read is a new one.
  for (const query of queryClient.getQueryCache().findAll({ queryKey: ['overview'], fetchStatus: 'fetching' })) {
    query.promise?.then(() => dropFromOverview(queryClient, documentId), () => {})
  }
}

function dropFromOverview(queryClient: QueryClient, documentId: string): boolean {
  const overview = { queryKey: ['overview'] }
  const lists = (data: Overview | undefined) => !!data && documentId in data.statuses
  if (!queryClient.getQueriesData<Overview>(overview).some(([, data]) => lists(data))) return false
  void queryClient.cancelQueries(overview)
  queryClient.setQueriesData<Overview>(overview, data => {
    if (!data || !lists(data)) return data
    const statuses = { ...data.statuses }
    delete statuses[documentId]
    return { ...data, statuses }
  })
  void queryClient.invalidateQueries(overview)
  return true
}
