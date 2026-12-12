import { describe, expect, it } from 'vitest'
import type { UpcomingItem } from './api'
import { attentionFixture, overviewFixture } from './overviewFixture'
import { greeting, vaultBrief } from './vaultBrief'

function upcoming(overrides: Partial<UpcomingItem> = {}): UpcomingItem {
  return {
    kind: 'bill_due',
    document_id: 'b1',
    title: 'Broadband bill',
    date: '2026-11-20',
    amount_due: '45.00',
    confirmed: false,
    source: null,
    ...overrides,
  }
}

describe('greeting', () => {
  const at = (h: number, m: number) => new Date(2026, 10, 19, h, m)

  it('switches at 05:00, 12:00 and 18:00', () => {
    expect(greeting(at(4, 59))).toBe('Good evening')
    expect(greeting(at(5, 0))).toBe('Good morning')
    expect(greeting(at(11, 59))).toBe('Good morning')
    expect(greeting(at(12, 0))).toBe('Good afternoon')
    expect(greeting(at(17, 59))).toBe('Good afternoon')
    expect(greeting(at(18, 0))).toBe('Good evening')
  })

  it('appends the display name when one exists and ignores blanks', () => {
    expect(greeting(at(9, 0), 'Hayden')).toBe('Good morning, Hayden')
    expect(greeting(at(14, 0), '  Aoife  ')).toBe('Good afternoon, Aoife')
    expect(greeting(at(20, 0), '')).toBe('Good evening')
    expect(greeting(at(20, 0), '   ')).toBe('Good evening')
    expect(greeting(at(20, 0), null)).toBe('Good evening')
  })
})

