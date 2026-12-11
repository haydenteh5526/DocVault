import { useState, type FormEvent } from 'react'
import { ArrowUp } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { DOCBOT_PATH } from '@/lib/assistant'
import { DocBotMark } from '../DocBotMark'

const CHIPS = ['When is my next bill due?', 'Which warranties end this year?', 'What does my insurance cover?']

export function CommandBar({ calm }: { calm?: boolean }) {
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
      <form onSubmit={onSubmit} className="vault-well flex min-h-[52px] items-center gap-3 rounded-2xl py-1 pl-4 pr-1 lg:pr-2">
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
      <div className="mt-3 flex flex-wrap gap-2">
        {CHIPS.map(chip => (
          <button key={chip} type="button" onClick={() => send(chip)} className="press inline-flex items-center rounded-full border border-[var(--vault-hairline)] px-3 text-[13px] text-[var(--vault-ink-2)] hover:border-[var(--vault-well-edge-focus)] hover:text-[var(--vault-ink)] lg:h-7">
            {chip}
          </button>
        ))}
      </div>
    </div>
  )
}
