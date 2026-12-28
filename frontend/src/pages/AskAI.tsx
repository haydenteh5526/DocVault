import { useTransitionNavigate } from '@/lib/useTransitionNavigate'
import { useState, useRef, useEffect, useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Send, Plus, History, FileText, MoreVertical, MoreHorizontal, Pin, Pencil, Trash2, Activity as ActivityIcon } from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { usePageSession } from '@/lib/session'
import { DocBotMark } from '@/components/DocBotMark'
import { StatusLed } from '@/components/vault/StatusLed'
import { DocBotActivity } from '@/components/DocBotActivity'
import { ASSISTANT_NAME, chatTitle, CONFIRM_DELETE_CONVERSATION, NOT_FOUND_REPLY } from '@/lib/assistant'
import { useDocBotActivity } from '@/lib/useDocBotActivity'
import { markState } from '@/lib/attention'
import { Dialog, DialogContent, DialogTitle, DialogClose, DialogPortal, DialogOverlay } from '@/components/ui/dialog'
import { useScreenHeight } from '@/lib/shortScreen'
import { PHONE, WIDE, useMediaQuery } from '@/lib/useMediaQuery'
import { setDocBotWorking } from '@/lib/docbotWorking'
import { Sheet } from '@/components/phone/Sheet'
import { useToast } from '@/components/Toast'
import { Row, Section } from '@/components/phone/GroupedList'
import { afterSheetCloses } from '@/components/phone/sheetStack'
import { useConfirm, useTextPrompt } from '@/components/ConfirmDialog'
import { useReducedMotion } from '@/lib/useReducedMotion'
import { ReplyMarkdown } from '@/components/ReplyMarkdown'
import { Button } from '@/components/ui/button'
import { AssistantActionCard } from '@/components/AssistantAction'
import { AssistantTrace } from '@/components/AssistantTrace'
import { recordAssistantProposal } from '@/lib/billReminder'
import { useChatScroll } from '@/lib/useChatScroll'
import { useReturnFocus } from '@/lib/useReturnFocus'
import { readWithWaiting, trackReply, type ChatMessage } from '@/lib/waitingReplies'
import { ApiError, askQuestion, getConversation, createConversation, sendMessage as sendConversationMessage, deleteConversation, renameConversation, togglePinConversation } from '@/lib/api'

const foundNothing = (reply: ChatMessage) => reply.content.trim() === NOT_FOUND_REPLY

