import type { QueryClient } from '@tanstack/react-query'
import { setFavourite, type Document } from './api'
import { refreshDocuments } from './refreshDocuments'
import { currentSession } from './session'

export const FAVOURITE_FAILED = 'Could not update favourites. Try again.'

/** Change one document in the list and on its own page. Neither is created if it was not loaded. */
export function patchDocument(client: QueryClient, id: string, changes: Partial<Document>): void {
  client.setQueryData<Document[]>(['documents'], docs => docs?.map(doc => doc.id === id ? { ...doc, ...changes } : doc))
  client.setQueryData<Document>(['document', id], doc => doc && { ...doc, ...changes })
}

/** Read one document again wherever it shows. */
export function refreshDocument(client: QueryClient, id: string): void {
  void refreshDocuments(client)
  void client.invalidateQueries({ queryKey: ['document', id] })
  void client.invalidateQueries({ queryKey: ['overview'] })
}

const changing = new WeakMap<QueryClient, Map<string, { wanted: boolean }>>()

/**
 * Show the star as `wanted` and save it. One request runs at a time for a document, so quick presses can't arrive out
 * of order: the last state shown is sent when the request before it has finished. Answers the state that was saved, or
 * null for a press an earlier call is already looking after. Rejects, with the star put back, when it can't be saved.
 */
export async function changeFavourite(client: QueryClient, id: string, wanted: boolean): Promise<boolean | null> {
  const running = changing.get(client) ?? new Map<string, { wanted: boolean }>()
  changing.set(client, running)
  patchDocument(client, id, { is_favourite: wanted })
  // A request never answers once its session has ended, so the next session must not wait for it.
  const session = currentSession()
  const key = `${session.id} ${id}`
  const earlier = running.get(key)
  if (earlier) {
    earlier.wanted = wanted
    return null
  }
  const change = { wanted }
  running.set(key, change)
  let saved = !wanted
  try {
    do saved = (await setFavourite(id, change.wanted)).is_favourite
    while (session.isCurrent() && saved !== change.wanted)
    return session.isCurrent() ? saved : null
  } catch (error) {
    if (!session.isCurrent()) return null
    throw error
  } finally {
    running.delete(key)
    // The lists now belong to whoever signed in next.
    if (session.isCurrent()) {
      patchDocument(client, id, { is_favourite: saved })
      refreshDocument(client, id)
    }
  }
}
