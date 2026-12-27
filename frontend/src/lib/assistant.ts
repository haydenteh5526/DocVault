/** The assistant's name. Used only in text people read, never in code identifiers or storage keys. */
export const ASSISTANT_NAME = 'DocBot'
export const DOCBOT_PATH = '/app/ask'
/** The whole reply when nothing was found: NOT_FOUND_ANSWER in backend/app/services/rag_service.py, where a test compares them. */
export const NOT_FOUND_REPLY = "I couldn't find this in your documents."
/** Asked before a conversation is deleted, everywhere (plan PR 7, Revision 5): the delete cannot be undone. */
export const CONFIRM_DELETE_CONVERSATION = "Delete this conversation? This can't be undone."

/**
 * A chat's title as people read it. The document page titles its chats "[Bill] Chat"; one that belongs to no document any
 * more is listed as "Bill chat". The stored title does not change.
 */
export function chatTitle(chat: { title: string; document_id?: string | null }): string {
  const old = chat.document_id ? null : /^\[(.+)\] Chat$/.exec(chat.title)
  return old ? `${old[1]} chat` : chat.title
}

/** Who proposed a reminder, as the history of the bill panel says it. Anything unknown counts as the owner. */
export function proposedByText(source: string): string {
  if (source === 'assistant') return `Proposed by ${ASSISTANT_NAME}`
  if (source === 'routine') return `Proposed by ${ASSISTANT_NAME}'s daily check`
  return 'Proposed by you'
}
