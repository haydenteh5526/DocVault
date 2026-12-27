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
 * The replies still being written, by chat, or by document for a document's own chat (`documentKey`). The server saves a question together with its reply, so until then only this
 * knows about them. It outlives the page: the owner can leave a chat for Recent chats and open it again.
 */
const waiting = new Map<string, WaitingReply>()

export const documentKey = (documentId: string) => `document:${documentId}`

export function trackReply(key: string, question: string, reply: Promise<ChatMessage | null>): void {
  const entry = { question, reply }
  waiting.set(key, entry)
  void reply.finally(() => { if (waiting.get(key) === entry) waiting.delete(key) })
}

/** For a sign-out or another account: the questions belong to the account that asked them. */
export function forgetWaitingReplies(): void {
  waiting.clear()
}

/**
 * Reads a chat's saved messages, with the reply still being written to it, if there is one. `allowed` says whether the
 * chat may still be read, which it may not once the account has changed.
 */
export async function readWithWaiting<T>(
  key: string, read: () => Promise<T>, allowed: () => boolean = () => true,
): Promise<{ data: T; waiting?: WaitingReply }> {
  const before = waiting.get(key)
  let data = await read()
  // That reply finished meanwhile, so what was just read may not have it.
  if (before && waiting.get(key) !== before && allowed()) data = await read()
  return { data, waiting: waiting.get(key) }
}
