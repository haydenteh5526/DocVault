import { useState } from 'react'
import type { LedState } from '@/lib/attention'
import { useReducedMotion } from '@/lib/useReducedMotion'
import './vault.css'

const fills: Record<LedState, string> = {
  attention: 'var(--vault-led-amber)',
  processing: 'var(--vault-led-blue)',
  clear: 'var(--vault-led-emerald)',
  empty: 'var(--vault-led-idle)',
}

/** A 10 px status light. Always sits beside a text label: clear adds a tick, attention a bar. */
export function StatusLed({ state, className = '' }: { state: LedState; className?: string }) {
  const still = useReducedMotion()
  const pulse = state === 'processing' && !still
  // On a change the old colour stays underneath while the new light fades in over it (opacity only, Revision 2).
  const [shown, setShown] = useState(state)
  const [previous, setPrevious] = useState<LedState | null>(null)
  if (shown !== state) { setPrevious(still ? null : shown); setShown(state) }
  return (
    <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true" className={`shrink-0 ${pulse ? 'vault-led-pulse ' : ''}${className}`}>
      {previous && <circle data-part="led-prev" cx="8" cy="8" r="8" fill={fills[previous]} />}
      <g key={state} className={previous ? 'vault-led-fade' : undefined}>
        <circle cx="8" cy="8" r="8" fill={fills[state]} />
        {state === 'clear' && <path data-part="led-tick" d="M5 8.4l2.1 2.1L11 6" fill="none" stroke="var(--vault-led-glyph)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
        {state === 'attention' && <path data-part="led-bar" d="M8 4.5v7" stroke="var(--vault-led-glyph)" strokeWidth="2" strokeLinecap="round" />}
      </g>
    </svg>
  )
}