export default function AskAI() {
  const {accountId} = useAuth()
  const session = usePageSession()
  // /app/ask restores this session's last thread; /app/ask/:id opens that one.
  const homeKey = accountId ? 'docbot-thread:'+accountId : null
  const { conversationId } = useParams<{ conversationId?: string }>()
  const location = useLocation()
  // A question handed over from the Overview: read once, sent as a new conversation, never put in the URL.
  const [handedQuestion] = useState(() => {
    const question = (location.state as { question?: unknown } | null)?.question
    return typeof question === 'string' && question.trim() ? question : null
  })
  const handedOff = useRef(false)
  // Until the handed question has its own conversation, the stored thread is not restored over it.
  const skipRestore = useRef(Boolean(handedQuestion))
  const activity = useDocBotActivity()
  const wide = useMediaQuery(WIDE)
  // On a phone, Activity and Recent chats live in the top bar's slot (Revision 3).
  const phone = useMediaQuery(PHONE)
  const short = useScreenHeight() !== 'tall'
  const [phoneBar, setPhoneBar] = useState<HTMLElement | null>(null)
  // Found before the first paint, so the buttons never flash in the page first.
  useLayoutEffect(() => { setPhoneBar(phone ? document.getElementById('phone-bar-slot') : null) }, [phone])
  const [activityOpen, setActivityOpen] = useState(false)
  const [hideRail, setHideRail] = useState(false)
  const hasActivity = Boolean(activity.attention.length || activity.upcoming.length || activity.people.length)
  const [restoreAttempt, setRestoreAttempt] = useState(0)
  const [historyStatus, setHistoryStatus] = useState<'ready' | 'loading' | 'failed'>(() =>
    conversationId || (homeKey && !skipRestore.current && sessionStorage.getItem(homeKey)) ? 'loading' : 'ready')
  const [input, setInput] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  // Messages from this index on arrived while the page was open, so they slide in; loaded history stays still.
  const [liveFrom, setLiveFrom] = useState(0)
  // Names the thread in the message keys. It changes only when another thread is shown, not when a new chat takes its
  // id from the server, so the first message does not remount and replay its entrance (review L6).
  const [thread, setThread] = useState(conversationId ?? 'new')
  const still = useReducedMotion()
  const [loading, setLoading] = useState(false)
  // The phone top bar says "Working" while a reply is written, as the header does on desktop.
  useEffect(() => { setDocBotWorking(loading) }, [loading])
  useEffect(() => () => setDocBotWorking(false), [])
  const [activeConversationId, setActiveConversationId] = useState<string | null>(conversationId || null)
  const [chatMenuOpen, setChatMenuOpen] = useState(false)
  const [conversationTitle, setConversationTitle] = useState('')
  // Set when a document's own chat is opened here, so no answer in it comes from another document.
  const [conversationDocument, setConversationDocument] = useState<string | null>(null)
  const [isPinned, setIsPinned] = useState(false)
  // The chat on screen. Opening another one replaces this object, so whatever finishes later can tell that it moved on.
  // `busy` while a question is being answered in it, which is known at once, before the box is drawn disabled.
  const view = useRef<{ id: string | null; busy?: boolean }>({ id: null })
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const skipReloadRef = useRef(false)
  const chat = useChatScroll(messages, loading, liveFrom)
  const latestReply = messages.map(m => m.role).lastIndexOf('assistant')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const noteFocus = useReturnFocus(textareaRef, loading, thread)
  const chatMenuButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!chatMenuOpen) return
    const close = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setChatMenuOpen(false)
      chatMenuButton.current?.focus()
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [chatMenuOpen])
  const navigate = useNavigate()
  const goTo = useTransitionNavigate()
  const queryClient = useQueryClient()

  // Load conversation messages when conversationId changes
  useEffect(() => {
    let current = true
    const id = conversationId ?? (homeKey && !skipRestore.current ? sessionStorage.getItem(homeKey) : null)
    if (view.current.id !== id) {
      // Another chat: nothing of the last one stays on screen while this one loads.
      view.current = { id }
      setActiveConversationId(id)
      setConversationDocument(null)
      setLiveFrom(0)
      setThread(id ?? 'new')
      setMessages([])
      setInput('')
      setLoading(false)
    }
    const mine = view.current
    const showing = () => current && view.current === mine && session.isCurrent()
    if (id) {
      // Skip reload if we just created this conversation locally
      if (skipReloadRef.current) {
        skipReloadRef.current = false
        setHistoryStatus('ready')
        return
      }
      setHistoryStatus('loading')
      readWithWaiting(id, () => getConversation(id), showing)
        .then(async ({ data, waiting }) => {
          if (!showing()) return
          // The thread on screen is the one the DocBot menu reopens (review L5).
          if (homeKey) sessionStorage.setItem(homeKey, id)
          setHistoryStatus('ready')
          setIsPinned(data.is_pinned)
          setConversationTitle(chatTitle(data))
          setConversationDocument(data.document_id ?? null)
          setLiveFrom(data.messages.length)
          setThread(id)
          const saved: ChatMessage[] = data.messages.map(m => ({
            id: m.id, role: m.role, content: m.content, sources: m.sources || undefined, action: m.action ?? null,
          }))
          setMessages(saved)
          if (!waiting) return
          // Its reply is still being written: show the question and the dots again until it arrives.
          const asked: ChatMessage[] = [...saved, { role: 'user', content: waiting.question }]
          setMessages(asked)
          setLoading(true)
          mine.busy = true
          const reply = await waiting.reply
          mine.busy = false
          if (!showing()) return
          const alreadyRead = !reply || (reply.id !== undefined && saved.some(m => m.id === reply.id))
          setMessages(alreadyRead ? saved : [...asked, reply])
          setLoading(false)
        })
        .catch((error: unknown) => {
          if (!showing()) return
          if (!(error instanceof ApiError && [403, 404].includes(error.status))) {
            setHistoryStatus('failed')
            return
          }
          if (homeKey) sessionStorage.removeItem(homeKey)
          // The chat is gone: start with an empty page. At /app/ask the address stays the same, so nothing reruns this.
          view.current = { id: null }
          setActiveConversationId(null)
          setThread('new')
          setHistoryStatus('ready')
          if (conversationId) navigate('/app/ask', { replace: true })
        })
    } else {
      setHistoryStatus('ready')
    }
    return () => { current = false }
  }, [conversationId, session, homeKey, navigate, restoreAttempt])

  // Auto-expand textarea
  useEffect(() => {
    const ta = textareaRef.current
    if (ta) {
      ta.style.height = 'auto'
      ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`
    }
  }, [input])

  async function handleSubmit(e?: React.FormEvent) {
    e?.preventDefault()
    if (!input.trim() || loading || historyStatus !== 'ready') return
    const question = input
    noteFocus()
    setInput('')
    await send(question)
  }

  async function send(question: string, fresh = false) {
    // The question, the chat's history and the reply belong to the session that asked.
    const allowed = () => session.isCurrent()
    const mine = view.current
    if (mine.busy || !allowed()) return
    mine.busy = true
    const showing = () => mounted.current && view.current === mine
    const lastThread = homeKey && sessionStorage.getItem(homeKey)
    let convId = fresh ? null : activeConversationId
    setMessages(prev => [...prev, { role: 'user', content: question }])
    setLoading(true)

    // The standalone ask endpoint, when the chat cannot be used. Its answer is not saved.
    async function fallback(error: unknown): Promise<ChatMessage | null> {
      if (!allowed()) return null
      // The chat was deleted after the owner left it, and the question went with it.
      if (!showing() && error instanceof ApiError && error.status === 404) return null
      try {
        const history = messages.map(m => ({ role: m.role, content: m.content }))
        const data = await askQuestion(question, (!fresh && conversationDocument) || undefined, history)
        return { role: 'assistant', content: data.answer, sources: data.sources }
      } catch {
        return { role: 'assistant', content: 'Sorry, something went wrong.' }
      }
    }
    async function start(): Promise<string | null> {
      const { id } = await createConversation()
      if (!allowed()) return null
      if (showing()) {
        mine.id = id
        setActiveConversationId(id)
        if (homeKey) {
          sessionStorage.setItem(homeKey, id)
          skipRestore.current = false
        } else {
          skipReloadRef.current = true
          navigate(`/app/ask/${id}`, { replace: true })
        }
      } else if (!mounted.current && homeKey && sessionStorage.getItem(homeKey) === lastThread) {
        // The owner left DocBot and has opened no other chat since, so the DocBot menu reopens this one.
        sessionStorage.setItem(homeKey, id)
      }
      return id
    }
    async function answer(id: string): Promise<ChatMessage | null> {
      try {
        const { assistant_message: m } = await sendConversationMessage(id, question)
        if (!allowed()) return null
        recordAssistantProposal(queryClient, m.action)
        return { id: m.id, role: 'assistant', content: m.content, sources: m.sources || undefined, action: m.action ?? null }
      } catch (error) {
        return fallback(error)
      }
    }

    let reply: ChatMessage | null
    try {
      convId ??= await start()
      if (!convId) return
      const written = answer(convId)
      trackReply(convId, question, written)
      reply = await written
    } catch (error) {
      reply = await fallback(error)
    }
    mine.busy = false
    // Another chat is on screen now. This one shows its reply when it is opened again.
    if (!showing() || !allowed()) return
    if (reply) setMessages(prev => [...prev, reply])
    setLoading(false)
  }

  useEffect(() => {
    if (!handedQuestion || handedOff.current) return
    handedOff.current = true
    // Cleared from history first, so a reload does not send it again.
    navigate(location.pathname, { replace: true, state: null })
    void send(handedQuestion, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handedQuestion])

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit()
    }
  }

  // The conversation's actions, shared by the desktop ⋮ menu and the phone's More sheet (Revision 4).
  async function pinCurrent() {
    if (!activeConversationId) return
    const mine = view.current
    const newPinned = !isPinned
    await togglePinConversation(activeConversationId, newPinned)
    if (view.current === mine) setIsPinned(newPinned)
  }
  // The app's own dialogs in place of window.prompt and window.confirm (Revision 5).
  const [askText, renameDialog, dismissRename] = useTextPrompt()
  const [confirm, confirmDialog, dismissConfirm] = useConfirm()
  // An open rename or delete question is about the chat it was asked in.
  useEffect(() => { dismissRename(); dismissConfirm() }, [conversationId, dismissRename, dismissConfirm])
  async function renameCurrent() {
    if (!activeConversationId) return
    const mine = view.current
    const newTitle = await askText({ title: 'Rename conversation', label: 'Conversation title', value: conversationTitle, submitLabel: 'Save' })
    if (!newTitle || view.current !== mine || !session.isCurrent()) return
    await renameConversation(activeConversationId, newTitle)
    if (view.current === mine) setConversationTitle(newTitle)
  }
  async function deleteCurrent() {
    if (!activeConversationId) return
    const mine = view.current
    if (!(await confirm(CONFIRM_DELETE_CONVERSATION, 'Delete')) || view.current !== mine || !session.isCurrent()) return
    await deleteConversation(activeConversationId)
    if (homeKey && sessionStorage.getItem(homeKey) === activeConversationId) sessionStorage.removeItem(homeKey)
    // The owner has opened another chat meanwhile: that one stays.
    if (view.current !== mine) return
    // /app and /app/ask keep their URL, so reset the page here rather than relying on a navigation (review M1).
    view.current = { id: null }
    setLoading(false)
    setActiveConversationId(null)
    setLiveFrom(0)
    setThread('new')
    setMessages([])
    setConversationTitle('')
    setConversationDocument(null)
    setIsPinned(false)
    if (conversationId) navigate('/app/ask', { replace: true })
  }
  const [moreOpen, setMoreOpen] = useState(false)
  const { toast } = useToast()
  // A sheet row acts, then the sheet closes; a failure is said, never left unhandled.
  const fromSheet = (run: () => Promise<void>) => async () => {
    try { await run() } catch { toast('Could not update the conversation.', 'error') } finally { setMoreOpen(false) }
  }
  // A row that opens something else (a question, Activity) closes the sheet first and waits for it to give back its
  // history entry, so the next sheet's entry, or the navigation after a delete, is never undone by it.
  const thenFromSheet = (run: () => Promise<void> | void, failure = 'Could not update the conversation.') => () => {
    void afterSheetCloses().then(run).catch(() => toast(failure, 'error'))
    setMoreOpen(false)
  }
  // A second tap while the sheet closes does nothing, so the owner is asked once and one delete is sent.
  const deleting = useRef(false)
  const deleteFromSheet = () => {
    if (deleting.current) return
    deleting.current = true
    thenFromSheet(() => deleteCurrent().finally(() => { deleting.current = false }), 'Could not delete the conversation.')()
  }
  // Toasts on desktop sit above the composer, never over it or Send (Revision 6).
  const composerBar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const bar = composerBar.current
    if (!bar || typeof ResizeObserver === 'undefined') return
    const root = document.documentElement
    // From the viewport's bottom to the composer's top, plus 12 px on phones and 16 px on desktop (Revisions 6 and 7).
    const place = () => {
      root.style.setProperty('--toast-bottom', `${Math.round(window.innerHeight - bar.getBoundingClientRect().top) + (phone ? 12 : 16)}px`)
      bar.parentElement?.style.setProperty('--message-box', `${bar.offsetHeight}px`)
    }
    const observer = new ResizeObserver(place)
    observer.observe(bar)
    window.addEventListener('resize', place)
    place()
    return () => { observer.disconnect(); window.removeEventListener('resize', place); root.style.removeProperty('--toast-bottom') }
  }, [phone])
  const hasConversation = !!activeConversationId && messages.length > 0
  // Chat first on a phone: ideas above the composer while the thread is empty. They only fill the field.
  const ideas = messages.length === 0 && historyStatus === 'ready' && activity.suggestions.length > 0 && <div className={'flex flex-wrap gap-2 lg:hidden ' + (short ? 'mt-6' : 'mb-3')} aria-label="Suggestions" role="group">
    {activity.suggestions.map(({ label, question }) => <button key={question} type="button" className="press min-h-11 max-w-full rounded-full border px-3 py-1 text-left text-sm text-muted-foreground wrap-anywhere" onClick={() => { setInput(question); textareaRef.current?.focus() }}>{label}</button>)}
  </div>
  const activityExpanded = wide && hasActivity ? !hideRail : activityOpen
  const toggleActivity = () => wide && hasActivity ? setHideRail(!hideRail) : setActivityOpen(true)

  return (
    <div className="flex h-full min-w-0">
    <div className="short-page flex min-w-0 flex-1 flex-col h-full overflow-hidden relative">
      {/* Room for the conversation menu only when it shows; desktop keeps its space either way. */}
      {/* On a phone the top bar carries this header (Revision 3): the row folds away, its h1 stays for assistive technology, and its buttons move to the bar. */}
      <div className={`flex shrink-0 flex-wrap items-center gap-x-3 border-b px-4 py-2 max-lg:contents sm:px-8 lg:pr-14 ${activeConversationId && messages.length > 0 ? 'pr-12 sm:pr-14' : ''}`}>
        <span className="max-lg:hidden"><DocBotMark size={28} state={loading ? 'working' : markState(activity.led)}/></span>
        <div className="mr-auto max-lg:contents"><h1 className="font-semibold max-lg:sr-only">{ASSISTANT_NAME}</h1><small className="flex items-center gap-1.5 text-muted-foreground max-lg:hidden"><StatusLed state={loading ? 'processing' : activity.led}/>{loading ? 'Working' : activity.status}</small></div>
        {!phone && <>
          <button className="min-h-11 rounded-full border px-3 text-sm" aria-expanded={activityExpanded} onClick={toggleActivity}>Activity</button>
          <Link to="/app/chats" className="inline-flex min-h-11 min-w-11 items-center justify-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"><History size={18} aria-hidden className="sm:hidden"/><span className="max-sm:sr-only">Recent chats</span></Link>
        </>}
      </div>
      {phoneBar && createPortal(
        <button className="phone-icon-button press" aria-label="More" aria-expanded={moreOpen} onClick={() => setMoreOpen(true)}><MoreHorizontal size={22} aria-hidden/></button>,
        phoneBar)}
      {/* Top-right 3-dot menu for active conversation. On a phone its actions are in the More sheet instead (Revision 4). */}
      {!phone && hasConversation && (
        <div className="absolute top-3 right-4 z-20">
          <button
            ref={chatMenuButton} aria-label="Conversation options" aria-expanded={chatMenuOpen} onClick={() => setChatMenuOpen(!chatMenuOpen)}
            className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors"
          >
            <MoreVertical size={18} />
          </button>
          {chatMenuOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setChatMenuOpen(false)} />
              <div className="absolute right-0 top-full mt-1 w-44 bg-card border border-border rounded-lg shadow-md z-50 overflow-hidden">
                <button
                  onClick={async () => {
                    try { await pinCurrent() } catch { toast('Could not update the conversation.', 'error') } finally { setChatMenuOpen(false) }
                  }}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-foreground/80 hover:bg-accent/50 transition-colors"
                >
                  <Pin size={14} className="text-muted-foreground" />
                  {isPinned ? 'Unpin' : 'Pin conversation'}
                </button>
                <button
                  onClick={() => {
                    // The menu closes first; the rename dialog then asks (Revision 5).
                    setChatMenuOpen(false)
                    renameCurrent().catch(() => toast('Could not update the conversation.', 'error'))
                  }}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-foreground/80 hover:bg-accent/50 transition-colors"
                >
                  <Pencil size={14} className="text-muted-foreground" />
                  Rename
                </button>
                <div className="border-t border-border/30" />
                <button
                  onClick={() => {
                    setChatMenuOpen(false)
                    deleteCurrent().catch(() => toast('Could not delete the conversation.', 'error'))
                  }}
                  className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-destructive hover:bg-destructive/10 transition-colors"
                >
                  <Trash2 size={14} />
                  Delete
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Messages area */}
      <div ref={chat.scroller} className={`short-flow flex-1 min-h-0 py-6 relative ${messages.length > 0 ? 'overflow-y-auto' : 'overflow-hidden'}`}>
        {/* Top fade vignette */}
        <div className={`max-w-3xl mx-auto px-4 narrow:px-[16px] sm:px-8 space-y-6 ${messages.length === 0 ? 'h-full' : ''}`}>
        {historyStatus === 'failed' && <p role="alert">Could not load this conversation. <button className="underline" onClick={() => setRestoreAttempt(n => n + 1)}>Try again</button></p>}
        {historyStatus === 'loading' && <p role="status">Loading conversation…</p>}
        {/* Empty state */}
        {messages.length === 0 && historyStatus === 'ready' && (
          <div className="flex flex-col items-center justify-center h-full text-center">
            <DocBotMark variant="full" size={72} state={markState(activity.led)}/>
            <p className="mb-4 mt-2 flex items-center gap-1.5 text-xs text-muted-foreground max-lg:hidden"><StatusLed state={activity.led}/>{activity.status}</p>

            <h2 className="font-semibold text-xl tracking-tight text-foreground">Ask anything about your documents</h2>
            <p className="text-sm text-muted-foreground mt-2 max-w-sm leading-relaxed">
              Ask when a bill is due, check a source or propose a reminder.
            </p>
            {/* On a short screen they scroll with the page, so the message box above the menu stays small. */}
            {short && ideas}
          </div>
        )}

        {/* Message bubbles */}
        {messages.map((msg, i) => (
          // Keyed by conversation as well as position, so a card's edits never carry into another conversation.
          <div key={`${thread}:${i}`} ref={i === messages.length - 1 ? chat.newest : undefined} data-message className={`flex scroll-mt-4 gap-3 ${msg.role === 'user' ? 'justify-end' : ''}${i >= liveFrom && !still ? ' docbot-message-enter' : ''}`}>
            {msg.role === 'assistant' && <span className="max-lg:hidden"><DocBotMark size={20}/></span>}
            {/* On a phone DocBot's replies use the full width between the 16 px edges. */}
            <div className={`min-w-0 break-words ${msg.role === 'assistant' ? 'max-w-[85%] max-lg:max-w-full max-lg:flex-1' : 'max-w-[85%]'}`}>
              <div className={`rounded-lg px-4 py-3 text-sm leading-relaxed ${
                msg.role === 'user'
                  ? 'bg-muted text-foreground'
                  : 'bg-card border border-border text-foreground'
              }`}>
                {msg.role === 'assistant' ? (
                  <ReplyMarkdown>{msg.content}</ReplyMarkdown>
                ) : (
                  msg.content
                )}
              </div>
              {msg.role === 'assistant' && msg.action && (
                <AssistantActionCard action={msg.action} onOpenDocument={(id, section) =>
                  goTo(section === 'reminder' ? `/app/documents/${id}?tab=info#bill-reminder-heading` : `/app/documents/${id}`)} />
              )}
              {/* Citation pills */}
              {msg.sources && msg.sources.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <span className="text-xs text-muted-foreground mr-0.5 self-center">{foundNothing(msg) ? 'Looked in:' : 'Sources:'}</span>
                  {msg.sources.map((s, j) => (
                    <button
                      key={j}
                      onClick={() => navigate(`/app/documents/${s.document_id}`)}
                      className="inline-flex items-center gap-1.5 text-[0.6875rem] text-foreground bg-muted hover:bg-accent border border-border rounded-md pl-2 pr-2.5 py-1 transition-colors duration-150"
                    >
                      <span className="text-left"><span className="block"><FileText size={11} className="inline"/> {s.document_title}{s.line_start && <span className="font-mono"> · line {s.line_start}{s.line_end && s.line_end !== s.line_start ? '–'+s.line_end : ''}</span>}</span>{s.chunk_text && (foundNothing(msg) ? <span className="text-muted-foreground">{s.chunk_text}</span> : <mark className="bg-mark text-mark-text">{s.chunk_text}</mark>)}</span>
                    </button>
                  ))}
                </div>
              )}
              {/* Last, so what DocBot said, what needs a decision and where it came from are all read first. */}
              <AssistantTrace trace={msg.action?.trace} latest={i === latestReply} sourcesShown={!!msg.sources?.length} />
            </div>
          </div>
        ))}

        {/* Writing: three dots that pulse in turn (still under reduced motion), announced once by the hidden text. The mascot
            sits where the reply's will, so the reply does not shift sideways when it replaces the dots (design review M5). */}
        {loading && (
          <div className={`flex gap-3${still ? '' : ' docbot-message-enter'}`}>
            <span className="max-lg:hidden"><DocBotMark size={20}/></span>
            <div role="status" aria-label={`${ASSISTANT_NAME} is writing`} className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-5 py-4">
              <span className="sr-only">{ASSISTANT_NAME} is writing</span>
              <span className="docbot-dot"/><span className="docbot-dot"/><span className="docbot-dot"/>
            </div>
          </div>
        )}
        <div ref={chat.end} />
        </div>
      </div>

      {/* Floating input bar */}
      <div ref={composerBar} className="docbot-composer-bar short-bottom shrink-0 px-4 narrow:px-[16px] sm:px-8 py-4">
        <form onSubmit={handleSubmit} className="max-w-3xl mx-auto">
          {!short && ideas}
          <div className="relative group">
            <div className="docbot-composer relative flex narrow:flex-wrap items-end gap-2 narrow:gap-y-1 bg-card border border-input rounded-3xl p-2 narrow:p-1 focus-within:border-foreground transition-colors">
              <Link to="/app/upload" aria-label="Upload a document" className="grid size-10 narrow:size-[44px] shrink-0 place-items-center rounded-full"><Plus size={19}/></Link>
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                aria-label={`Message ${ASSISTANT_NAME}`} placeholder={`Message ${ASSISTANT_NAME}`}
                disabled={loading || historyStatus !== 'ready'}
                rows={1}
                data-focus-ring="container"
                className="min-w-0 flex-1 narrow:order-first narrow:basis-full resize-none bg-transparent px-3 py-2 text-sm focus:outline-none max-h-40 leading-relaxed placeholder:text-muted-foreground"
              />
              <div className="relative group/btn shrink-0 narrow:ml-auto">
                <Button
                  type="submit"
                  size="icon"
                  aria-label="Send message"
                  className="relative h-10 w-10 narrow:size-[44px] rounded-full transition-colors duration-150 disabled:opacity-40"
                  disabled={loading || historyStatus !== 'ready' || !input.trim()}
                >
                  <Send size={15} />
                </Button>
              </div>
            </div>
          </div>
        </form>
      </div>
    </div>
    {wide && hasActivity && !hideRail && <aside aria-label="Activity" className="w-72 overflow-auto border-l p-5"><DocBotActivity activity={activity}/></aside>}
    {phone && <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} label="More" detent="fit">
      {hasConversation && <Section header="This conversation">
        <Row icon={Pin} title={isPinned ? 'Unpin' : 'Pin conversation'} onSelect={fromSheet(pinCurrent)}/>
        <Row icon={Pencil} title="Rename" onSelect={thenFromSheet(renameCurrent)}/>
        <Row icon={Trash2} title="Delete" destructive onSelect={deleteFromSheet}/>
      </Section>}
      <Section header={ASSISTANT_NAME}>
        <Row icon={ActivityIcon} title="Activity" onSelect={thenFromSheet(toggleActivity)}/>
        {/* The new page replaces the sheet's history entry, so back returns to DocBot. */}
        <Row icon={History} title="Recent chats" accessory="chevron" onSelect={() => { navigate('/app/chats', { replace: true }); setMoreOpen(false) }}/>
      </Section>
    </Sheet>}
    {/* On a phone Activity is a sheet like the rest of the bar's menus (design review L4); desktop keeps its dialog. */}
    {phone ? <Sheet open={activityOpen} onClose={() => setActivityOpen(false)} label="Activity" detent="fit">
      <div className="px-4"><p className="mb-4 font-semibold tracking-tight">Activity</p>
        {hasActivity ? <DocBotActivity activity={activity}/> : <p className="text-sm text-muted-foreground">{activity.status}</p>}</div>
    </Sheet>
    : <Dialog open={activityOpen} onOpenChange={setActivityOpen}><DialogPortal><DialogOverlay className="fixed inset-0 z-40 bg-black/60"/><DialogContent aria-describedby={undefined} className="fixed inset-x-3 top-[12%] z-50 mx-auto max-h-[75dvh] max-w-md overflow-auto rounded-2xl border bg-card p-5">
      <div className="mb-4 flex justify-between"><DialogTitle>Activity</DialogTitle><DialogClose>Close</DialogClose></div>
      {hasActivity ? <DocBotActivity activity={activity}/> : <p>{activity.status}</p>}
    </DialogContent></DialogPortal></Dialog>}
    {renameDialog}{confirmDialog}
    </div>
  )
}
