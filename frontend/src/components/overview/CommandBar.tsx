import { useState, type FormEvent } from 'react'
import { ArrowUp } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { Overview } from '@/lib/api'
import { DOCBOT_PATH } from '@/lib/assistant'
import { DocBotMark } from '../DocBotMark'

export function CommandBar({ calm, suggestions = [] }: { calm?: boolean; suggestions?: Overview['suggestions'] }) {
  const [question, setQuestion] = useState('')
  const navigate = useNavigate()
  const ready = Boolean(question.trim())

  function send(text: string) {
    const trimmed = text.trim()
    if (trimmed) navigate(DOCBOT_PATH, { state: { question: trimmed } })
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    send(question)
  }

  return (
    <div className={calm ? 'pb-6' : undefined}>
      <form onSubmit={onSubmit} className="vault-well flex min-h-[52px] items-center gap-3 narrow:gap-2 rounded-2xl py-1 pl-4 narrow:pl-2 pr-1 lg:pr-2">
        <DocBotMark variant="head" size={16} state="idle" />
        <input
          type="text"
          value={question}
          onChange={e => setQuestion(e.target.value)}
          placeholder="Ask DocBot…"
          aria-label="Ask DocBot"
          data-focus-ring="container"
          className="min-w-0 flex-1 bg-transparent text-sm text-[var(--vault-ink)] outline-none placeholder:text-[var(--vault-muted)]"
        />
        <button
          type="submit"
          aria-label="Send to DocBot"
          disabled={!ready}
          className="vault-send press flex size-11 shrink-0 items-center justify-center rounded-full lg:size-9"
        >
          <span className={`vault-send-dot flex size-9 items-center justify-center rounded-full border ${ready ? 'border-transparent bg-[var(--vault-ink)] text-[var(--vault-canvas)]' : 'border-[var(--vault-hairline)] text-[var(--vault-ink)]'}`}>
            <ArrowUp size={16} aria-hidden="true" />
          </span>
        </button>
      </form>
      {suggestions.length > 0 && <div role="group" aria-label="Suggestions" className="mt-3 flex flex-wrap gap-2">
        {suggestions.map(({ label, question }) => (
          <button key={question} type="button" onClick={() => send(question)} className="press inline-flex max-w-full items-center text-left wrap-anywhere rounded-full border border-[var(--vault-hairline)] px-3 narrow:rounded-2xl narrow:py-1.5 text-[0.8125rem] text-[var(--vault-ink-2)] hover:border-[var(--vault-well-edge-focus)] hover:text-[var(--vault-ink)] lg:h-7">
            {label}
          </button>
        ))}
      </div>}
    </div>
  )
}
