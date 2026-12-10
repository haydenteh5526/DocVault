// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import { useEntrance, ENTRANCE_MS } from './useEntrance'

let reduce = false
beforeEach(() => {
  reduce = false
  window.matchMedia = vi.fn((query: string) => ({ matches: query.includes('reduced-motion') ? reduce : false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
})
afterEach(() => { cleanup(); vi.useRealTimers() })

function List({ items }: { items?: string[] }) {
  const enter = useEntrance(items)
  return <ul>{items?.map(item => <li key={item} {...enter(item)}>{item}</li>)}</ul>
}

describe('useEntrance (plan PR 7, Revision 2: first load of lists)', () => {
  it('fades up the first eight items, 30 ms apart, on the first load only', () => {
    const items = Array.from({ length: 10 }, (_, i) => 'doc ' + i)
    const { rerender } = render(<List />)
    rerender(<List items={items} />)
    const rows = screen.getAllByRole('listitem')
    expect(rows.slice(0, 8).every(row => row.classList.contains('list-enter'))).toBe(true)
    expect(rows[3].style.getPropertyValue('--i')).toBe('3')
    expect(rows[8]).not.toHaveClass('list-enter')
    expect(rows[9]).not.toHaveClass('list-enter')
  })

  it('never animates on a background refetch, and lets go of the class once the entrance is over', () => {
    vi.useFakeTimers()
    const { rerender } = render(<List items={['a', 'b']} />)
    rerender(<List items={['new', 'a', 'b']} />)
    expect(screen.getByText('new')).not.toHaveClass('list-enter')
    expect(screen.getByText('a')).toHaveClass('list-enter')
    act(() => { vi.advanceTimersByTime(ENTRANCE_MS + 10) })
    expect(document.querySelectorAll('.list-enter')).toHaveLength(0)
    rerender(<List items={['newer', 'new', 'a', 'b']} />)
    expect(document.querySelectorAll('.list-enter')).toHaveLength(0)
  })

  it('does nothing under reduced motion', () => {
    reduce = true
    render(<List items={['a', 'b']} />)
    expect(document.querySelectorAll('.list-enter')).toHaveLength(0)
  })

  it('lasts as long as the last of the eight takes to arrive', () => {
    expect(ENTRANCE_MS).toBe(7 * 30 + 340)
  })
})
