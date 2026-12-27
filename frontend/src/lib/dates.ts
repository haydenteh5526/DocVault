/**
 * Parse a server timestamp. The API sends UTC
 * timestamps without an offset, so a value without one is read as UTC.
 * Date-only values (a due date) are calendar dates, not instants: format those
 * with `timeZone: 'UTC'` instead (see formatBillDate).
 */
export function parseTimestamp(value: string): Date {
  const utc = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : value + 'Z'
  return new Date(utc)
}

const irishCalendar = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' })

/** Calendar date used by the server for warranties and reminders (YYYY-MM-DD). */
export function irishToday(now = Date.now()): string {
  return irishCalendar.format(now)
}

export function formatTimestamp(value: string): string {
  return parseTimestamp(value).toLocaleDateString('en-IE', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Dublin',
  })
}
