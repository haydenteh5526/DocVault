// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useShortScreen } from './shortScreen'

let text = 16
let finger = true
const realStyle = window.getComputedStyle.bind(window)

function size(width: number, height: number, outer: [number, number] = [0, 0]) {
  Object.assign(window, { innerWidth: width, innerHeight: height, outerWidth: outer[0], outerHeight: outer[1] })
  act(() => { window.dispatchEvent(new Event('resize')) })
}
const settle = () => act(() => { vi.advanceTimersByTime(600) })
/** A pointer event, which jsdom may not have. */
const point = (type: string, pointerType = 'touch', pointerId = 1) => act(() => { window.dispatchEvent(Object.assign(new Event(type), { pointerType, pointerId })) })
const shown = () => screen.getByTestId('shell').textContent

function Shell() {
  return <div><output data-testid="shell">{useShortScreen()}</output><textarea aria-label="Box" /><input type="checkbox" aria-label="Tick" /><button>Idea</button></div>
}

beforeEach(() => {
  vi.useFakeTimers()
  text = 16
  finger = true
  window.matchMedia = vi.fn((query: string) => ({ matches: query === '(pointer: coarse)' && finger })) as unknown as typeof window.matchMedia
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => el === document.documentElement ? { fontSize: text + 'px' } as CSSStyleDeclaration : realStyle(el, pseudo))
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); document.body.innerHTML = '' })

