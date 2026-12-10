import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useReducedMotion } from './useReducedMotion'

/** At most this many items fade up, 30 ms apart (plan PR 7, Revision 2 motion table). */
const MOST = 8
const STAGGER = 30
/** --dur-slow: one item's fade. */
const FADE = 340
/** From the first item starting to the last one arriving. */
export const ENTRANCE_MS = (MOST - 1) * STAGGER + FADE

/**
 * The first load of a list on this visit: its first eight items fade up 12 px, 30 ms apart. Pass the item keys once
 * the list has loaded (undefined while loading). Items that arrive later, from a background refetch, never animate,
 * and the class is dropped once the entrance is over so a re-sort cannot replay it. Nothing moves under reduced motion.
 */
export function useEntrance(keys: string[] | undefined) {
  const still = useReducedMotion()
  const first = useRef<string[] | null>(null)
  const [running, setRunning] = useState(false)
  if (keys && first.current === null) {
    first.current = keys.slice(0, MOST)
    if (!still && first.current.length) setRunning(true)
  }
  useEffect(() => {
    if (!running) return
    const timer = setTimeout(() => setRunning(false), ENTRANCE_MS)
    return () => clearTimeout(timer)
  }, [running])
  return (key: string): { className?: string; style?: CSSProperties } => {
    const at = running ? first.current!.indexOf(key) : -1
    return at < 0 ? {} : { className: 'list-enter', style: { '--i': at } as CSSProperties }
  }
}
