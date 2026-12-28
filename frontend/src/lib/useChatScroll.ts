import { useEffect, useRef } from 'react'
import type { AssistantAction } from './api'

interface ChatMessage {
  role: 'user' | 'assistant'
  action?: AssistantAction | null
}

const NO_CARD: AssistantAction['kind'][] = ['answer', 'question', 'declined']

/**
 * Keeps a chat at its end as messages arrive. A new reply with a card or steps that does not fit starts at its top
 * instead, so the owner reads the reply first, and what a card is about before reaching its buttons. A reopened chat
 * that does not fit ends at its last card or answer, with the steps below, so they never push a decision out of view.
 * Messages before `liveFrom` were loaded, not received.
 * Put `scroller` on the scrolling area (on a short screen the page around it scrolls instead, `.short-page` in phone.css), `newest` on the last message and `end` after it.
 */
/** On a short screen, the page that scrolls in place of the chat's own area. */
function shortPage(area: HTMLElement | null): HTMLElement | null {
  // The shell's own decision: a document that could not be read scrolls its page on any screen.
  return area?.closest<HTMLElement>('.short-screen .short-page') ?? null
}

/** The height a message can be read in: the part of the scrolling area that nothing stays over. */
function readableHeight(area: HTMLElement, message: HTMLElement): number {
  const page = shortPage(area)
  if (!page) return area.clientHeight
  const { scrollMarginTop, scrollMarginBottom } = getComputedStyle(message)
  return page.clientHeight - (parseFloat(scrollMarginTop) || 0) - (parseFloat(scrollMarginBottom) || 0)
}

export function useChatScroll(messages: ChatMessage[], loading: boolean, liveFrom: number) {
  const scroller = useRef<HTMLDivElement>(null)
  const newest = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // On a short screen an empty chat stays at the page's top, where it says what to ask.
    if (!end.current || (!messages.length && shortPage(scroller.current))) return
    const settle = () => {
      if (!end.current) return
      const behavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
      const last = messages[messages.length - 1]
      const reply = !loading && last?.role === 'assistant' ? last.action : null
      if (reply && newest.current && scroller.current) {
        const height = end.current.getBoundingClientRect().bottom - newest.current.getBoundingClientRect().top
        if (height > readableHeight(scroller.current, newest.current)) {
          const received = messages.length > liveFrom
          if (received && (!NO_CARD.includes(reply.kind) || reply.trace?.length)) {
            newest.current.scrollIntoView({ block: 'start', behavior })
            return
          }
          const beforeSteps = received ? null : newest.current.querySelector('[data-steps]')?.previousElementSibling
          if (beforeSteps) {
            beforeSteps.scrollIntoView({ block: 'end', behavior })
            return
          }
        }
      }
      end.current.scrollIntoView({ block: 'end', behavior })
    }
    settle()
    // Larger text wraps at other places when a font arrives after the scroll. On a short screen that can put the last
    // card's buttons under the message box, so the chat settles again, unless the owner has touched the page since.
    if (!shortPage(scroller.current) || document.fonts?.status !== 'loading') return
    let current = true
    const touches = ['pointerdown', 'wheel', 'touchstart', 'keydown', 'input'] as const
    const leave = () => {
      current = false
      touches.forEach(type => window.removeEventListener(type, leave))
    }
    touches.forEach(type => window.addEventListener(type, leave, { passive: true }))
    void document.fonts.ready.then(() => {
      if (current) settle()
      leave()
    })
    return leave
  }, [messages, loading, liveFrom])
  return { scroller, newest, end }
}
