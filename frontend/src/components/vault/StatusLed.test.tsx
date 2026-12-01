// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { cleanup, render } from '@testing-library/react'
import { StatusLed } from './StatusLed'

function reducedMotion(matches: boolean) {
  window.matchMedia = vi.fn((media: string) => ({
    matches, media, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia
}

afterEach(cleanup)

describe('StatusLed', () => {
  it('draws a tick for clear and a bar for attention, so colour is never the only cue', () => {
    reducedMotion(false)
    const clear = render(<StatusLed state="clear" />)
    expect(clear.container.querySelector('[data-part="led-tick"]')).toBeInTheDocument()
    expect(clear.container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
    cleanup()
    const attention = render(<StatusLed state="attention" />)
    expect(attention.container.querySelector('[data-part="led-bar"]')).toBeInTheDocument()
    expect(attention.container.querySelector('[data-part="led-tick"]')).toBeNull()
  })

  it('pulses while processing, and not at all under reduced motion', () => {
    reducedMotion(false)
    expect(render(<StatusLed state="processing" />).container.querySelector('.vault-led-pulse')).toBeInTheDocument()
    cleanup()
    reducedMotion(true)
    expect(render(<StatusLed state="processing" />).container.querySelector('.vault-led-pulse')).toBeNull()
  })

  it('uses the SafeDoor light colours', () => {
    reducedMotion(true)
    const fill = (state: 'attention' | 'processing' | 'clear' | 'empty') => {
      const { container, unmount } = render(<StatusLed state={state} />)
      const value = container.querySelector('circle')?.getAttribute('fill')
      unmount()
      return value
    }
    expect([fill('attention'), fill('processing'), fill('clear'), fill('empty')])
      .toEqual(['var(--vault-led-amber)', 'var(--vault-led-blue)', 'var(--vault-led-emerald)', 'var(--vault-led-idle)'])
  })
})
