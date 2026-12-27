import type { QueryClient } from '@tanstack/react-query'
import { ApiError, askQuestion, createConversation, sendMessage } from './api'
import { recordAssistantProposal } from './billReminder'
import type { Session } from './session'
import { knownDocumentChat, queueQuestion, rememberDocumentChat, type ChatMessage } from './waitingReplies'

/**
 * Asks a question in a document's own chat. It is sent once, after the questions already asked there, whichever page the
 * owner is on by then.
 */
export function askDocument(client: QueryClient, session: Session, documentId: string, question: string): void {
  if (question.trim() && session.isCurrent()) queueQuestion(session, documentId, question, () => answer(client, session, documentId, question))
}

async function answer(client: QueryClient, session: Session, documentId: string, question: string): Promise<ChatMessage> {
  async function open(): Promise<string> {
    // The server returns the document's chat if it has one.
    const { id } = await session.keep(createConversation(documentId))
    rememberDocumentChat(documentId, id)
    return id
  }
  async function send() {
    const known = knownDocumentChat(documentId)
    try {
      return await session.keep(sendMessage(known ?? await open(), question, documentId))
    } catch (error) {
      // The known chat was deleted elsewhere: ask in a new one.
      if (!known || !(error instanceof ApiError && error.status === 404)) throw error
      return session.keep(sendMessage(await open(), question, documentId))
    }
  }
  try {
    const { assistant_message: m } = await send()
    recordAssistantProposal(client, m.action)
    return { id: m.id, role: 'assistant', content: m.content, action: m.action }
  } catch {
    // The standalone ask endpoint, when the chat cannot be used. Its answer is not saved.
    try {
      return { role: 'assistant', content: (await session.keep(askQuestion(question, documentId))).answer }
    } catch {
      return { role: 'assistant', content: 'Sorry, something went wrong.' }
    }
  }
}