describe('whether a screen is short', () => {
  it.each([
    [390, 844, 16, 'tall'], [320, 700, 16, 'tall'], [320, 640, 16, 'tall'], [320, 639, 16, 'short'], [320, 568, 16, 'short'], [844, 390, 16, 'short'],
    [390, 844, 24, 'short'], [390, 844, 32, 'short'], [844, 390, 32, 'low'],
  ])('%i×%i with %i px text is %s', (width, height, px, expected) => {
    text = px
    size(width, height)
    render(<Shell />)
    expect(shown()).toBe(expected)
  })

  it('does not change with the height while a field has focus, and does once the field and the height are done', () => {
    size(390, 844)
    render(<Shell />)
    act(() => screen.getByLabelText('Box').focus())
    size(390, 508)
    settle()
    expect(shown()).toBe('tall')
    act(() => screen.getByLabelText('Box').blur())
    // The keyboard is still closing.
    act(() => { vi.advanceTimersByTime(300) })
    size(390, 844)
    settle()
    expect(shown()).toBe('tall')
    size(390, 508)
    settle()
    expect(shown()).toBe('short')
  })

  it.each([
    ['removed', (field: HTMLTextAreaElement) => field.remove()],
    ['disabled', (field: HTMLTextAreaElement) => { field.disabled = true }],
    ['made read-only', (field: HTMLTextAreaElement) => { field.readOnly = true }],
  ])('decides a waiting height when the field is %s, which no event reports', (_, end) => {
    size(390, 844)
    render(<Shell />)
    const field = document.body.appendChild(document.createElement('textarea'))
    act(() => field.focus())
    size(390, 508)
    settle()
    expect(shown()).toBe('tall')
    act(() => end(field))
    act(() => { vi.advanceTimersByTime(300) })
    expect(shown()).toBe('tall')
    settle()
    expect(shown()).toBe('short')
  })

  it('goes on waiting when focus moves to another field', () => {
    size(390, 844)
    render(<Shell />)
    act(() => screen.getByLabelText('Box').focus())
    size(390, 508)
    const other = document.body.appendChild(document.createElement('input'))
    act(() => other.focus())
    settle()
    expect(shown()).toBe('tall')
  })

  it('checks nothing while nothing waits', () => {
    size(390, 844)
    render(<Shell />)
    settle()
    expect(vi.getTimerCount()).toBe(0)
    act(() => screen.getByLabelText('Box').focus())
    settle()
    expect(vi.getTimerCount()).toBe(0)
    size(390, 508)
    settle()
    expect(vi.getTimerCount()).toBe(1)
    // The keyboard closed, and the height is what it was.
    size(390, 844)
    settle()
    expect(vi.getTimerCount()).toBe(0)
    size(390, 508)
    cleanup()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the bars in place on a short screen too', () => {
    text = 32
    size(390, 844)
    render(<Shell />)
    act(() => screen.getByLabelText('Box').focus())
    size(390, 508)
    settle()
    expect(shown()).toBe('short')
  })

  it('follows the width and the text size at once, even while a field has focus, without counting the keyboard', () => {
    size(390, 844)
    render(<Shell />)
    act(() => screen.getByLabelText('Box').focus())
    size(390, 508)
    text = 24
    size(390, 508)
    expect(shown()).toBe('short')
    text = 16
    size(390, 508)
    expect(shown()).toBe('tall')
    size(844, 200)
    expect(shown()).toBe('low')
  })

  it('never changes under a finger', () => {
    size(390, 844)
    render(<Shell />)
    act(() => screen.getByLabelText('Box').focus())
    size(390, 508)
    point('pointerdown')
    act(() => screen.getByText('Idea').focus())
    settle()
    expect(shown()).toBe('tall')
    point('pointerup')
    size(390, 844)
    settle()
    expect(shown()).toBe('tall')
  })

  it.each([
    ['the finger lifts', () => point('pointerup')],
    ['the press is cancelled', () => point('pointercancel')],
    ['a context menu opens', () => act(() => { document.body.dispatchEvent(new Event('contextmenu', { bubbles: true })) })],
    ['the window is left', () => act(() => { window.dispatchEvent(new Event('blur')) })],
    ['the tab is left', () => act(() => { document.dispatchEvent(new Event('visibilitychange', { bubbles: true })) })],
  ])('decides a waiting height once %s', (_, end) => {
    size(390, 844)
    render(<Shell />)
    point('pointerdown')
    size(390, 508)
    settle()
    expect(shown()).toBe('tall')
    end()
    settle()
    expect(shown()).toBe('short')
  })

  it('goes on waiting while a second finger is down, or when only a field loses focus under the first', () => {
    size(390, 844)
    render(<Shell />)
    act(() => screen.getByLabelText('Box').focus())
    point('pointerdown')
    point('pointerdown', 'touch', 2)
    size(390, 508)
    act(() => screen.getByLabelText('Box').blur())
    point('pointerup')
    settle()
    expect(shown()).toBe('tall')
    point('pointerup', 'touch', 2)
    settle()
    expect(shown()).toBe('short')
  })

  it('does not count a mouse button, which can be let go outside the window', () => {
    size(390, 844)
    render(<Shell />)
    point('pointerdown', 'mouse')
    size(390, 508)
    settle()
    expect(shown()).toBe('short')
  })

  it('starts from the height without the keyboard when the browser gives it', () => {
    document.body.innerHTML = '<input id="early">'
    document.getElementById('early')!.focus()
    size(390, 508, [390, 844])
    render(<Shell />)
    expect(shown()).toBe('tall')
  })

  // A 375×667 phone whose browser shows 100 px of bars: the page is 567 px high, so it is short.
  it.each([['without a keyboard', 567], ['with a 260 px keyboard', 307]])('does not count the browser\'s bars as page height when it opens with a field focused, %s', (_, height) => {
    document.body.innerHTML = '<input id="early">'
    document.getElementById('early')!.focus()
    size(375, height, [375, 667])
    render(<Shell />)
    expect(shown()).toBe('short')
  })

  it('uses the bars it has seen when the phone is turned while typing, and the ones of that direction if it has them', () => {
    size(375, 567, [375, 667])
    render(<Shell />)
    act(() => screen.getByLabelText('Box').focus())
    size(375, 307, [375, 667])
    // 375 px less the 100 px of bars seen so far is under 20rem.
    size(667, 100, [667, 375])
    expect(shown()).toBe('low')
    act(() => screen.getByLabelText('Box').blur())
    size(667, 335, [667, 375])
    settle()
    expect(shown()).toBe('short')
    size(375, 567, [375, 667])
    act(() => screen.getByLabelText('Box').focus())
    size(375, 307, [375, 667])
    // On its side the bars were 40 px, which leaves 335 px.
    size(667, 100, [667, 375])
    expect(shown()).toBe('short')
  })

  it('does not take a keyboard that is still closing for bars', () => {
    size(375, 647, [375, 667])
    render(<Shell />)
    act(() => screen.getByLabelText('Box').focus())
    size(375, 387, [375, 667])
    act(() => screen.getByLabelText('Box').blur())
    size(375, 400, [375, 667])
    act(() => screen.getByLabelText('Box').focus())
    size(667, 100, [667, 375])
    expect(shown()).toBe('short')
  })

  it('takes a desktop window at its own height, though the window with its bars is higher', () => {
    finger = false
    document.body.innerHTML = '<input id="early">'
    document.getElementById('early')!.focus()
    size(900, 600, [900, 700])
    render(<Shell />)
    expect(shown()).toBe('short')
    size(800, 610, [800, 710])
    expect(shown()).toBe('short')
  })

  it('otherwise stays as it is until the field loses focus', () => {
    document.body.innerHTML = '<input id="early">'
    document.getElementById('early')!.focus()
    size(390, 508, [390, 508])
    render(<Shell />)
    expect(shown()).toBe('short')
    size(390, 844, [390, 844])
    settle()
    expect(shown()).toBe('short')
    act(() => document.getElementById('early')!.blur())
    settle()
    expect(shown()).toBe('tall')
  })

  it('does not count a tick box as a field that opens the keyboard', () => {
    size(390, 844)
    render(<Shell />)
    act(() => screen.getByLabelText('Tick').focus())
    size(390, 508)
    settle()
    expect(shown()).toBe('short')
  })
})
