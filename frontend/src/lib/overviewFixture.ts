import type { AttentionItem, DocumentStatusInfo, Overview } from './api'

/** Test data only: an overview with nothing in it, to override per test. */
export function overviewFixture(overrides: Partial<Overview> = {}): Overview {
  const attention = overrides.attention ?? []
  return {
    attention,
    attention_count: attention.length,
    upcoming: [],
    next_after_window: null,
    recent: [],
    // A document per attention item at least, as the server guarantees.
    counts: { total: attention.length },
    statuses: {},
    processing: 0,
    suggestions: [],
    ...overrides,
  }
}

export function attentionFixture(kind: AttentionItem['kind'], document_id: string, title: string, extra: Partial<AttentionItem> = {}): AttentionItem {
  return { kind, document_id, title, date: null, amount_due: null, proposal_id: null, source: null, ...extra }
}

export const statusFixture = (label: string, tone: DocumentStatusInfo['tone'] = 'neutral'): DocumentStatusInfo => ({ label, tone, bill: null })
