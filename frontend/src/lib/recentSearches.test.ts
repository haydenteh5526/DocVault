// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { addRecentSearch, clearRecentSearches, readRecentSearches } from './recentSearches'

afterEach(() => { vi.restoreAllMocks(); localStorage.clear() })

it('keeps five distinct trimmed searches per account, newest first', () => {
  for (const q of ['a', 'b', 'c', 'd', 'e', 'f', ' c ', ' ']) addRecentSearch('one', q)
  expect(readRecentSearches('one')).toEqual(['c', 'f', 'e', 'd', 'b'])
  expect(readRecentSearches('two')).toEqual([])
  clearRecentSearches('one')
  expect(readRecentSearches('one')).toEqual([])
})

it('never touches storage without an account', () => {
  const read = vi.spyOn(Storage.prototype, 'getItem')
  expect(addRecentSearch(null, 'private')).toEqual([])
  expect(readRecentSearches(null)).toEqual([])
  expect(read).not.toHaveBeenCalled()
  expect(localStorage.length).toBe(0)
})

it('ignores broken data and keeps only strings', () => {
  for (const value of ['{', '{}', 'null']) {
    localStorage.setItem('docvault-recent-searches:a', value)
    expect(readRecentSearches('a')).toEqual([])
  }
  localStorage.setItem('docvault-recent-searches:a', '[1,"gas",null,{}]')
  expect(readRecentSearches('a')).toEqual(['gas'])
})

it('works when storage throws', () => {
  const fail = () => { throw new Error('blocked') }
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(fail)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(fail)
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(fail)
  expect(readRecentSearches('a')).toEqual([])
  expect(addRecentSearch('a', 'gas')).toEqual(['gas'])
  clearRecentSearches('a')
})
