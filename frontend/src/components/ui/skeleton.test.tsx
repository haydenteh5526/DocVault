// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render } from '@testing-library/react'
import { Skeleton } from './skeleton'

describe('Skeleton (PR 7b design review round 2)', () => {
  it('uses a fill that stays visible on white at the bottom of the pulse, and the muted fill in dark mode', () => {
    const el = render(<Skeleton />).container.firstElementChild!
    expect(el).toHaveClass('skeleton', 'bg-foreground/[.08]', 'dark:bg-muted')
    expect(el).not.toHaveClass('bg-muted')
  })
})
