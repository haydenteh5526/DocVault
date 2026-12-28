import { parseTimestamp } from '@/lib/dates'
import { useState, useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { Search, MessageSquare, MoreHorizontal } from 'lucide-react'
import { listConversations, deleteConversation, renameConversation, togglePinConversation, type Conversation } from '@/lib/api'
import { chatTitle, CONFIRM_DELETE_CONVERSATION } from '@/lib/assistant'
import { useConfirm } from '@/components/ConfirmDialog'
import { Skeleton } from '@/components/ui/skeleton'
import { useEntrance } from '@/lib/useEntrance'
import { useToast } from '@/components/Toast'
import { CHAT_TITLE_MAX } from '@/lib/nameLimits'
import { Button } from '@/components/ui/button'
import { usePhone } from '@/lib/useMediaQuery'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

export default function SearchChats() {
  // On a phone, focusing the field on arrival would open the keyboard (design review round 3).
  const phone = usePhone()
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [filtered, setFiltered] = useState<Conversation[]>([])
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [editing, setEditing] = useState('')
  const [name, setName] = useState('')
  const { toast, clear } = useToast()
  const [confirm, confirmDialog] = useConfirm()
  const enter = useEntrance(loading ? undefined : filtered.map(c => c.id))
  // Rename moves focus into the title field, and the menu would take it back to its button while it closes.
  const renaming = useRef<string | null>(null)

  async function load() {
    const data = await listConversations()
    setConversations(data.filter(c => !c.document_id))
  }

  useEffect(() => {
    listConversations().then(data => {
      const chats = data.filter(c => !c.document_id)
      setConversations(chats)
      setFiltered(chats)
    }).catch(() => setFailed(true)).finally(() => setLoading(false))
  }, [attempt])

  useEffect(() => {
    if (!query.trim()) {
      setFiltered(conversations)
    } else {
      setFiltered(conversations.filter(c => chatTitle(c).toLowerCase().includes(query.toLowerCase())))
    }
  }, [query, conversations])

  async function change(chat: Conversation, action: 'rename' | 'pin' | 'delete') {
    try {
      if (action === 'rename') await renameConversation(chat.id, name.trim())
      else if (action === 'pin') await togglePinConversation(chat.id, !chat.is_pinned)
      else {
        if (!(await confirm(CONFIRM_DELETE_CONVERSATION, 'Delete'))) return
        await deleteConversation(chat.id)
      }
      await load()
      setEditing('')
      clear('chat-' + chat.id)
    } catch {
      toast('Could not update the conversation.', 'error', { about: 'chat-' + chat.id })
    }
  }

  function formatDate(dateStr: string): string {
    const date = parseTimestamp(dateStr)
    const now = new Date()
    const diffDays = Math.floor((now.getTime() - date.getTime()) / (1000 * 60 * 60 * 24))

    if (diffDays === 0) return 'Today'
    if (diffDays === 1) return 'Yesterday'
    if (diffDays < 7) return date.toLocaleDateString(undefined, { weekday: 'long' })
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  }

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      <div className="max-w-2xl mx-auto w-full px-6 pt-10 pb-6 max-lg:px-4 narrow:px-[16px] max-lg:pt-4">
        {/* On a phone the top bar shows the title (plan PR 7, Task 5). */}
        <h1 className="mb-4 text-3xl font-semibold tracking-tight max-lg:sr-only">Recent chats</h1>
        <div className="relative">
          <Search size={20} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats"
            aria-label="Search chats"
            autoFocus={!phone}
            className="w-full h-12 pl-12 pr-4 narrow:pl-[62px] narrow:pr-2 text-base bg-muted/30 border border-border rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-ring placeholder:text-muted-foreground"
          />
        </div>
      </div>

      {/* Conversations list */}
      <div className="flex-1 overflow-auto">
        <div className="max-w-2xl mx-auto w-full px-6 pb-8 max-lg:px-4 narrow:px-[16px]">
          {loading ? (
            <div role="status">
              <span className="sr-only">Loading chats…</span>
              {/* Holds the "Recent" label's height, so the list does not drop when it loads (design review round 4). */}
              <Skeleton data-skeleton="label" className="mb-3 h-4 w-16" />
              <div className="divide-y border-y">
                {[...Array(5)].map((_, i) => (
                  <div key={i} className="flex min-h-12 items-center justify-between gap-3 px-2 py-1 max-lg:px-0">
                    <Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-12" />
                  </div>
                ))}
              </div>
            </div>
          ) : failed ? (
            <div role="alert" className="py-16 text-center">
              <p className="text-sm font-medium">Could not load your chats.</p>
              <Button variant="outline" className="mt-3" onClick={() => { setFailed(false); setLoading(true); setAttempt(n => n + 1) }}>Try again</Button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <MessageSquare size={32} className="mx-auto mb-3 opacity-30" />
              <p className="text-sm font-medium">{query ? 'No chats match your search' : 'No conversations yet'}</p>
              <p className="text-xs mt-1 text-muted-foreground">{query ? 'Try different keywords' : 'Start a new chat to get going'}</p>
            </div>
          ) : (
            <>
              <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-3">
                {query ? `${filtered.length} result${filtered.length !== 1 ? 's' : ''}` : 'Recent'}
              </p>
              <ul className="divide-y border-y">
                {filtered.map(conv => {
                  const entering = enter(conv.id)
                  return (
                  <li key={conv.id} style={entering.style} className={'flex narrow:flex-wrap min-h-12 items-center justify-between gap-3 narrow:gap-y-0 px-2 py-1 max-lg:px-0 transition-colors hover:bg-accent/50 ' + (entering.className ?? '')}>
                    {editing === conv.id ? (
                      <form className="flex-1" onSubmit={e => { e.preventDefault(); if (name.trim()) void change(conv, 'rename') }}>
                        <input
                          id={'rename-' + conv.id}
                          className="w-full rounded-md border border-input bg-background px-2 py-1 text-sm"
                          aria-label="Conversation title"
                          maxLength={CHAT_TITLE_MAX}
                          autoFocus
                          value={name}
                          onChange={e => setName(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Escape') setEditing('') }}
                        />
                      </form>
                    ) : (
                      <Link to={`/app/ask/${conv.id}`} className="min-w-0 flex-1 narrow:basis-full truncate py-2 text-sm font-medium hover:underline max-lg:min-h-[44px] max-lg:content-center">
                        {conv.is_pinned && <span aria-label="Pinned">★ </span>}{chatTitle(conv) || 'New conversation'}
                      </Link>
                    )}
                    <div className="flex shrink-0 items-center gap-1 narrow:w-full narrow:justify-between">
                      <span className="text-xs text-muted-foreground">{formatDate(conv.updated_at || conv.created_at)}</span>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="pointer-coarse:size-11" aria-label={'Conversation options for ' + chatTitle(conv)}>
                            <MoreHorizontal size={17} aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="end"
                          onCloseAutoFocus={event => {
                            const id = renaming.current
                            if (!id) return
                            renaming.current = null
                            event.preventDefault()
                            requestAnimationFrame(() => document.getElementById('rename-' + id)?.focus())
                          }}
                        >
                          <DropdownMenuItem onSelect={() => void change(conv, 'pin')}>{conv.is_pinned ? 'Unpin' : 'Pin conversation'}</DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => { renaming.current = conv.id; setEditing(conv.id); setName(chatTitle(conv)) }}>Rename</DropdownMenuItem>
                          <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => void change(conv, 'delete')}>Delete</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </li>
                )})}
              </ul>
            </>
          )}
        </div>
      </div>
      {confirmDialog}
    </div>
  )
}
