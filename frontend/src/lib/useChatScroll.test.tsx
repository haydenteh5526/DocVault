// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatScroll } from './useChatScroll'

const message = { role: 'assistant' as const, action: null }
const messages = [message]
const empty: typeof messages = []
const scroll = vi.fn()
let fontsReady = () => {}

function Chat({ shell, list = messages }: { shell: string; list?: typeof messages }) {
  const chat = useChatScroll(list, false, list.length)
  // As a failed document does at every size: its page scrolls, though the screen isn't short.
  return <div className={shell}><div className="short-page" style={{ overflowY: 'auto' }}>
    <div ref={chat.scroller} style={{ overflowY: 'auto' }}><div ref={chat.newest}/><div ref={chat.end}/></div>
  </div></div>
}

beforeEach(() => {
  scroll.mockClear()
  Element.prototype.scrollIntoView = scroll
  const ready = new Promise<void>(resolve => { fontsReady = resolve })
  Object.defineProperty(document, 'fonts', { configurable: true, value: { status: 'loading', ready } })
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); Reflect.deleteProperty(document, 'fonts') })
const arrive = () => act(async () => { fontsReady(); await Promise.resolve() })

describe('a chat on a short screen', () => {
  it('settles again when a font arrives after the first scroll', async () => {
    render(<Chat shell="phone short-screen" />)
    expect(scroll).toHaveBeenCalledTimes(1)
    await arrive()
    expect(scroll).toHaveBeenCalledTimes(2)
  })

  it.each(['pointerdown', 'wheel', 'touchstart', 'keydown', 'input'])('stays where it is after the owner has touched the page: %s', async type => {
    render(<Chat shell="phone short-screen" />)
    act(() => { window.dispatchEvent(new Event(type)) })
    await arrive()
    expect(scroll).toHaveBeenCalledTimes(1)
  })

  it.each([['the fonts are in', arrive], ['the owner touches the page', async () => { window.dispatchEvent(new Event('input')) }]])('stops listening once %s', async (_, end) => {
    const added = vi.spyOn(window, 'addEventListener')
    const removed = vi.spyOn(window, 'removeEventListener')
    render(<Chat shell="phone short-screen" />)
    const types = added.mock.calls.map(([type]) => type).filter(type => ['pointerdown', 'wheel', 'touchstart', 'keydown', 'input'].includes(type))
    expect(types).toHaveLength(5)
    await end()
    expect(removed.mock.calls.map(([type]) => type)).toEqual(expect.arrayContaining(types))
  })

  it('leaves an empty chat at the top of the page', () => {
    render(<Chat shell="phone short-screen" list={empty} />)
    expect(scroll).not.toHaveBeenCalled()
  })
})

describe('a chat on a screen that is not short, though its page scrolls (a document that could not be read)', () => {
  it('scrolls once, and an empty chat to its end', async () => {
    const { unmount } = render(<Chat shell="phone" />)
    await arrive()
    expect(scroll).toHaveBeenCalledTimes(1)
    unmount()
    render(<Chat shell="phone" list={empty} />)
    expect(scroll).toHaveBeenCalledTimes(2)
  })
})
