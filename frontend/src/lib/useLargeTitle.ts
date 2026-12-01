import { useEffect, useState } from 'react'

/**
 * Follows the page's large title (`h1[data-large-title]`) for the phone navigation bar: `collapsed` once it
 * has scrolled out of view. A pushed screen marks its heading `data-nav-title` instead, shown inline at once.
 */
export function useLargeTitle(pathname: string): { title: string; collapsed: boolean } {
  const [state, setState] = useState({ title: '', collapsed: false })
  useEffect(() => {
    let current: Element | null = null
    let observer: IntersectionObserver | null = null
    const find = () => {
      const el = document.querySelector('#content [data-large-title], #content [data-nav-title]')
      const title = el?.textContent?.trim() ?? ''
      if (el === current) { setState(s => s.title === title ? s : { ...s, title }); return }
      observer?.disconnect()
      observer = null
      current = el
      const large = !!el?.hasAttribute('data-large-title')
      setState({ title, collapsed: !!el && !large })
      if (el && large && typeof IntersectionObserver !== 'undefined') {
        observer = new IntersectionObserver(([entry]) => setState(s => ({ ...s, collapsed: !entry.isIntersecting })))
        observer.observe(el)
      }
    }
    find()
    // Pages load lazily and rename themselves (a folder's name), so look again whenever the page changes.
    const mutations = new MutationObserver(find)
    mutations.observe(document.getElementById('content') ?? document.body, { childList: true, subtree: true, characterData: true })
    return () => { mutations.disconnect(); observer?.disconnect() }
  }, [pathname])
  return state
}
