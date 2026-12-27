import {
  Ban, BellPlus, Calculator, ChevronDown, CircleHelp, CircleStop, ClipboardCheck,
  FilePenLine, FileText, MessageSquare, ReceiptText, Search, TextSearch,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import type { TraceStep } from '@/lib/api'
import { ASSISTANT_NAME } from '@/lib/assistant'

const icons = {
  understood: MessageSquare,
  read_bill: ReceiptText,
  calculated: Calculator,
  proposed: BellPlus,
  drafted: FilePenLine,
  searched: Search,
  wrote: TextSearch,
  checked: ClipboardCheck,
  asked: CircleHelp,
  refused: Ban,
  stopped: CircleStop,
} satisfies Record<TraceStep['kind'], typeof Search>

interface Props {
  trace?: TraceStep[]
  latest: boolean
}

export function AssistantTrace({ trace, latest }: Props) {
  if (!trace?.length) return null
  return (
    <details open={latest} className="group/trace mt-1 min-w-0 text-sm [overflow-wrap:anywhere]">
      <summary className="flex min-h-6 w-fit max-w-full cursor-pointer list-none items-center gap-1.5 rounded-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring max-lg:min-h-11 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden="true" size={16} className="shrink-0 -rotate-90 group-open/trace:rotate-0" />
        How {ASSISTANT_NAME} did this · {trace.length} {trace.length === 1 ? 'step' : 'steps'}
      </summary>
      <ol className="space-y-2 pb-2">
        {trace.map(({ kind, text, documents }, index) => {
          const Icon = icons[kind]
          return (
            <li key={index} className="flex items-start gap-2">
              <Icon aria-hidden="true" size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                {text}
                {documents.map(({ id, title }) => (
                  <Link key={id} to={`/app/documents/${id}`} className="flex min-h-6 w-fit max-w-full items-center gap-1.5 rounded-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring max-lg:min-h-11 pointer-coarse:min-h-11">
                    <FileText aria-hidden="true" size={14} className="shrink-0" />
                    <span className="min-w-0">{title}</span>
                  </Link>
                ))}
              </div>
            </li>
          )
        })}
      </ol>
    </details>
  )
}
