import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, type LucideIcon } from 'lucide-react'

/** A group of rows: a muted label, then rows divided by hairlines on the card surface, no box. */
export function Section({ header, footer, children }: { header?: string; footer?: ReactNode; children: ReactNode }) {
  return <section className="phone-section">
    {header && <h2 className="mb-1 px-4 text-xs font-medium text-muted-foreground">{header}</h2>}
    <ul className="divide-y">{children}</ul>
    {footer && <p className="mt-2 px-4 text-xs text-muted-foreground">{footer}</p>}
  </section>
}

type RowProps = {
  icon?: LucideIcon
  title: ReactNode
  detail?: ReactNode
  accessory?: 'chevron' | ReactNode
  destructive?: boolean
  disabled?: boolean
} & ({ onSelect: () => void; to?: never } | { to: string; onSelect?: never })

/** A row at least 44 px tall, in the desktop menu style. */
export function Row({ icon: Icon, title, detail, accessory, destructive, disabled, onSelect, to }: RowProps) {
  const body = <>
    {Icon && <Icon size={17} strokeWidth={1.75} aria-hidden className={destructive ? undefined : 'text-muted-foreground'}/>}
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate">{title}</span>
      {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
    </span>
    {accessory === 'chevron' ? <ChevronRight size={16} strokeWidth={1.75} aria-hidden className="text-muted-foreground"/> : accessory}
  </>
  const className = 'phone-row press ' + (destructive ? 'text-destructive' : 'text-foreground')
  return <li>
    {to ? <Link to={to} className={className}>{body}</Link> : <button type="button" className={className + (disabled ? ' opacity-50' : '')} disabled={disabled} onClick={onSelect}>{body}</button>}
  </li>
}
