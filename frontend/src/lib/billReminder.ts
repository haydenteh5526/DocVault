import type { QueryClient } from '@tanstack/react-query'
import type { AssistantAction, Document, ReminderProposal } from './api'

/**
 * Put a proposal returned by a successful call into the cached document, so it survives a failed reload.
 * Replaces the proposal with the same id or adds it, keeping the list newest first.
 */
export function storeReminderProposal(queryClient: QueryClient, documentId: string, proposal: ReminderProposal): void {
  queryClient.setQueryData<Document>(['document', documentId], doc => {
    if (!doc) return doc
    const others = (doc.reminder_proposals ?? []).filter(item => item.id !== proposal.id)
    const reminder_proposals = [proposal, ...others].sort((a, b) => b.proposal_number - a.proposal_number)
    return { ...doc, reminder_proposals }
  })
}

/**
 * DocBot has just proposed a reminder, which is a write on the bill. Call this before showing the reply: a bill already
 * in the cache then has the new proposal, and the bill and the overview (DocBot, Documents and the bell) are read again.
 */
export function recordAssistantProposal(queryClient: QueryClient, action: AssistantAction | null | undefined): void {
  if (action?.kind !== 'reminder_proposal' || !action.document_id) return
  if (action.proposal) storeReminderProposal(queryClient, action.document_id, action.proposal)
  void queryClient.invalidateQueries({ queryKey: ['document', action.document_id] })
  void queryClient.invalidateQueries({ queryKey: ['overview'] })
}
