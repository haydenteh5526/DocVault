const sharedKey = 'docvault-recent-searches'
const key = (accountId: string) => sharedKey + ':' + accountId

export function discardSharedSearches() {
  // Never migrate the old list. Its owner is unknown.
  try { localStorage.removeItem(sharedKey) } catch { /* Storage is optional. */ }
}

export function readRecentSearches(accountId: string | null): string[] {
  if (!accountId) return []
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key(accountId)) ?? '[]')
    return Array.isArray(data) ? data.filter((item): item is string => typeof item === 'string').slice(0, 5) : []
  } catch {
    return []
  }
}

export function addRecentSearch(accountId: string | null, query: string): string[] {
  if (!accountId) return []
  const current = readRecentSearches(accountId)
  const trimmed = query.trim()
  if (!trimmed) return current
  const updated = [...new Set([trimmed, ...current])].slice(0, 5)
  try { localStorage.setItem(key(accountId), JSON.stringify(updated)) } catch { /* Keep the in-memory list. */ }
  return updated
}

export function clearRecentSearches(accountId: string | null) {
  if (!accountId) return
  try { localStorage.removeItem(key(accountId)) } catch { /* Sign-out must still work. */ }
}
