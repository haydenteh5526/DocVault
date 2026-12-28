import { PlusCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export interface FacetOption {
  value: string
  label: string
  count: number
}

/** A faceted filter: a dashed button that opens a menu of options with counts. Options in one facet combine with OR. */
export function FacetFilter({ label, options, selected, onChange }: {
  label: string
  options: FacetOption[]
  selected: ReadonlySet<string>
  onChange: (next: Set<string>) => void
}) {
  const count = selected.size
  const single = count === 1 ? options.find(option => selected.has(option.value))?.label ?? [...selected][0] : null
  const name = 'Filter by ' + label.toLowerCase() + (single ? ': ' + single : count ? ', ' + count + ' selected' : '')
  const toggle = (value: string, on: boolean) => {
    const next = new Set(selected)
    if (on) next.add(value)
    else next.delete(value)
    onChange(next)
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" aria-label={name} className="h-10 max-w-full border-dashed px-3">
          <PlusCircle size={15} aria-hidden="true" />
          {label}
          {count > 0 && <>
            <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-border" />
            <span aria-hidden="true" className="truncate rounded-sm bg-muted px-1.5 text-xs font-medium tabular-nums">{single ?? count}</span>
          </>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-[min(13rem,calc(100vw-1rem))] max-w-[calc(100vw-1rem)] overflow-y-auto [overflow-wrap:anywhere]">
        {options.filter(option => option.count > 0).map(option => (
          <DropdownMenuCheckboxItem
            key={option.value}
            checked={selected.has(option.value)}
            onCheckedChange={on => toggle(option.value, on === true)}
            onSelect={event => event.preventDefault()}
          >
            {option.label}
            <span className="ml-auto pl-4 narrow:pl-0 text-xs tabular-nums text-muted-foreground">{option.count}</span>
          </DropdownMenuCheckboxItem>
        ))}
        {count > 0 && <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => onChange(new Set())}>Clear filter</DropdownMenuItem>
        </>}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
