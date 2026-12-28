/**
 * A date counted from today in Ireland, as the server counts it: `iso` for the API and `text` as the pages write it.
 * A reminder in the chat needs a bill that isn't overdue, so those tests can't use a fixed due date.
 */
export function dublinDate(days: number): { iso: string; text: string } {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Dublin' }).format(new Date()).split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + days));
  return {
    iso: date.toISOString().slice(0, 10),
    text: `${date.getUTCDate()} ${date.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' })} ${date.getUTCFullYear()}`,
  };
}
