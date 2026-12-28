import { sendDeletesOnClose } from './api'

interface WaitingDelete {
  /** Still the same account and list as when the owner pressed Delete. */
  current: () => boolean
  /** The delete is being sent now, so its timer and Undo must stop. */
  sending: () => void
  /** Only reached if the browser kept the page and the owner came back to it. */
  settled: (deleted: boolean) => void
}

/** Deletes whose Undo is still on screen, by document. They outlive the Documents page, but not this page load. */
const waiting = new Map<string, WaitingDelete>()

/** Hold a delete that can still be undone. Call the answer once it is undone or its time is up. */
export function holdDelete(id: string, held: WaitingDelete): () => void {
  waiting.set(id, held)
  return () => { if (waiting.get(id) === held) waiting.delete(id) }
}

// "pagehide" comes when the page is closed, reloaded or left for another site, not when only the tab changes.
window.addEventListener('pagehide', () => {
  const ready = [...waiting].filter(([, held]) => held.current())
  waiting.clear()
  if (!ready.length) return
  for (const [, held] of ready) held.sending()
  const settle = (deleted: boolean) => { for (const [, held] of ready) held.settled(deleted) }
  sendDeletesOnClose(ready.map(([id]) => id)).then(settle, () => settle(false))
})
