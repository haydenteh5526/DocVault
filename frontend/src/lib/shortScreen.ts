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

/** The browser's own bars are lower than this, and a keyboard is higher. */
const KEYBOARD = 160
/** The height of those bars, last seen upright, last seen on the side, and last seen at all. */
type Bars = { upright?: number; side?: number; last?: number }

function measure(bars: Bars, before?: Measured): Measured {
  const width = window.innerWidth
  const text = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  let height = window.innerHeight
  // Only a phone or tablet has such a keyboard: its main pointer is a finger, and its window is as wide as the page.
  const phone = window.outerWidth === width && window.matchMedia?.('(pointer: coarse)').matches
  const direction = window.outerWidth > window.outerHeight ? 'side' : 'upright'
  const missing = window.outerHeight - height
  if (!editing()) {
    if (phone && missing < KEYBOARD) bars[direction] = bars.last = missing
  } else if (before?.width === width) height = Math.max(height, before.height)
  // The window doesn't shrink with the keyboard, so without it the page is the window less the bars. Before any were seen,
  // a small difference is only bars, and with a keyboard they are taken as 100 px.
  else if (phone) height = Math.max(height, window.outerHeight - (bars[direction] ?? bars.last ?? (missing < KEYBOARD ? missing : 100)))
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
  const [bars] = useState<Bars>(() => ({}))
  const [first] = useState(() => measure(bars))
  const [height, setHeight] = useState(() => heightOf(first))
  useEffect(() => {
    let last = first
    let timer: ReturnType<typeof setInterval> | undefined
    let seen = 0
    let calm = 0
    // Fingers and pens that are down. A mouse button can be let go outside the window, and opens no keyboard.
    const pressed = new Set<number>()
    const stop = () => { clearInterval(timer); timer = undefined }
    const decide = () => {
      last = measure(bars, last)
      setHeight(heightOf(last))
      // With a field being edited, the height decided on can still be the one from before it.
      later()
    }
    const check = () => {
      if (window.innerHeight === last.height) return stop()
      calm = window.innerHeight === seen && !pressed.size && !editing() ? calm + CHECK_MS : 0
      seen = window.innerHeight
      if (calm >= SETTLED_MS) decide()
    }
    const later = () => {
      calm = 0
      if (window.innerHeight === last.height) stop()
      else timer ??= setInterval(check, CHECK_MS)
    }
    const changed = () => {
      const now = measure(bars, last)
      if (now.width !== last.width || now.text !== last.text) decide()
      else later()
    }
    const down = ({ pointerId, pointerType }: PointerEvent) => { if (pointerType !== 'mouse') pressed.add(pointerId) }
    const up = ({ pointerId }: PointerEvent) => { pressed.delete(pointerId) }
    // After these a press may never be heard to end. A field's own blur passes here too, and isn't one of them.
    const away = ({ type, target }: Event) => { if (type !== 'blur' || !(target instanceof Node)) pressed.clear() }
    // A new text size doesn't resize the window, but it resizes this.
    const rem = document.body.appendChild(document.createElement('div'))
    rem.style.cssText = 'position: fixed; width: 1rem; height: 0; visibility: hidden'
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(changed)
    observer?.observe(rem)
    // Heard first, because menus stop some of these on their way up.
    const listening = new AbortController()
    const options = { capture: true, signal: listening.signal }
    window.addEventListener('resize', changed, options)
    window.addEventListener('pointerdown', down, options)
    for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, up, options)
    for (const type of ['blur', 'contextmenu', 'visibilitychange']) window.addEventListener(type, away, options)
    changed()
    return () => {
      stop()
      observer?.disconnect()
      rem.remove()
      listening.abort()
    }
  }, [first, bars])
  return height
}
