import { useRef, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { refreshDocuments } from '@/lib/refreshDocuments'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useTransitionNavigate } from '@/lib/useTransitionNavigate'
import { refreshDocumentDetails, type Document } from '@/lib/api'
import { hasNoText } from '@/components/DocumentStatus'
import { useToast } from '@/components/Toast'
import { usePhone } from '@/lib/useMediaQuery'
import { ActionSheet, type SheetAction } from '@/components/phone/ActionSheet'

/** The one menu on a document row or card: Open, Preview, Rename, Star, Read details again and Delete. */
export function DocumentRowMenu({ doc, onPreview, onRename, onToggleFavourite, onDelete }: {
  doc: Document
  onPreview: () => void
  onRename: () => void
  onToggleFavourite: () => void
  onDelete: () => void
}) {
  const goTo = useTransitionNavigate()
  const queryClient = useQueryClient()
  const { toast } = useToast()
  // One read at a time: a second choice while the first is in flight would only spend another model call.
  const [reading, setReading] = useState(false)
  const readAgain = async () => {
    if (reading) return
    setReading(true)
    try {
      await refreshDocumentDetails(doc.id)
      await Promise.all([
        refreshDocuments(queryClient),
        queryClient.invalidateQueries({ queryKey: ['document', doc.id] }),
        queryClient.invalidateQueries({ queryKey: ['overview'] }),
        queryClient.invalidateQueries({ queryKey: ['warranties'] }),
      ])
      toast('Details updated.')
    } catch {
      toast('Could not read the details again. Try again.', 'error')
    } finally {
      setReading(false)
    }
  }
  // Rename moves focus into the title field. The menu traps focus while it closes and would take it back to its button,
  // so the field is focused once the menu has gone. Every other choice leaves focus on the button, where the keyboard was.
  const renaming = useRef(false)
  const rename = () => {
    renaming.current = true
    onRename()
  }
  const phone = usePhone()
  // With no text there are no details to read.
  const canReadAgain = doc.processing_status === 'complete' && !hasNoText(doc)
  const [sheetOpen, setSheetOpen] = useState(false)
  const trigger = <Button variant="ghost" size="icon" className="pointer-coarse:size-11 narrow:size-[44px]" aria-label={'Actions for ' + doc.title}
    aria-haspopup={phone ? 'dialog' : undefined} onClick={phone ? () => setSheetOpen(true) : undefined}>
    <MoreHorizontal size={18} aria-hidden="true" />
  </Button>
  // On a phone the same actions, in the same order, as an action sheet (plan PR 7, Task 4). Each runs once the
  // sheet has closed, so Rename's field takes focus after the sheet has handed it back to this button.
  if (phone) {
    const actions: SheetAction[] = [
      { label: 'Open', onSelect: () => goTo('/app/documents/' + doc.id) },
      { label: 'Preview', onSelect: onPreview },
      { label: 'Rename', onSelect: () => { onRename(); requestAnimationFrame(() => document.getElementById('rename-' + doc.id)?.focus()) } },
      { label: doc.is_favourite ? 'Remove star' : 'Star', onSelect: onToggleFavourite },
      ...(canReadAgain ? [{ label: reading ? 'Reading details…' : 'Read details again', disabled: reading, onSelect: () => void readAgain() }] : []),
      { label: 'Delete', destructive: true, onSelect: onDelete },
    ]
    return <>{trigger}<ActionSheet open={sheetOpen} onClose={() => setSheetOpen(false)} title={doc.title} actions={actions}/></>
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={event => {
          if (!renaming.current) return
          renaming.current = false
          event.preventDefault()
          requestAnimationFrame(() => document.getElementById('rename-' + doc.id)?.focus())
        }}
      >
        <DropdownMenuItem onSelect={() => goTo('/app/documents/' + doc.id)}>Open</DropdownMenuItem>
        <DropdownMenuItem onSelect={onPreview}>Preview</DropdownMenuItem>
        <DropdownMenuItem onSelect={rename}>Rename</DropdownMenuItem>
        <DropdownMenuItem onSelect={onToggleFavourite}>{doc.is_favourite ? 'Remove star' : 'Star'}</DropdownMenuItem>
        {canReadAgain && (
          <DropdownMenuItem disabled={reading} onSelect={() => void readAgain()}>
            {reading ? 'Reading details…' : 'Read details again'}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={onDelete}>Delete</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
