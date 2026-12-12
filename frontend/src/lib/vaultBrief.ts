import type { AttentionItem, Overview, UpcomingItem } from './api'
import { needYourYes } from './attention'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

function parseDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d)
}
export const fmtDayMonth = (iso: string) => { const d = parseDate(iso); return `${d.getDate()} ${MONTHS[d.getMonth()]}` }
export const fmtWeekdayDate = (iso: string) => { const d = parseDate(iso); return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}` }
export const fmtFullDate = (iso: string) => { const d = parseDate(iso); return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}` }

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

/** The server dates by Dublin, so a browser a day ahead can be sent yesterday; that stays in This week. */
export function ledgerWeek(iso: string, today: Date) {
  const end = startOfDay(today)
  end.setDate(end.getDate() + 6 - ((end.getDay() + 6) % 7))
  const t = parseDate(iso).getTime()
  if (t <= end.getTime()) return 'This week'
  if (t <= end.setDate(end.getDate() + 7)) return 'Next week'
  return 'Later'
}

function itemPhrase(item: AttentionItem): string {
  switch (item.kind) {
    case 'bill_unconfirmed': return `${item.title} to confirm`
    case 'reminder_pending': return `a reminder for ${item.title}`
    case 'split_stale': return `the split on ${item.title}`
    case 'processing_failed': return `${item.title} could not be read`
    case 'warranty_ending': return item.date ? `the warranty on ${item.title} ends ${fmtDayMonth(item.date)}` : `the warranty on ${item.title} is ending`
  }
}

function upcomingLine(upcoming: UpcomingItem[], today: Date): string {
  const week = upcoming.filter(item => parseDate(item.date) >= startOfDay(today) && ledgerWeek(item.date, today) === 'This week')
  if (week.length > 0) {
    const [first] = week
    const amount = first.amount_due ? ` €${first.amount_due}` : ''
    const join = first.kind === 'bill_due' ? ' due ' : ' on\u00A0'
    const more = week.length > 1 ? `; ${week.length - 1}\u00A0more` : ''
    return `This week: ${first.title}${amount}${join}${fmtWeekdayDate(first.date)}${more}.`
  }
  return `Next: ${upcoming[0].title} on\u00A0${fmtWeekdayDate(upcoming[0].date)}.`
}

/** Deterministic two-line vault brief in local calendar dates (weeks start Monday). */
export function vaultBrief(overview: Overview, today: Date): { line1: string; line2: string | null } {
  const n = overview.attention_count || overview.attention.length
  let line1: string
  let line2: string | null = null
  if (n > 0) {
    const first = overview.attention[0]
    line1 = first ? `${cap(itemPhrase(first))}${n > 1 ? `, and ${n - 1}\u00A0more` : ''}.` : `${needYourYes(n)}.`
    if (overview.upcoming.length > 0) line2 = upcomingLine(overview.upcoming, today)
  } else if (overview.upcoming.length > 0) {
    line1 = 'Nothing needs your yes.'
    line2 = upcomingLine(overview.upcoming, today)
  } else {
    line1 = 'Nothing needs you this week.'
    if (overview.next_after_window) line2 = `Next: ${overview.next_after_window.title} on\u00A0${fmtFullDate(overview.next_after_window.date)}.`
  }
  if (overview.processing > 0) {
    const reading = overview.processing === 1 ? 'Reading 1 new document.' : `Reading ${overview.processing} new documents.`
    line2 = line2 ? `${line2} ${reading}` : reading
  }
  return { line1, line2 }
}

/** Local-time greeting for the Overview's one h1. Never "Welcome back". */
export function greeting(now: Date, name?: string | null): string {
  const h = now.getHours()
  const base = h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 18 ? 'Good afternoon' : 'Good evening'
  const trimmed = name?.trim()
  return trimmed ? `${base}, ${trimmed}` : base
}
