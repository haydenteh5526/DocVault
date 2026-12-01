import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, type LucideIcon } from 'lucide-react'

/** An inset grouped block: footnote-size uppercase header, rounded cells, optional footer. */
export function Section({ header, footer, children }: { header?: string; footer?: ReactNode; children: ReactNode }) {
  return <section className="ios-section">
    {header && <h2 className="ios-section-header">{header}</h2>}
    <ul className="ios-section-cells">{children}</ul>
    {footer && <p className="ios-section-footer">{footer}</p>}
  </section>
}

type RowProps = {
  icon?: LucideIcon
  title: ReactNode
  detail?: ReactNode
  accessory?: 'chevron' | ReactNode
  destructive?: boolean
} & ({ onSelect: () => void; to?: never } | { to: string; onSelect?: never })

/** A cell at least 44 px tall, with its separator inset to the text. */
export function Row({ icon: Icon, title, detail, accessory, destructive, onSelect, to }: RowProps) {
  const body = <>
    {Icon && <Icon size={17} aria-hidden className="ios-row-icon"/>}
    <span className="ios-row-text">
      <span className="ios-row-title">{title}</span>
      {detail && <span className="ios-row-detail">{detail}</span>}
    </span>
    {accessory === 'chevron' ? <ChevronRight size={14} strokeWidth={2.5} aria-hidden className="ios-row-chevron"/> : accessory}
  </>
  const className = 'ios-row' + (destructive ? ' ios-row-destructive' : '')
  return <li className="ios-cell">
    {to ? <Link to={to} className={className}>{body}</Link> : <button type="button" className={className} onClick={onSelect}>{body}</button>}
  </li>
}
