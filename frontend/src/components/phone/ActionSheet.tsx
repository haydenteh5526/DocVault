import { useRef } from 'react'
import { Sheet } from './Sheet'
import { Row, Section } from './GroupedList'
import { afterSheetCloses } from './sheetStack'

export type SheetAction = { label: string; onSelect: () => void; destructive?: boolean; disabled?: boolean }

/**
 * A menu as a sheet that fits its content (plan PR 7, Task 4): a title, the actions as rows in the desktop menu
 * style, then Cancel on its own. Choosing closes the sheet first and acts once it has given back its history entry,
 * so an action that navigates or opens another sheet is never undone by that entry.
 */
export function ActionSheet({ open, onClose, title, warning = false, actions, onDismiss }: {
  open: boolean
  onClose: () => void
  title: string
  /** The title is a warning to read in full, such as a delete confirmation: it wraps in the foreground (design review M2). */
  warning?: boolean
  actions: SheetAction[]
  /** Runs, after the same wait, when the sheet closes without a choice. */
  onDismiss?: () => void
}) {
  const choosing = useRef(false)
  const after = (run?: () => void) => {
    if (choosing.current) return
    choosing.current = true
    void afterSheetCloses().then(() => { choosing.current = false; run?.() })
    onClose()
  }
  return <Sheet open={open} onClose={() => after(onDismiss)} label={title} detent="fit">
    <p className={'mb-2 px-4 text-sm font-medium ' + (warning ? 'text-foreground [overflow-wrap:anywhere]' : 'truncate text-muted-foreground')}>{title}</p>
    <Section>
      {actions.map(action => <Row key={action.label} title={action.label} destructive={action.destructive}
        disabled={action.disabled} onSelect={() => after(action.onSelect)}/>)}
    </Section>
    <Section><Row title="Cancel" onSelect={() => after(onDismiss)}/></Section>
  </Sheet>
}
