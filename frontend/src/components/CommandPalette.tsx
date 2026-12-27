import { useState, useEffect, useCallback, useRef, type KeyboardEvent } from 'react'
import { Command } from 'cmdk'
import {
  FileText, House, Upload, Search, MessageSquare, ShieldCheck,
  Settings, Sun, Moon, ArrowRight, Loader2
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { searchDocuments, type SearchResult } from '@/lib/api'
import { useTheme } from '@/lib/theme'
import { usePhone } from '@/lib/useMediaQuery'
import { Excerpt } from './Excerpt'
import { Sheet } from './phone/Sheet'
import { afterSheetCloses } from './phone/sheetStack'

interface Props {
  open: boolean
  onClose: () => void
}

const NAV_ITEMS = [
  { label: 'Overview', icon: <House size={15} />, to: '/app' },
  { label: 'Documents', icon: <FileText size={15} />, to: '/app/documents' },
  { label: 'Upload a document', icon: <Upload size={15} />, to: '/app/upload' },
  { label: 'Search documents', icon: <Search size={15} />, to: '/app/search' },
  { label: 'DocBot', icon: <MessageSquare size={15} />, to: '/app/ask' },
  { label: 'Warranties', icon: <ShieldCheck size={15} />, to: '/app/warranties' },
  { label: 'Settings', icon: <Settings size={15} />, to: '/app/settings' },
]

// Enter opens the selected row, so it is outlined as well as shaded.
const ROW = 'flex gap-3 px-3 py-2.5 rounded-lg text-sm cursor-pointer transition-colors mx-1 aria-selected:bg-accent aria-selected:inset-ring-2 aria-selected:inset-ring-foreground'

/** The last search that finished, and the query it was for. */
const NOTHING: { query: string; results: SearchResult[]; failed: boolean } = { query: '', results: [], failed: false }

/** A result's own value in the list: two documents can share a title. */
const itemFor = (result: SearchResult) => `document:${result.document_id}`

export function CommandPalette({ open, onClose }: Props) {
  const [query, setQuery] = useState('')
  const [finished, setFinished] = useState(NOTHING)
  const [selected, setSelected] = useState('')
  // Whether the owner moved the selection for this query, so arriving results leave it alone.
  const moved = useRef(false)
  const navigate = useNavigate()
  const { theme, toggle } = useTheme()
  const phone = usePhone()

  const text = query.trim()
  const searchable = text.length >= 2
  // Only this text's own answer counts. Until it comes, older results are neither shown nor opened by Enter.
  const answered = searchable && finished.query === text
  const searching = searchable && !answered
  const docResults = answered ? finished.results : []
  const status = searching ? 'Searching…' : !answered ? '' : finished.failed ? 'Search failed' : docResults.length === 0 ? 'No documents found' : ''

  // Debounced document search. Once the query changes, an answer still on its way is ignored.
  useEffect(() => {
    moved.current = false
    setFinished(NOTHING)
    if (!searchable) return
    let current = true
    function finish(results: SearchResult[], failed = false) {
      if (!current) return
      setFinished({ query: text, results, failed })
      if (results.length > 0 && !moved.current) setSelected(itemFor(results[0]))
    }
    const t = setTimeout(() => {
      searchDocuments(text).then(data => finish(data.results.slice(0, 4)), () => finish([], true))
    }, 300)
    return () => { current = false; clearTimeout(t) }
  }, [text, searchable])

  // Closing forgets everything, so it always opens the same way.
  useEffect(() => { if (!open) { setQuery(''); setFinished(NOTHING); setSelected('') } }, [open])

  const matches = (label: string) => label.toLowerCase().includes(text.toLowerCase())
  const navItems = NAV_ITEMS.filter(item => matches(item.label))
  const themeLabel = `Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && searching) e.preventDefault()
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key) || (e.ctrlKey && 'njpk'.includes(e.key))) moved.current = true
  }

  const go = useCallback((path: string) => {
    // From the phone's sheet, the page opens once the sheet has given back its history entry, so Back returns here.
    if (phone) void afterSheetCloses().then(() => navigate(path))
    onClose()
    if (!phone) navigate(path)
  }, [navigate, onClose, phone])

  // On a phone the palette is a large sheet with the same field and results (plan PR 7, Task 4).
  if (phone) return <Sheet open={open} onClose={onClose} label="Command palette" detent="large">
    {/* Kept while the sheet slides away, so the exit does not show an empty panel (review L3). */}
    {palette(false)}
  </Sheet>

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[150] flex items-start justify-center pt-[10vh] px-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />

      {/* Palette */}
      <div role="dialog" aria-modal="true" aria-label="Command palette" className="relative w-full max-w-lg">
        {palette(true)}
      </div>
    </div>
  )

  function palette(desktop: boolean) {
    return (
        <Command
          className={desktop ? 'rounded-2xl border border-border/50 bg-card shadow-2xl shadow-black/20 overflow-hidden' : 'bg-transparent'}
          shouldFilter={false}
          value={selected}
          onValueChange={setSelected}
          onKeyDown={onKeyDown}
        >
          {/* Input */}
          <div className="flex items-center gap-3 px-4 py-3.5 border-b border-border/40 focus-within:border-b-muted-foreground">
            <Search size={16} className="text-muted-foreground shrink-0" />
            <Command.Input
              value={query}
              onValueChange={setQuery}
              placeholder="Search documents or type a command…"
              data-focus-ring="container"
              className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              autoFocus
            />
            {searching && <Loader2 size={14} className="animate-spin text-muted-foreground shrink-0" />}
            {desktop && <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded border border-border/50 text-[10px] text-muted-foreground font-medium bg-muted/60 shrink-0">ESC</kbd>}
          </div>

          {/* What the document search is doing, whatever pages and actions match below. */}
          <p role="status" className={status ? 'px-4 pt-3.5 pb-1 text-sm text-muted-foreground' : 'sr-only'}>{status}</p>

          <Command.List onPointerMove={() => { moved.current = true }} className={desktop ? 'max-h-[380px] overflow-auto py-2 px-1' : 'py-2 px-1'}>
            {text.length === 1 && <Command.Empty className="px-4 py-3 text-sm text-muted-foreground">Type at least two characters to search your documents</Command.Empty>}

            {/* Document results */}
            {docResults.length > 0 && (
              <Command.Group heading={<GroupLabel>Documents</GroupLabel>}>
                {docResults.map(r => (
                  <Command.Item
                    key={r.document_id}
                    value={itemFor(r)}
                    onSelect={() => go(`/app/documents/${r.document_id}`)}
                    className={`items-start ${ROW}`}
                  >
                    <div className="w-7 h-7 rounded-lg bg-primary/[0.08] flex items-center justify-center shrink-0 mt-0.5">
                      <FileText size={13} className="text-primary/70" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium truncate">{r.document_title}</p>
                      <p className="text-[11px] text-muted-foreground line-clamp-1 mt-0.5"><Excerpt text={r.chunk_text} /></p>
                    </div>
                    <ArrowRight size={13} className="text-muted-foreground shrink-0 mt-1" />
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {/* Navigation */}
            {navItems.length > 0 && <Command.Group heading={<GroupLabel>Navigate</GroupLabel>}>
              {navItems.map(item => (
                <Command.Item
                  key={item.to}
                  value={item.label}
                  onSelect={() => go(item.to)}
                  className={`items-center ${ROW}`}
                >
                  <div className="w-7 h-7 rounded-lg bg-muted flex items-center justify-center shrink-0 text-muted-foreground">
                    {item.icon}
                  </div>
                  {item.label}
                </Command.Item>
              ))}
            </Command.Group>}

            {/* Actions */}
            {matches(themeLabel) && <Command.Group heading={<GroupLabel>Actions</GroupLabel>}>
              <Command.Item
                value="toggle theme dark light mode"
                onSelect={() => { toggle(); onClose() }}
                className={`items-center ${ROW}`}
              >
                <div className="w-7 h-7 rounded-lg bg-muted flex items-center justify-center shrink-0 text-muted-foreground">
                  {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
                </div>
                {themeLabel}
              </Command.Item>
            </Command.Group>}
          </Command.List>

          {/* Footer: keyboard hints, which mean nothing to a finger. */}
          {desktop && <div className="border-t border-border/40 px-4 py-2 flex items-center gap-4 text-[10px] text-muted-foreground">
            <span><kbd className="px-1 py-0.5 rounded bg-muted border border-border/50 text-[10px]">↑↓</kbd> navigate</span>
            <span><kbd className="px-1 py-0.5 rounded bg-muted border border-border/50 text-[10px]">↵</kbd> select</span>
            <span><kbd className="px-1 py-0.5 rounded bg-muted border border-border/50 text-[10px]">ESC</kbd> close</span>
          </div>}
        </Command>
    )
  }
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="px-3 py-1.5 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
      {children}
    </p>
  )
}
