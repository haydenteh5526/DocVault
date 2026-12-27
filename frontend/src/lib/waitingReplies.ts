import { useSyncExternalStore } from 'react'
import type { AskResponse, AssistantAction } from './api'
import type { Session } from './session'

export interface ChatMessage {
  /** The server's id. A fallback answer has none, because the server does not save it. */
  id?: string
  role: 'user' | 'assistant'
  content: string
  sources?: AskResponse['sources']
  action?: AssistantAction | null
}

/*
 * The server saves a question together with its reply, so until then only this file knows about it. It outlives the page
 * the question was asked on: the owner can leave a chat and open it again.
 */

// DocBot's chats, which take one question at a time.

export interface WaitingReply {
  question: string
  /** Never rejects. Null when the chat was deleted meanwhile. */
  reply: Promise<ChatMessage | null>
}

const waiting = new Map<string, WaitingReply>()

export function trackReply(chatId: string, question: string, reply: Promise<ChatMessage | null>): void {
  const entry = { question, reply }
  waiting.set(chatId, entry)
  void reply.finally(() => { if (waiting.get(chatId) === entry) waiting.delete(chatId) })
}

/**
 * Reads a chat's saved messages, with the reply still being written to it, if there is one. `allowed` says whether the
 * chat may still be read, which it may not once the session has ended.
 */
export async function readWithWaiting<T>(
  chatId: string, read: () => Promise<T>, allowed: () => boolean = () => true,
): Promise<{ data: T; waiting?: WaitingReply }> {
  const before = waiting.get(chatId)
  let data = await read()
  // That reply finished meanwhile, so what was just read may not have it.
  if (before && waiting.get(chatId) !== before && allowed()) data = await read()
  return { data, waiting: waiting.get(chatId) }
}

// A document's own chat, which can be asked from its summary too, so its questions queue.

/** A question asked in this session, with its reply once that is written. */
export interface AskedQuestion {
  question: string
  reply?: ChatMessage
}

const NONE: readonly AskedQuestion[] = []
const asked = new Map<string, readonly AskedQuestion[]>()
const turns = new Map<string, Promise<unknown>>()
const chats = new Map<string, string>()
const listeners = new Set<() => void>()

function setAsked(documentId: string, questions: readonly AskedQuestion[]) {
  asked.set(documentId, questions)
  listeners.forEach(listener => listener())
}

/** Runs `write` once the questions asked before it have their replies, unless the session ends first. It must not reject. */
export function queueQuestion(session: Session, documentId: string, question: string, write: () => Promise<ChatMessage>): void {
  const entry: AskedQuestion = { question }
  setAsked(documentId, [...documentQuestions(documentId), entry])
  const turn = session.keep(turns.get(documentId) ?? Promise.resolve()).then(write).then(reply => {
    setAsked(documentId, documentQuestions(documentId).map(each => each === entry ? { ...entry, reply } : each))
  })
  turns.set(documentId, turn)
}

export const documentQuestions = (documentId: string) => asked.get(documentId) ?? NONE

export function useDocumentQuestions(documentId: string): readonly AskedQuestion[] {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
    () => documentQuestions(documentId),
  )
}

export const knownDocumentChat = (documentId: string) => chats.get(documentId)
export function rememberDocumentChat(documentId: string, chatId: string): void { chats.set(documentId, chatId) }

/** For a sign-in or a sign-out: the questions belong to the session that asked them. */
export function forgetWaitingReplies(): void {
  for (const map of [waiting, asked, turns, chats]) map.clear()
  listeners.forEach(listener => listener())
}
