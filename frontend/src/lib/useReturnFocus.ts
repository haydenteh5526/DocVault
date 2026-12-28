import { useEffect, useRef, type RefObject } from 'react'
import { usePhone } from './useMediaQuery'

/**
 * Puts focus in a chat's message box after a reply, because the box is disabled while DocBot writes and loses it. Call the
 * returned function as a question is sent from the box or its Send button. Nothing happens if the owner has pressed or
 * focused anything since, if another chat is on screen, or on a phone, where it would open the keyboard.
 */
export function useReturnFocus(box: RefObject<HTMLElement | null>, busy: boolean, chat: string): () => void {
  const phone = usePhone()
  const from = useRef<string | null>(null)
  useEffect(() => {
    if (busy) {
      const moved = () => { from.current = null }
      document.addEventListener('focusin', moved)
      document.addEventListener('pointerdown', moved)
      return () => {
        document.removeEventListener('focusin', moved)
        document.removeEventListener('pointerdown', moved)
      }
    }
    if (from.current === chat && !phone) box.current?.focus({ preventScroll: true })
    from.current = null
    // Only the end of a reply gives focus back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy])
  return () => { from.current = chat }
}
