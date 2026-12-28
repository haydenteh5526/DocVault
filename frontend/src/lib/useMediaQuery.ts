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

/** Keep layout switches in step with the browser's default text size. */
export const DOCUMENT_TABLE = '(min-width: 48rem)'
export const DESKTOP = '(min-width: 64rem)'
export const PHONE = 'not all and ' + DESKTOP
export const BILL_PREVIEW = '(min-width: 75rem)'
export const WIDE = '(min-width: 80rem)'
/** A phone layout this low scrolls a page as one (`.short-page` in phone.css). */
export const SHORT = 'not all and (min-height: 40rem)'

/** True on the phone layout. */
export function usePhone(): boolean {
  return useMediaQuery(PHONE)
}
