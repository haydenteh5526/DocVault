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
  return (
    <svg width="10" height="10" viewBox="0 0 16 16" aria-hidden="true" className={`shrink-0 ${pulse ? 'vault-led-pulse ' : ''}${className}`}>
      <circle cx="8" cy="8" r="8" fill={fills[state]} />
      {state === 'clear' && <path data-part="led-tick" d="M5 8.4l2.1 2.1L11 6" fill="none" stroke="#0B0B0C" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />}
      {state === 'attention' && <path data-part="led-bar" d="M8 4.5v7" stroke="#0B0B0C" strokeWidth="2" strokeLinecap="round" />}
    </svg>
  )
}
