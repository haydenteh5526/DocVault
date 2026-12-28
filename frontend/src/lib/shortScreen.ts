import { createContext, useContext, useEffect, useState } from 'react'

/**
 * How high the screen is, in rem so it follows the text size. `short` is under 40rem: a page scrolls as one
 * (`.short-page` in phone.css). `low` is under 20rem: nothing stays at the top or bottom of that page either.
 */
export type ScreenHeight = 'tall' | 'short' | 'low'

/** The shell's decision, for a page that has to place something differently. */
export const ScreenHeightContext = createContext<ScreenHeight>('tall')
export const useScreenHeight = () => useContext(ScreenHeightContext)

/** How long the height has to rest before it counts. A phone's keyboard takes a moment to close. */
const SETTLED_MS = 500

const NO_KEYBOARD = ['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']
/** The keyboard may be open: a field that takes text has focus. */
function editing() {
  const el = document.activeElement
  return el instanceof HTMLInputElement ? !NO_KEYBOARD.includes(el.type)
    : el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)
}

interface Measured { width: number; text: number; height: number }

function measure(before?: Measured): Measured {
  const width = window.innerWidth
  const text = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  let height = window.innerHeight
  if (editing()) {
    if (before?.width === width) height = Math.max(height, before.height)
    // The window itself doesn't shrink with the keyboard. It says so only where it is as wide as the page, as on a phone.
    else if (window.outerWidth === width) height = Math.max(height, window.outerHeight)
  }
  return { width, text, height }
}

const heightOf = ({ height, text }: Measured): ScreenHeight => height < 20 * text ? 'low' : height < 40 * text ? 'short' : 'tall'

/**
 * Decides it for the whole app, once, in the shell. A phone's keyboard makes the page shorter, and the layout must not
 * change while the owner types, so a change of height alone waits until no field has focus, no finger is down and the
 * height has settled. A change of width or text size counts at once.
 */
export function useShortScreen(): ScreenHeight {
  const [first] = useState(() => measure())
  const [height, setHeight] = useState(() => heightOf(first))
  useEffect(() => {
    let last = first
    let timer: ReturnType<typeof setTimeout> | undefined
    let pressed = false
    const decide = () => { last = measure(last); setHeight(heightOf(last)) }
    const later = () => {
      clearTimeout(timer)
      timer = setTimeout(() => { if (!pressed && !editing()) decide() }, SETTLED_MS)
    }
    const changed = () => {
      const now = measure(last)
      if (now.width !== last.width || now.text !== last.text) decide()
      else later()
    }
    const down = () => { pressed = true }
    const up = () => { pressed = false; later() }
    // A new text size doesn't resize the window, but it resizes this.
    const rem = document.body.appendChild(document.createElement('div'))
    rem.style.cssText = 'position: fixed; width: 1rem; height: 0; visibility: hidden'
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(changed)
    observer?.observe(rem)
    // Heard first, because menus stop some of these on their way up.
    const listeners = [['resize', changed], ['focusout', later], ['pointerdown', down], ['pointerup', up], ['pointercancel', up]] as const
    listeners.forEach(([type, run]) => window.addEventListener(type, run, true))
    changed()
    return () => {
      clearTimeout(timer)
      observer?.disconnect()
      rem.remove()
      listeners.forEach(([type, run]) => window.removeEventListener(type, run, true))
    }
  }, [first])
  return height
}
