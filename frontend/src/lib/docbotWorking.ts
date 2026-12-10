import { useSyncExternalStore } from 'react'

/** Whether DocBot is writing a reply, shared so the phone top bar can say "Working" like DocBot's own header. */
let working = false
const listeners = new Set<() => void>()

export function setDocBotWorking(value: boolean) {
  if (value === working) return
  working = value
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useDocBotWorking(): boolean {
  return useSyncExternalStore(subscribe, () => working)
}
