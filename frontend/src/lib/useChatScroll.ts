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
 * Put `scroller` on the scrolling area, `newest` on the last message and `end` after it.
 */
export function useChatScroll(messages: ChatMessage[], loading: boolean, liveFrom: number) {
  const scroller = useRef<HTMLDivElement>(null)
  const newest = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!end.current) return
    const behavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    const last = messages[messages.length - 1]
    const reply = !loading && last?.role === 'assistant' ? last.action : null
    if (reply && newest.current && scroller.current) {
      const height = end.current.getBoundingClientRect().bottom - newest.current.getBoundingClientRect().top
      if (height > scroller.current.clientHeight) {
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
  }, [messages, loading, liveFrom])
  return { scroller, newest, end }
}
