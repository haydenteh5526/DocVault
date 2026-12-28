import { describe, it, expect } from 'vitest'
import { daysUntil, warrantyState, relativeTime } from './format'

const NOW = new Date('2026-07-22T12:00:00Z').getTime()
const day = 24 * 60 * 60 * 1000

describe('daysUntil', () => {
  it('includes the 30th day from Irish midnight in the upcoming list and expiring badge', () => {
    const now = Date.parse('2026-07-01T00:30:00+01:00')
    expect(daysUntil('2026-07-31', now)).toBe(30)
    expect(warrantyState(daysUntil('2026-07-31', now))).toBe('expiring')
    expect(warrantyState(daysUntil('2026-08-01', now))).toBe('active')
  })
  it('returns null for no date', () => {
    expect(daysUntil(null, NOW)).toBeNull()
  })
  it('returns positive days for a future date', () => {
    expect(daysUntil(new Date(NOW + 10 * day).toISOString(), NOW)).toBe(10)
  })
  it('returns negative days for a past date', () => {
    expect(daysUntil(new Date(NOW - 5 * day).toISOString(), NOW)).toBeLessThan(0)
  })
})

describe('warrantyState', () => {
  it('none when no expiry', () => {
    expect(warrantyState(null)).toBe('none')
  })
  it('expired when past', () => {
    expect(warrantyState(-1)).toBe('expired')
  })
  it('expiring when within 30 days', () => {
    expect(warrantyState(10)).toBe('expiring')
  })
  it('active when more than 30 days out', () => {
    expect(warrantyState(90)).toBe('active')
  })
})

describe('relativeTime', () => {
  it('just now for < 1 min', () => {
    expect(relativeTime(new Date(NOW - 30 * 1000), NOW)).toBe('just now')
  })
  it('minutes ago', () => {
    expect(relativeTime(new Date(NOW - 5 * 60 * 1000), NOW)).toBe('5m ago')
  })
  it('hours ago', () => {
    expect(relativeTime(new Date(NOW - 3 * 60 * 60 * 1000), NOW)).toBe('3h ago')
  })
})
