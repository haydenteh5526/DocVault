import { useEffect, useRef, useState } from 'react'
import { hashKey, useQueryClient } from '@tanstack/react-query'
import { ApiError, type Document, type ReminderProposal } from './api'

interface BillReads {
  /** How the last finished read went. It keeps its value while the next one runs. */
  outcome: 'none' | 'ok' | 'failed' | 'deleted'
  /** The proposals in the last bill the server sent. */
  proposals: ReminderProposal[]
}

export const isMissing = (error: unknown) => error instanceof ApiError && error.status === 404

/**
 * What the server has said about a bill since this component appeared. The shared cache can't tell: marking a bill as a
 * favourite or filing it also writes the cached bill, which clears a failed read and looks like a new one.
 * `loads` counts the bills the server has sent, and is current inside an async function too.
 */
export function useBillReads(documentId: string): BillReads & { loads: () => number } {
  const queryClient = useQueryClient()
  const [reads, setReads] = useState<BillReads>({ outcome: 'none', proposals: [] })
  const loads = useRef(0)
  useEffect(() => {
    const hash = hashKey(['document', documentId])
    return queryClient.getQueryCache().subscribe(event => {
      if (event.type !== 'updated' || event.query.queryHash !== hash) return
      const { action } = event
      if (action.type === 'success' && !action.manual) {
        loads.current += 1
        const proposals = (event.query.state.data as Document | undefined)?.reminder_proposals ?? []
        setReads({ outcome: 'ok', proposals })
      } else if (action.type === 'error') {
        setReads(last => ({ ...last, outcome: isMissing(action.error) ? 'deleted' : 'failed' }))
      }
    })
  }, [queryClient, documentId])
  return { ...reads, loads: () => loads.current }
}
