import { useEffect, useState } from 'react'

/** Follows a CSS media query. False where `matchMedia` is missing. */
export function useMediaQuery(query: string): boolean {
  const supported = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  const [matches, setMatches] = useState(() => (supported ? window.matchMedia(query).matches : false))
  useEffect(() => {
    if (!supported) return
    const list = window.matchMedia(query)
    const update = () => setMatches(list.matches)
    update()
    list.addEventListener('change', update)
    return () => list.removeEventListener('change', update)
  }, [query, supported])
  return matches
}

/** Below 1024 px: the phone layout, chosen by width only (plan PR 7, M6). */
export const PHONE = 'not all and (min-width: 1024px)'

/** True on the phone layout. */
export function usePhone(): boolean {
  return useMediaQuery(PHONE)
}
