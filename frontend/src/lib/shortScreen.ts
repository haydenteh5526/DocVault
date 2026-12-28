import { createContext, useContext, useEffect, useState } from 'react'

/**
 * How high the screen is, in rem so it follows the text size. `short` is under 40rem: a page scrolls as one
 * (`.short-page` in phone.css). `low` is under 20rem: nothing stays at the top or bottom of that page either.
 */
export type ScreenHeight = 'tall' | 'short' | 'low'

/** The shell's decision, for a page that has to place something differently. */
export const ScreenHeightContext = createContext<ScreenHeight>('tall')
export const useScreenHeight = () => useContext(ScreenHeightContext)

/** How long the height has to rest before it counts, and how often that is checked. A phone's keyboard takes a moment to close. */
const SETTLED_MS = 500
const CHECK_MS = 100

const NO_KEYBOARD = ['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']
/** The keyboard may be open: a field that takes text has focus. One that was just disabled can still be the active element. */
function editing() {
  const el = document.activeElement
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    return !el.matches(':disabled') && !el.readOnly && !NO_KEYBOARD.includes(el.type)
  }
  return el instanceof HTMLElement && el.isContentEditable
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
 * change while the owner types, so a change of height alone waits until no field is being edited, no finger is down and
 * the height has settled. It is checked while it waits, because no event tells of a field that is removed or disabled.
 * A change of width or text size counts at once.
 */
export function useShortScreen(): ScreenHeight {
  const [first] = useState(() => measure())
  const [height, setHeight] = useState(() => heightOf(first))
  useEffect(() => {
    let last = first
    let timer: ReturnType<typeof setInterval> | undefined
    let seen = 0
    let calm = 0
    let pressed = false
    const stop = () => { clearInterval(timer); timer = undefined }
    const decide = () => { stop(); last = measure(last); setHeight(heightOf(last)) }
    const check = () => {
      if (window.innerHeight === last.height) return stop()
      calm = window.innerHeight === seen && !pressed && !editing() ? calm + CHECK_MS : 0
      seen = window.innerHeight
      if (calm >= SETTLED_MS) decide()
    }
    const later = () => { calm = 0; timer ??= setInterval(check, CHECK_MS) }
    const changed = () => {
      const now = measure(last)
      if (now.width !== last.width || now.text !== last.text) decide()
      else later()
    }
    const down = () => { pressed = true }
    const up = () => { pressed = false }
    // A new text size doesn't resize the window, but it resizes this.
    const rem = document.body.appendChild(document.createElement('div'))
    rem.style.cssText = 'position: fixed; width: 1rem; height: 0; visibility: hidden'
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(changed)
    observer?.observe(rem)
    // Heard first, because menus stop some of these on their way up.
    const listeners = [['resize', changed], ['pointerdown', down], ['pointerup', up], ['pointercancel', up]] as const
    listeners.forEach(([type, run]) => window.addEventListener(type, run, true))
    changed()
    return () => {
      stop()
      observer?.disconnect()
      rem.remove()
      listeners.forEach(([type, run]) => window.removeEventListener(type, run, true))
    }
  }, [first])
  return height
}
