/**
 * The open sheets, top last (plan PR 7, 7b notes on Revisions 3 and 4). One Escape listener and one popstate
 * listener serve them all, so Escape and the browser's back close only the top sheet. Each sheet pushes a history
 * entry while open and takes it back when it closes some other way; a navigation made while that is happening waits
 * for it (`sheetHistorySettled`), so the browser's traversal can never land after the new page (review L6).
 */
type Entry = { id: number; close: () => void; pushed: boolean }

const stack: Entry[] = []
let nextId = 1
/** Pops this module asked for itself, which close nothing. */
let ownPops = 0
let pending: Promise<void> = Promise.resolve()
/** Resolves every promise handed out while backs were outstanding, so none is left hanging (review L1). */
const finishers: (() => void)[] = []
const waiting: (() => void)[] = []
/** A browser that never answers a back still lets waiting work go after this long (ms). */
const PATIENCE = 400

function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !stack.length) return
  // Capturing on window: the top sheet takes Escape before any page or menu listener sees it.
  e.stopPropagation()
  stack[stack.length - 1].close()
}

function onPop() {
  if (ownPops > 0) { ownPops--; if (ownPops === 0) settle(); return }
  const top = [...stack].reverse().find(entry => entry.pushed)
  if (top) { top.pushed = false; top.close() }
}

let listening = false
/** Installed once: a pop this module asked for can arrive after the last sheet has gone. */
function listen() {
  if (listening) return
  listening = true
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('popstate', onPop)
}

function settle() {
  finishers.splice(0).forEach(finish => finish())
  waiting.splice(0).forEach(run => run())
}

/** Puts a sheet on top. Its history entry is pushed once any entry being taken back has gone. */
export function openSheet(close: () => void): Entry {
  listen()
  const entry: Entry = { id: nextId++, close, pushed: false }
  stack.push(entry)
  void pending.then(() => {
    if (!stack.includes(entry)) return
    window.history.pushState({ ...window.history.state, sheet: entry.id }, '')
    entry.pushed = true
  })
  return entry
}

/** Takes a closed sheet off the stack, and its history entry back unless the browser's back or a navigation already did. */
export function closeSheet(entry: Entry) {
  const at = stack.indexOf(entry)
  if (at >= 0) stack.splice(at, 1)
  // Only the top entry can be taken back. Callers close one sheet before opening another, so a lower sheet never
  // closes under a higher one; if one did, its entry would stay and Back would need one extra press (review L2).
  const ours = entry.pushed && window.history.state?.sheet === entry.id
  entry.pushed = false
  if (ours) {
    ownPops++
    let done = false
    pending = new Promise<void>(resolve => {
      finishers.push(() => { done = true; resolve() })
      setTimeout(() => {
        if (done) return
        // No answer from the browser: stop expecting it, so a later real back is not swallowed.
        ownPops = Math.max(0, ownPops - 1)
        if (ownPops === 0) settle()
      }, PATIENCE)
    })
    window.history.back()
  } else if (!finishers.length) settle()
}

/** Resolves once no sheet is taking back its history entry. */
export function sheetHistorySettled(): Promise<void> {
  return pending
}

/** Resolves once the next sheet to close has given back its entry (or after a short wait if none closes). */
export function afterSheetCloses(): Promise<void> {
  return new Promise(resolve => {
    let done = false
    const run = () => { if (!done) { done = true; resolve() } }
    waiting.push(run)
    setTimeout(run, PATIENCE)
  })
}
