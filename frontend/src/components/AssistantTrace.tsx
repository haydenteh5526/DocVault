import type { MouseEvent } from 'react'
import {
  Ban, BellPlus, Calculator, ChevronDown, CircleHelp, CircleStop, Clipboard, ClipboardX,
  FilePenLine, FileText, MessageSquare, PenLine, ReceiptText, Search, Settings,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import type { TraceStep } from '@/lib/api'
import { ASSISTANT_NAME } from '@/lib/assistant'

const icons = {
  understood: MessageSquare,
  read_bill: ReceiptText,
  used_setting: Settings,
  calculated: Calculator,
  proposed: BellPlus,
  drafted: FilePenLine,
  searched: Search,
  wrote: PenLine,
  checked: Clipboard,
  asked: CircleHelp,
  refused: Ban,
  stopped: CircleStop,
} satisfies Record<TraceStep['kind'], typeof Search>

interface Props {
  trace?: TraceStep[]
  /** Open under the latest reply. After that the owner's own choice stays, until a newer reply closes it once. */
  latest: boolean
  /** The reply lists its sources above, so the search step doesn't link to the same documents again. */
  sourcesShown?: boolean
  /** Handles a plain click on a document, for a page where the link alone would change nothing. */
  onOpenDocument?: (documentId: string) => void
}

export function AssistantTrace({ trace, latest, sourcesShown, onOpenDocument }: Props) {
  if (!trace?.length) return null
  function open(event: MouseEvent, documentId: string) {
    if (!onOpenDocument || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    onOpenDocument(documentId)
  }
  return (
    <details data-steps open={latest} className="group/trace mt-1.5 min-w-0 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
      <summary className="flex min-h-6 w-fit max-w-full cursor-pointer list-none items-center gap-1.5 rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring max-lg:min-h-11 pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden="true" size={14} className="shrink-0 -rotate-90 group-open/trace:rotate-0" />
        How {ASSISTANT_NAME} did this · {trace.length} {trace.length === 1 ? 'step' : 'steps'}
      </summary>
      <ol className="space-y-1.5 pb-1 pt-1">
        {trace.map(({ kind, text, documents, check }, index) => {
          // A saved step can come from another version of the server, and must never take the reply down with it.
          const withheld = check === 'rejected'
          const Icon = withheld ? ClipboardX : icons[kind] ?? MessageSquare
          const links = kind === 'searched' && sourcesShown ? [] : documents
          return (
            <li key={index} className="flex items-start gap-2">
              <Icon aria-hidden="true" size={14} className={`h-[1lh] shrink-0 ${withheld ? 'text-foreground' : ''}`} />
              <div className={`min-w-0 ${withheld ? 'text-foreground' : ''}`}>
                {text}
                {links?.map(({ id, title }) => (
                  <Link key={id} to={`/app/documents/${id}`} onClick={event => open(event, id)} className="flex min-h-6 w-fit max-w-full items-center gap-1.5 rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring max-lg:min-h-11 pointer-coarse:min-h-11">
                    <FileText aria-hidden="true" size={12} className="shrink-0" />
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
