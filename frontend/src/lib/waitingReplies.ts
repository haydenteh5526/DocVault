import type { AskResponse, AssistantAction } from './api'

export interface ChatMessage {
  /** The server's id. A fallback answer has none, because the server does not save it. */
  id?: string
  role: 'user' | 'assistant'
  content: string
  sources?: AskResponse['sources']
  action?: AssistantAction | null
}

export interface WaitingReply {
  question: string
  /** Never rejects. Null when the chat was deleted meanwhile. */
  reply: Promise<ChatMessage | null>
}

/**
 * The replies still being written, by chat. The server saves a question together with its reply, so until then only this
 * knows about them. It outlives the page: the owner can leave a chat for Recent chats and open it again.
 */
const waiting = new Map<string, WaitingReply>()

export const waitingReply = (chatId: string) => waiting.get(chatId)

export function trackReply(chatId: string, question: string, reply: Promise<ChatMessage | null>): void {
  const entry = { question, reply }
  waiting.set(chatId, entry)
  void reply.finally(() => { if (waiting.get(chatId) === entry) waiting.delete(chatId) })
}
