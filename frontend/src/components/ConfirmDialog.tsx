import { useCallback, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import { Dialog, DialogContent, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CHAT_TITLE_MAX } from '@/lib/nameLimits'
import { usePhone } from '@/lib/useMediaQuery'
import { usePageSession } from '@/lib/session'
import { ActionSheet } from './phone/ActionSheet'
import { Sheet } from './phone/Sheet'
import { afterSheetCloses } from './phone/sheetStack'

const overlay = 'fixed inset-0 z-[110] bg-black/50'
const panel = 'fixed inset-x-4 top-[20%] z-[110] mx-auto max-w-sm rounded-2xl border bg-card p-5 shadow-lg'

/**
 * The app's own yes-or-no question, in place of window.confirm (plan PR 7, Revision 5): a small dialog on desktop,
 * an action sheet with a destructive choice and Cancel on a phone. `confirm` answers true only for that choice.
 * `dismiss` closes an open question and answers false, for when what it asks about is no longer on screen.
 * A question belongs to the page's session. Once that has ended, every answer is false.
 */
export function useConfirm(): [(message: string, confirmLabel?: string) => Promise<boolean>, ReactNode, () => void] {
  const phone = usePhone()
  const session = usePageSession()
  const [ask, setAsk] = useState<{ message: string; label: string } | null>(null)
  // The last question stays on screen while the sheet slides away.
  const shown = useRef({ message: '', label: 'Delete' })
  if (ask) shown.current = ask
  const answer = useRef<((yes: boolean) => void) | null>(null)
  const confirm = useCallback((message: string, label = 'Delete') => new Promise<boolean>(resolve => {
    answer.current?.(false)
    answer.current = resolve
    setAsk({ message, label })
  }), [])
  const reply = (yes: boolean) => {
    const resolve = answer.current
    answer.current = null
    setAsk(null)
    resolve?.(yes && session.isCurrent())
  }
  const dismiss = useCallback(() => {
    answer.current?.(false)
    answer.current = null
    setAsk(null)
  }, [])
  const { message, label } = shown.current
  const element = phone
    ? <ActionSheet open={ask !== null} onClose={() => setAsk(null)} title={message} warning
        actions={[{ label, destructive: true, onSelect: () => reply(true) }]} onDismiss={() => reply(false)}/>
    : <Dialog open={ask !== null} onOpenChange={open => { if (!open) reply(false) }}>
        <DialogPortal><DialogOverlay className={overlay}/>
          <DialogContent role="alertdialog" aria-describedby={undefined} className={panel}>
            <DialogTitle className="text-sm font-medium leading-relaxed [overflow-wrap:anywhere]">{message}</DialogTitle>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" onClick={() => reply(false)}>Cancel</Button>
              <Button variant="destructive" onClick={() => reply(true)}>{label}</Button>
            </div>
          </DialogContent>
        </DialogPortal>
      </Dialog>
  return [confirm, element, dismiss]
}

type TextAsk = { title: string; label: string; value: string; submitLabel?: string; maxLength?: number }

/**
 * The app's own text question, in place of window.prompt (plan PR 7, Revision 5): a dialog on desktop, a sheet that
 * fits its content on a phone. Answers the trimmed text, or null when cancelled. `dismiss` closes an open question and
 * answers null, for when what it asks about is no longer on screen. Once the page's session has ended, every answer is
 * null.
 */
export function useTextPrompt(): [(ask: TextAsk) => Promise<string | null>, ReactNode, () => void] {
  const phone = usePhone()
  const session = usePageSession()
  const [ask, setAsk] = useState<TextAsk | null>(null)
  const [text, setText] = useState('')
  const shown = useRef<TextAsk>({ title: '', label: '', value: '' })
  if (ask) shown.current = ask
  const answer = useRef<((value: string | null) => void) | null>(null)
  const prompt = useCallback((next: TextAsk) => new Promise<string | null>(resolve => {
    answer.current?.(null)
    answer.current = resolve
    setText(next.value)
    setAsk(next)
  }), [])
  const reply = (value: string | null) => {
    const resolve = answer.current
    answer.current = null
    setAsk(null)
    if (!resolve) return
    // On a phone the sheet gives back its history entry before the answer is acted on.
    // The session can end during that wait, so it is checked when the answer is given.
    const give = () => resolve(session.isCurrent() ? value : null)
    if (phone) void afterSheetCloses().then(give)
    else give()
  }
  const dismiss = useCallback(() => {
    answer.current?.(null)
    answer.current = null
    setAsk(null)
  }, [])
  const submit = (e: SyntheticEvent) => { e.preventDefault(); if (text.trim()) reply(text.trim()) }
  const { title, label, submitLabel = 'Save', maxLength = CHAT_TITLE_MAX } = shown.current
  const form = <form onSubmit={submit}>
    <Input aria-label={label} maxLength={maxLength} value={text} onChange={e => setText(e.target.value)} autoComplete="off"/>
    <div className="mt-4 flex justify-end gap-2">
      <Button type="button" variant="ghost" onClick={() => reply(null)}>Cancel</Button>
      <Button type="submit" disabled={!text.trim()}>{submitLabel}</Button>
    </div>
  </form>
  const element = phone
    ? <Sheet open={ask !== null} onClose={() => reply(null)} label={title} detent="fit">
        <div className="px-4"><p className="mb-3 font-semibold tracking-tight">{title}</p>{form}</div>
      </Sheet>
    : <Dialog open={ask !== null} onOpenChange={open => { if (!open) reply(null) }}>
        <DialogPortal><DialogOverlay className={overlay}/>
          <DialogContent aria-describedby={undefined} className={panel}>
            <DialogTitle className="mb-3 font-semibold tracking-tight">{title}</DialogTitle>
            {form}
          </DialogContent>
        </DialogPortal>
      </Dialog>
  return [prompt, element, dismiss]
}
