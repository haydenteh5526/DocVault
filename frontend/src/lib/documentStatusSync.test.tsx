import { describe, it, expect, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import type { Document } from '@/lib/api'
import { statusFingerprint, syncDocumentStatus } from './documentStatusSync'

const evidence = {
  amount_due: { value: '123.47', sources: [] },
  due_date: { value: '2026-11-23', sources: [] },
  billing_period: { value: '2026-10-01/2026-10-31', sources: [] },
}

function bill(confirmed: boolean): Document {
  return {
    id: 'd1', title: 'October electricity bill', brand: null, model: null, document_type: null, category_id: null,
    raw_text: 'Electricity bill', summary: null, file_size: 10, image_url: null, processing_status: 'complete', tags: [],
    created_at: '2026-11-11T10:00:00', bill_review: evidence, bill_split: null, reminder_proposals: [],
    confirmed_bill: confirmed ? { id: 'r1', document_id: 'd1', revision_number: 1, amount_due: '123.47', due_date: '2026-11-23', billing_period_start: '2026-10-01', billing_period_end: '2026-10-31', evidence, created_at: '2026-11-11T10:00:00' } : null,
  } as unknown as Document
}

describe('statusFingerprint', () => {
  it('changes when a bill is confirmed and not otherwise', () => {
    expect(statusFingerprint(bill(false))).not.toBe(statusFingerprint(bill(true)))
    expect(statusFingerprint(bill(true))).toBe(statusFingerprint({ ...bill(true), title: 'Renamed' }))
  })
})

describe('a bill page changing what the overview shows', () => {
  it('marks the overview stale when a bill is confirmed in the document cache', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const stop = syncDocumentStatus(client)
    try {
      client.setQueryData(['overview', 'a1'], { attention_count: 1 })
      client.setQueryData(['document', 'd1'], bill(false))
      expect(client.getQueryState(['overview', 'a1'])?.isInvalidated).toBe(false)
      client.setQueryData(['document', 'd1'], bill(true))
      expect(client.getQueryState(['overview', 'a1'])?.isInvalidated).toBe(true)
    } finally {
      stop()
    }
  })

  it('leaves the overview alone for a rename', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const stop = syncDocumentStatus(client)
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    try {
      client.setQueryData(['document', 'd1'], bill(false))
      client.setQueryData(['document', 'd1'], { ...bill(false), title: 'Renamed' })
      expect(invalidate).not.toHaveBeenCalled()
    } finally {
      stop()
    }
  })
})
