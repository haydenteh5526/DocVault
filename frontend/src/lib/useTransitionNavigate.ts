import { useCallback } from 'react'
import { flushSync } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { sheetHistorySettled } from '@/components/phone/sheetStack'

type TransitionDocument = Document & { startViewTransition?: (update: () => void | Promise<void>) => unknown }

/**
 * Navigates inside a page transition (the cross-fade in index.css) where the browser has the
 * View Transitions API and the visitor has not asked for reduced motion; everywhere else it
 * simply navigates. It does not use React Router's own viewTransition option, which only
 * works under a data router. A data router would not follow the history entries that the
 * browser tests add by hand (pushState plus popstate), so the app keeps <BrowserRouter>.
 */
export function useTransitionNavigate() {
  const navigate = useNavigate()
  return useCallback((to: string) => {
    const doc = document as TransitionDocument
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    // A sheet that closed with this tap takes back its history entry once React has run its cleanup. Navigating before
    // that traversal lands would let it undo the new page (review L6), so both paths wait for it.
    if (typeof doc.startViewTransition !== 'function' || reduced) {
      // The timeout lets the closing sheet's cleanup run first, so `sheetHistorySettled` covers it (review M1).
      setTimeout(() => void sheetHistorySettled().then(() => navigate(to)), 0)
      return
    }
    // The browser runs the update a frame later, by which time the cleanup has run.
    doc.startViewTransition(async () => { await sheetHistorySettled(); flushSync(() => navigate(to)) })
  }, [navigate])
}