describe('vaultBrief', () => {
  // Thursday 19 November 2026
  const thu = new Date(2026, 10, 19, 10, 0)

  it('formats 1, 2 and 3 attention items without repeating the pill prefix (Revision 5)', () => {
    const one = overviewFixture({
      attention: [attentionFixture('bill_unconfirmed', 'b1', 'October broadband bill')],
    })
    expect(vaultBrief(one, thu)).toEqual({
      line1: 'October broadband bill to confirm.',
      line2: null,
    })

    const two = overviewFixture({
      attention: [
        attentionFixture('bill_unconfirmed', 'b1', 'October broadband bill'),
        attentionFixture('bill_unconfirmed', 'b2', 'Electricity bill'),
      ],
    })
    expect(vaultBrief(two, thu)).toEqual({
      line1: 'October broadband bill to confirm, and 1\u00A0more.',
      line2: null,
    })
    expect(vaultBrief(two, thu).line1).toContain('1\u00A0more')

    const three = overviewFixture({
      attention: [
        attentionFixture('bill_unconfirmed', 'b1', 'October broadband bill'),
        attentionFixture('reminder_pending', 'b2', 'Gas bill'),
        attentionFixture('split_stale', 'b3', 'Water bill'),
      ],
    })
    expect(vaultBrief(three, thu)).toEqual({
      line1: 'October broadband bill to confirm, and 2\u00A0more.',
      line2: null,
    })
  })

  it('uses each attention kind phrase capitalised at the start of line 1', () => {
    expect(vaultBrief(overviewFixture({ attention: [attentionFixture('bill_unconfirmed', 'd1', 'broadband bill')] }), thu).line1)
      .toBe('Broadband bill to confirm.')
    expect(vaultBrief(overviewFixture({ attention: [attentionFixture('reminder_pending', 'd1', 'Gas bill')] }), thu).line1)
      .toBe('A reminder for Gas bill.')
    expect(vaultBrief(overviewFixture({ attention: [attentionFixture('split_stale', 'd1', 'Electricity bill')] }), thu).line1)
      .toBe('The split on Electricity bill.')
    expect(vaultBrief(overviewFixture({ attention: [attentionFixture('processing_failed', 'd1', 'Blurry scan')] }), thu).line1)
      .toBe('Blurry scan could not be read.')
    expect(vaultBrief(overviewFixture({ attention: [attentionFixture('warranty_ending', 'd1', 'Dishwasher', { date: '2026-12-03' })] }), thu).line1)
      .toBe('The warranty on Dishwasher ends 3 Dec.')
  })

  it('builds line 2 for items this week vs later in the window, binding "on" to the date with NBSP', () => {
    const thisWeekOne = overviewFixture({
      counts: { total: 1 },
      upcoming: [upcoming({ title: 'Broadband', amount_due: '45.00', date: '2026-11-20' })],
    })
    expect(vaultBrief(thisWeekOne, thu)).toEqual({
      line1: 'Nothing needs your yes.',
      line2: 'This week: Broadband €45.00 due Fri 20 Nov.',
    })

    const thisWeekRenewal = overviewFixture({
      counts: { total: 1 },
      upcoming: [upcoming({ kind: 'renewal', title: 'Car insurance', amount_due: null, date: '2026-11-20' })],
    })
    expect(vaultBrief(thisWeekRenewal, thu).line2).toBe('This week: Car insurance on\u00A0Fri 20 Nov.')

    const thisWeekTwo = overviewFixture({
      attention: [attentionFixture('bill_unconfirmed', 'b1', 'Broadband')],
      upcoming: [
        upcoming({ title: 'Broadband', amount_due: '45.00', date: '2026-11-20' }),
        upcoming({ document_id: 'b2', title: 'Gas', amount_due: '80.00', date: '2026-11-22' }),
      ],
    })
    expect(vaultBrief(thisWeekTwo, thu)).toEqual({
      line1: 'Broadband to confirm.',
      line2: 'This week: Broadband €45.00 due Fri 20 Nov; 1\u00A0more.',
    })
    expect(vaultBrief(thisWeekTwo, thu).line2).toContain('1\u00A0more')

    const nextLater = overviewFixture({
      counts: { total: 1 },
      upcoming: [upcoming({ title: 'Electricity', amount_due: '123.47', date: '2026-11-26' })],
    })
    expect(vaultBrief(nextLater, thu)).toEqual({
      line1: 'Nothing needs your yes.',
      line2: 'Next: Electricity on\u00A0Thu 26 Nov.',
    })
  })

  it('respects the Sunday/Monday boundary with weeks starting Monday', () => {
    // Sunday 22 November 2026: Sunday is this week, Monday 23 November is next week.
    const sun = new Date(2026, 10, 22, 16, 30)
    expect(vaultBrief(overviewFixture({
      counts: { total: 1 },
      upcoming: [upcoming({ title: 'Sunday bill', amount_due: '30.00', date: '2026-11-22' })],
    }), sun).line2).toBe('This week: Sunday bill €30.00 due Sun 22 Nov.')

    expect(vaultBrief(overviewFixture({
      counts: { total: 1 },
      upcoming: [upcoming({ title: 'Monday bill', amount_due: '30.00', date: '2026-11-23' })],
    }), sun).line2).toBe('Next: Monday bill on\u00A0Mon 23 Nov.')

    // Monday 23 November 2026: Mon 23 to Sun 29 are this week, Mon 30 is next week.
    const mon = new Date(2026, 10, 23, 8, 0)
    expect(vaultBrief(overviewFixture({
      counts: { total: 1 },
      upcoming: [upcoming({ title: 'End-of-week bill', amount_due: '50.00', date: '2026-11-29' })],
    }), mon).line2).toBe('This week: End-of-week bill €50.00 due Sun 29 Nov.')

    expect(vaultBrief(overviewFixture({
      counts: { total: 1 },
      upcoming: [upcoming({ title: 'Next Monday bill', amount_due: '50.00', date: '2026-11-30' })],
    }), mon).line2).toBe('Next: Next Monday bill on\u00A0Mon 30 Nov.')
  })

  it('handles calm vaults with and without next_after_window', () => {
    const calmNone = overviewFixture({ counts: { total: 2 } })
    expect(vaultBrief(calmNone, thu)).toEqual({
      line1: 'Nothing needs you this week.',
      line2: null,
    })

    const calmNext = overviewFixture({
      counts: { total: 2 },
      next_after_window: upcoming({ kind: 'renewal', title: 'Car insurance', date: '2027-03-15', amount_due: null }),
    })
    expect(vaultBrief(calmNext, thu)).toEqual({
      line1: 'Nothing needs you this week.',
      line2: 'Next: Car insurance on\u00A015 Mar 2027.',
    })
  })

  it('never calls a date before today this week', () => {
    const early = upcoming({ title: 'Broadband', amount_due: '45.00', date: '2026-11-18' })
    expect(vaultBrief(overviewFixture({ counts: { total: 1 }, upcoming: [early] }), thu).line2).toBe('Next: Broadband on\u00A0Wed 18 Nov.')
  })

  it('appends or sets the processing suffix in any situation', () => {
    const calmOne = overviewFixture({ counts: { total: 1 }, processing: 1 })
    expect(vaultBrief(calmOne, thu)).toEqual({
      line1: 'Nothing needs you this week.',
      line2: 'Reading 1 new document.',
    })

    const withLine2 = overviewFixture({
      counts: { total: 3 },
      upcoming: [upcoming({ title: 'Broadband', amount_due: '45.00', date: '2026-11-20' })],
      processing: 2,
    })
    expect(vaultBrief(withLine2, thu)).toEqual({
      line1: 'Nothing needs your yes.',
      line2: 'This week: Broadband €45.00 due Fri 20 Nov. Reading 2 new documents.',
    })
  })
})
