import { describe, expect, it } from 'vitest'
import { kindOf } from './kinds'

// The same labels as backend test_normalise_kind, plus the old keyword guesses classify_kind leaves unclassified.
describe('kindOf', () => {
  it.each([
    ['Bill', 'Bill'], ['  bill ', 'Bill'], ['warranty', 'Warranty'],
    ['Monthly bill', 'Bill'], ['Electricity bill', 'Bill'], ['Sales Receipt', 'Receipt'],
    ['Home insurance renewal notice', 'Insurance'], ['Instruction manual', 'Manual'],
    ['Extended warranty', 'Warranty'], ['Tenancy agreement', 'Contract'], ['Bin collection calendar', 'Other'],
    ['User Manual', null], ['Warranty Card', null], ['Quick Start Guide', null], ['Specification Sheet', null],
    ['', null], ['   ', null], [null, null],
  ])('reads %j as %j', (label, kind) => {
    expect(kindOf(label)).toBe(kind)
  })
})
