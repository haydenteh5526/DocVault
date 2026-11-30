import { describe, it, expect } from 'vitest'
import type { Document } from './api'
import { queryClient } from './queryClient'

const record = (confirmed: boolean) =>
  ({ id: 'x', title: 'Bill', confirmed_bill: confirmed ? { revision_number: 1 } : null, bill_split: null, reminder_proposals: [] }) as unknown as Document

describe('the shared query client (N-1)', () => {
  it('marks the overview stale when a document changes what it shows', () => {
    queryClient.setQueryData(['overview', 'a1'], { attention_count: 1 })
    queryClient.setQueryData(['document', 'x'], record(false))
    expect(queryClient.getQueryState(['overview', 'a1'])?.isInvalidated).toBe(false)
    queryClient.setQueryData(['document', 'x'], record(true))
    expect(queryClient.getQueryState(['overview', 'a1'])?.isInvalidated).toBe(true)
  })
})
