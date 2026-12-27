import { describe, it, expect } from 'vitest'
import type { AttentionItem, Overview } from './api'
import { attentionReasonText, attentionStatusText, attentionTarget, ledLabel, ledState, markState } from './attention'

const item = (kind: AttentionItem['kind'], extra: Partial<AttentionItem> = {}): AttentionItem => ({
  kind, document_id: 'd1', title: 'October broadband bill', date: null, amount_due: null, proposal_id: null, source: null, ...extra,
})

const overview = (count: number): Overview => ({
  attention: Array.from({ length: count }, () => item('bill_unconfirmed')),
  attention_count: count,
  upcoming: [],
  next_after_window: null,
  recent: [],
  counts: { total: count },
  statuses: {},
  processing: 0,
  suggestions: [],
})

describe('attentionStatusText', () => {
  it('says it is checking while the overview loads', () => {
    expect(attentionStatusText(undefined, { isPending: true, isError: false })).toBe('Checking…')
  })
  it('says the status is unavailable when the overview fails', () => {
    expect(attentionStatusText(undefined, { isPending: false, isError: true })).toBe('Status unavailable')
  })
  it('says what the LED pill says, so the menu, the bell and the Overview agree', () => {
    const flags = { isPending: false, isError: false }
    expect(attentionStatusText({ ...overview(0), counts: { total: 3 } }, flags)).toBe('All caught up')
    expect(attentionStatusText(overview(1), flags)).toBe('1 needs your yes')
    expect(attentionStatusText(overview(4), flags)).toBe('4 need your yes')
    expect(attentionStatusText(overview(0), flags)).toBe('Vault empty')
  })
})

describe('attentionReasonText', () => {
  it('names every kind', () => {
    expect(attentionReasonText(item('bill_unconfirmed'))).toBe('Needs confirming')
    expect(attentionReasonText(item('reminder_pending'))).toBe('Reminder awaiting approval')
    expect(attentionReasonText(item('split_stale'))).toBe('Split out of date')
    expect(attentionReasonText(item('processing_failed'))).toBe('Could not read this file')
    expect(attentionReasonText(item('warranty_ending', { date: '2026-12-01' }))).toBe('Warranty ends 1 December 2026')
  })
})

describe('attentionTarget', () => {
  it('opens the exact panel for each kind', () => {
    expect(attentionTarget(item('bill_unconfirmed'))).toBe('/app/documents/d1#bill-review-heading')
    expect(attentionTarget(item('reminder_pending'))).toBe('/app/documents/d1#bill-reminder-heading')
    expect(attentionTarget(item('split_stale'))).toBe('/app/documents/d1#bill-split-heading')
    expect(attentionTarget(item('processing_failed'))).toBe('/app/documents/d1')
    expect(attentionTarget(item('warranty_ending', { date: '2026-12-01' }))).toBe('/app/documents/d1')
  })
})

describe('ledState and ledLabel', () => {
  const at = (attention: number, processing: number, total: number): Overview => ({ ...overview(attention), processing, counts: { total } })
  it('is empty when the vault holds nothing, whatever else is set', () => {
    expect(ledState(at(0, 0, 0))).toBe('empty')
    expect(ledLabel(at(0, 0, 0))).toBe('Vault empty')
  })
  it('puts attention before processing, and processing before clear', () => {
    expect(ledState(at(2, 3, 5))).toBe('attention')
    expect(ledState(at(0, 3, 5))).toBe('processing')
    expect(ledState(at(0, 0, 5))).toBe('clear')
  })
  it('words every state in sentence case with singular and plural', () => {
    expect(ledLabel(at(1, 0, 4))).toBe('1 needs your yes')
    expect(ledLabel(at(2, 1, 4))).toBe('2 need your yes')
    expect(ledLabel(at(0, 1, 4))).toBe('Reading 1 document')
    expect(ledLabel(at(0, 3, 4))).toBe('Reading 3 documents')
    expect(ledLabel(at(0, 0, 4))).toBe('All caught up')
  })
})

describe('markState', () => {
  it("gives the mascot's face from the LED state; done stays on the landing page", () => {
    expect(markState('attention')).toBe('needs-approval')
    expect(markState('processing')).toBe('working')
    expect(markState('clear')).toBe('idle')
    expect(markState('empty')).toBe('idle')
  })
})
