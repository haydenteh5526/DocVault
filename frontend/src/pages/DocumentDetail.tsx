import { irishToday, parseTimestamp } from '@/lib/dates'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useState, useRef } from 'react'
import { kindOf } from '@/lib/kinds'
import { ASSISTANT_NAME } from '@/lib/assistant'
import { useConfirm } from '@/components/ConfirmDialog'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { ArrowLeft, FileText, Info, Eye, MessageSquare, Send, Bot, Check, Share2, X, Plus, Tag as TagIcon, Loader2, Download, Star, Trash2, User, Sparkles, AlertTriangle, BookOpen, Zap, Hash, ChevronLeft, ChevronRight } from 'lucide-react'
import { ReplyMarkdown } from '@/components/ReplyMarkdown'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Input } from '@/components/ui/input'
import { Card, CardContent } from '@/components/ui/card'
import { getDocument, shareDocument, findSimilarDocuments, getTags, createTag, addTagToDocument, removeTagFromDocument, deleteDocument, listConversations, getConversation, getCategories, createCategory, moveToCategory, type Document, type Tag, type SimilarDocument } from '@/lib/api'
import { useToast } from '@/components/Toast'
import { TAG_NAME_MAX } from '@/lib/nameLimits'
import { DocBotMark } from '@/components/DocBotMark'
import { ReadFailed } from '@/components/ReadFailed'
import { hasNoText } from '@/components/DocumentStatus'
import { freshLinks, isPdfLink, ORIGINAL_FAILED, useOriginalLink, type OriginalLinks } from '@/lib/originalLink'
import { StatusLed } from '@/components/vault/StatusLed'
import { BillReviewPanel } from '@/components/BillReview'
import { BillSplitPanel } from '@/components/BillSplit'
import { BillReminderPanel } from '@/components/BillReminder'
import { ApiError, addHousemate, removeHousemate, previewBillSplit, saveBillSplit, proposeReminder, approveReminder, cancelReminder, type BillConfirmation } from '@/lib/api'
import { confirmBillAndRefresh, reloadDocument } from '@/lib/billConfirm'
import { storeReminderProposal } from '@/lib/billReminder'
import { useChatScroll } from '@/lib/useChatScroll'
import { useReturnFocus } from '@/lib/useReturnFocus'
import { askDocument } from '@/lib/documentChat'
import { documentQuestions, rememberDocumentChat, useDocumentQuestions, type ChatMessage } from '@/lib/waitingReplies'
import { AssistantActionCard } from '@/components/AssistantAction'
import { AssistantTrace } from '@/components/AssistantTrace'
import { refreshBillData, storeHousemates, storeSavedSplit } from '@/lib/billSplit'
import { useAuth } from '@/lib/auth'
import { usePageSession } from '@/lib/session'
import { changeFavourite, FAVOURITE_FAILED, patchDocument, refreshDocument } from '@/lib/documentCache'
import { refreshDocuments } from '@/lib/refreshDocuments'
import { isGeneratedSummary } from '@/lib/summary'
import { useHousemates } from '@/lib/housemates'
import { useHouseholdPreferences } from '@/lib/householdPreferences'
import { BILL_PREVIEW, useMediaQuery } from '@/lib/useMediaQuery'
import { useReducedMotion } from '@/lib/useReducedMotion'

/**
 * Wraps occurrences of meaningful query words (≥4 chars) in <mark> so a document
 * opened from Search shows where the query matched. Case-insensitive.
 */
function highlightMatches(text: string, term: string | null) {
  const tokens = (term || '').split(/\s+/).map(t => t.trim()).filter(t => t.length >= 4)
  if (tokens.length === 0) return text
  const escaped = tokens.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const re = new RegExp(`(${escaped.join('|')})`, 'gi')
  const lower = tokens.map(t => t.toLowerCase())
  return text.split(re).map((part, i) =>
    lower.includes(part.toLowerCase())
      ? <mark key={i} className="bg-amber-200 dark:bg-amber-500/40 text-foreground rounded px-0.5">{part}</mark>
      : part,
  )
}

export default function DocumentDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  // Every delete in the app asks with the app's own confirmation (Revision 7).
  const [confirm, confirmDialog, dismissConfirm] = useConfirm()
  const docQuery = useQuery({
    queryKey: ['document', id],
    enabled: !!id,
    queryFn: async () => {
      const data = await getDocument(id!)
      if (!data || !data.id) throw new Error('Document not found')
      return data
    },
    // Poll while the document is still being processed, then stop.
    refetchInterval: (query) => {
      const s = query.state.data?.processing_status
      return s && s !== 'complete' && s !== 'failed' ? 3000 : false
    },
  })
  const doc = docQuery.data ?? null
  const { hash, state } = useLocation()
  // Opened from the Overview: the breadcrumb and back button lead back there.
  const fromOverview = (state as { from?: unknown } | null)?.from === 'overview'
  useEffect(() => {
    if (docQuery.data?.id && ['#bill-review-heading', '#bill-reminder-heading', '#bill-split-heading'].includes(hash)) {
      const heading = document.getElementById(hash.slice(1))
      heading?.scrollIntoView({ block: 'start' })
      heading?.focus({ preventScroll: true })
    }
  }, [docQuery.data?.id, hash])
  const { accountId } = useAuth()
  const session = usePageSession()
  const housemates = useHousemates(!!(doc?.bill_review || doc?.confirmed_bill))
  const preferences = useHouseholdPreferences(!!(doc?.bill_review || doc?.confirmed_bill))
  // A failed reload keeps the document already loaded; only a document that never loaded is "not found".
  const notFound = docQuery.isError && !docQuery.data
  // Cache-backed setter so existing optimistic `setDoc({...doc, ...})` calls
  // keep working unchanged.
  // A result that arrives after the session has ended is not put in the next one's cache.
  const setDoc = (updated: Document) => { if (session.isCurrent()) queryClient.setQueryData(['document', id], updated) }
  const [searchParams] = useState(() => new URLSearchParams(window.location.search))
  const highlightTerm = searchParams.get('q')
  const initialTab = (['preview', 'info', 'ask'].includes(searchParams.get('tab') || '') ? searchParams.get('tab') : 'info') as 'preview' | 'info' | 'ask'
  const [tab, setTabState] = useState<'preview' | 'info' | 'ask'>(initialTab)
  const [downloading, setDownloading] = useState(false)
  const { toast, clear } = useToast()
  const content = useRef<HTMLDivElement>(null)
  const wide = useMediaQuery(BILL_PREVIEW)
  const [retried, setRetried] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const readingBanner = useRef<HTMLDivElement>(null)
  const titleHeading = useRef<HTMLHeadingElement>(null)
  const previousStatus = useRef<string | undefined>(undefined)
  const status = doc?.processing_status

  // The page stays mounted when another document opens, so everything below that holds a draft or a result is keyed by
  // document, and a question about the last one is closed.
  useLayoutEffect(() => {
    dismissConfirm()
    setRetried(false)
    setAnnouncement('')
    previousStatus.current = undefined
  }, [id, dismissConfirm])

  useLayoutEffect(() => {
    const previous = previousStatus.current
    previousStatus.current = status
    const wasReading = previous === 'pending' || previous === 'processing'
    if (status === 'failed' && wasReading) {
      setAnnouncement(`${retried ? 'Still could' : 'Could'} not read ${doc?.title}.`)
    }
    if (retried && status === 'complete' && (wasReading || previous === 'failed')) {
      setAnnouncement(`Finished reading ${doc?.title}.`)
      // Removing the focused banner or retry panel leaves focus on the body.
      const active = document.activeElement
      if (!active || active === document.body || active === document.documentElement || active === readingBanner.current) {
        titleHeading.current?.focus()
      }
    } else if (retried && previous === 'failed') {
      readingBanner.current?.focus()
    }
  }, [status, retried, doc?.title])

  function onRetried(updated: Document) {
    setDoc(updated)
    setRetried(true)
  }

  function setTab(newTab: 'preview' | 'info' | 'ask') {
    setTabState(newTab)
    const params = new URLSearchParams(window.location.search)
    params.set('tab', newTab)
    window.history.replaceState({}, '', `${window.location.pathname}?${params.toString()}`)
  }

  const tabRow = useRef<HTMLDivElement>(null)
  const loaded = doc !== null
  useLayoutEffect(() => {
    // With large text the row of tabs scrolls sideways, so the chosen one is brought into view.
    const row = tabRow.current
    const chosen = row?.querySelector('[aria-pressed="true"]')?.getBoundingClientRect()
    if (row && chosen) {
      const { left, width } = row.getBoundingClientRect()
      row.scrollLeft += chosen.left + chosen.width / 2 - left - width / 2
    }
    // On a short screen the page scrolls as one, so another tab starts at its top, under the tabs.
    const page = content.current?.parentElement
    const passed = page ? page.getBoundingClientRect().top - content.current!.getBoundingClientRect().top : 0
    if (page && passed > 0) page.scrollTop -= passed
  }, [tab, loaded])

  // "Open bill" on a card in the Ask AI panel. This bill is already open, so its Summary tab is shown instead.
  const showReminder = useRef(false)
  useLayoutEffect(() => {
    if (tab !== 'info' || !showReminder.current) return
    showReminder.current = false
    const heading = document.getElementById('bill-reminder-heading')
    heading?.scrollIntoView({ block: 'start' })
    heading?.focus({ preventScroll: true })
  }, [tab])
  function openFromCard(documentId: string, section?: 'reminder') {
    const here = documentId === id
    showReminder.current = here && section === 'reminder'
    setTab('info')
    // A document's chat holds only its own cards. If one ever belonged to another bill, it would open that bill.
    if (!here) navigate(`/app/documents/${documentId}?tab=info${section === 'reminder' ? '#bill-reminder-heading' : ''}`)
  }

  if (notFound) {
    return (
      <div className="flex flex-col items-center justify-center-safe h-full overflow-y-auto text-center p-8">
        <FileText size={48} className="shrink-0 text-muted-foreground/20 mb-4" />
        <h3 className="text-lg font-semibold text-foreground/80">Document not found</h3>
        <p className="text-sm text-muted-foreground mt-1">This document may have been deleted or you don't have access.</p>
        <button onClick={() => navigate(-1)} className="mt-6 shrink-0 px-5 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium transition-colors">
          Go back
        </button>
      </div>
    )
  }

  if (!doc) {
    return (
      <div role="status" className="p-8 max-w-5xl mx-auto">
        <span className="sr-only">Loading the document…</span>
        <Skeleton className="h-8 w-64 max-w-full mb-6" />
        <Skeleton className="h-10 w-80 max-w-full mb-6" />
        <Skeleton className="h-[70vh] rounded-xl" />
      </div>
    )
  }

  const isFailed = status === 'failed'
  const isProcessing = status && status !== 'complete' && !isFailed
  const isBill = !!(doc.bill_review || doc.confirmed_bill)
  // At 75rem and wider the original page sits beside the bill panels, so every value can be checked against it.
  const originalBeside = wide && isBill && !!doc.image_url

  async function confirmBill(body: BillConfirmation) {
    const documentId = doc!.id
    try {
      await confirmBillAndRefresh(queryClient, documentId, body)
    } catch (error) {
      // The panel unmounts when the refreshed document has neither candidates nor a confirmed bill.
      if (error instanceof ApiError && error.code === 'no_bill_review') {
        const fresh = queryClient.getQueryData<Document>(['document', id])
        if (!fresh?.bill_review && !fresh?.confirmed_bill) toast(error.message, 'error')
      }
      throw error
    }
  }

  const documentId = doc.id
  // The original can be opened. Only the links are stored: what the owner changed meanwhile stays.
  const storeLinks = (links: OriginalLinks) => {
    clear('original-' + documentId)
    queryClient.setQueryData<Document>(['document', documentId], old => old && { ...old, ...links })
  }

  async function handleDownload() {
    setDownloading(true)
    try {
      // The file belongs to whoever is signed in when the button is pressed, so it never opens after that ends.
      const links = await session.keep(freshLinks(doc!, 'download_url'))
      storeLinks(links)
      // The server signed this link to save the file under its title, so the page stays where it is.
      const a = document.createElement('a')
      a.href = links.download_url!
      document.body.appendChild(a)
      a.click()
      a.remove()
    } catch {
      toast(ORIGINAL_FAILED, 'error', { about: 'original-' + documentId })
    } finally {
      setDownloading(false)
    }
  }

  async function handleDelete() {
    if (!doc) return
    const cache = queryClient.getQueryCache()
    const queryKey = ['document', doc.id]
    const original = cache.find({ queryKey })
    const current = () => session.isCurrent()
      && original && cache.find({ queryKey }) === original
    function refreshAfterDelete() {
      void refreshDocuments(queryClient)
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
      void queryClient.invalidateQueries({ queryKey: ['warranties'] })
      void queryClient.invalidateQueries({ queryKey: ['document-search'] })
      void queryClient.invalidateQueries({ queryKey, refetchType: 'none' })
    }
    if (!(await confirm('Are you sure you want to delete this document?', 'Delete')) || !current()) return
    try {
      await deleteDocument(doc.id)
      if (!current()) return
      toast('Document deleted', 'success')
      refreshAfterDelete()
      navigate(fromOverview ? '/app' : '/app/documents')
    } catch (error) {
      if (!current()) return
      const alreadyDeleted = error instanceof ApiError && error.status === 404
      toast(alreadyDeleted ? 'This document has already been deleted.' : 'Failed to delete document', 'error')
      if (alreadyDeleted) refreshAfterDelete()
    }
  }

  async function handleToggleFavourite() {
    if (!doc) return
    try {
      const saved = await changeFavourite(queryClient, doc.id, !doc.is_favourite)
      if (saved !== null) toast(saved ? 'Added to favourites' : 'Removed from favourites', 'success', { about: 'favourite-' + doc.id })
    } catch {
      toast(FAVOURITE_FAILED, 'error', { about: 'favourite-' + doc.id })
    }
  }

  const kind = kindOf(doc.document_type)
  return (
    <div className={`short-page flex flex-col h-full bg-muted/10 ${isFailed ? 'overflow-y-auto' : 'overflow-hidden'}`}>
      {/* Hero Section */}
      <div className="group/hero relative shrink-0 bg-background px-4 narrow:px-[16px] pt-6 sm:px-8">
          {/* On a phone the title takes the full width and the actions wrap below it. */}
          <div className="flex items-start gap-5 max-lg:flex-wrap max-lg:gap-y-3">
            <Button variant="ghost" size="icon" onClick={() => fromOverview ? navigate('/app') : navigate(-1)} className="shrink-0 rounded-full hover:bg-accent max-lg:hidden" aria-label={fromOverview ? 'Back to Overview' : 'Go back'}>
              <ArrowLeft size={18} className="text-muted-foreground" />
            </Button>
            
            <div className="flex-1 min-w-0 pt-0.5 max-lg:basis-full">
              {/* Breadcrumbs */}
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1 max-lg:hidden">
                {fromOverview
                  ? <button onClick={() => navigate('/app')} className="shrink-0 whitespace-nowrap hover:text-foreground transition-colors">Overview</button>
                  : <button onClick={() => navigate('/app/documents')} className="shrink-0 whitespace-nowrap hover:text-foreground transition-colors">All Documents</button>}
                <span>/</span>
                {doc.document_type && <>
                  {kind
                    ? <button onClick={() => navigate(`/app/documents?type=${kind}`)} className="shrink-0 whitespace-nowrap hover:text-foreground transition-colors">{doc.document_type}</button>
                    : <span>{doc.document_type}</span>}
                  <span>/</span>
                </>}
                <span className="text-foreground/70 truncate">{doc.title}</span>
              </div>
              <div className="flex items-center gap-3">
                <h1 ref={titleHeading} tabIndex={-1} className="text-2xl font-semibold tracking-tight text-foreground/90 max-lg:line-clamp-2 narrow:line-clamp-none [overflow-wrap:anywhere] lg:truncate">{doc.title}</h1>
                {doc.is_favourite && <Star className="h-5 w-5 text-amber-500 fill-amber-500 shrink-0" />}
              </div>
              
              <div className="flex flex-wrap items-center gap-2 mt-2">
                {doc.brand && <Badge variant="secondary">{doc.brand}</Badge>}
                {doc.document_type && <Badge variant="outline">{doc.document_type}</Badge>}
                {doc.category_id && <Badge variant="outline" className="bg-primary/[0.03] text-primary border-primary/20 group-has-[[data-filing]]/hero:hidden">Categorised</Badge>}
                <span className="text-xs text-muted-foreground font-medium pl-1">
                  {formatFileSize(doc.file_size)} • Uploaded {parseTimestamp(doc.created_at).toLocaleDateString()}
                </span>
              </div>
            </div>

            {/* Top right actions; on a phone they wrap rather than run off the edge. */}
            <div className="flex items-center gap-2 shrink-0 max-lg:flex-wrap max-lg:shrink">
              <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full hover:bg-amber-500/10" onClick={handleToggleFavourite} aria-label={doc.is_favourite ? 'Remove from favourites' : 'Add to favourites'}>
                <Star size={16} className={doc.is_favourite ? 'fill-amber-500 text-amber-500' : 'text-muted-foreground'} />
              </Button>
              {doc.image_url && (
                // On the smallest phones Download and Share are the same 44 px circle.
                <Button variant="outline" size="sm" className="h-9 rounded-full max-sm:size-11 max-sm:p-0 narrow:size-11 narrow:p-0" disabled={downloading} onClick={() => void handleDownload()}>
                  {/* Icon-only on the smallest phones, so the actions keep one line; the label is still read out. */}
                  <Download size={14} className="sm:mr-1.5" /> <span className="max-sm:sr-only">Download</span>
                </Button>
              )}
              <ShareButton key={doc.id} documentId={doc.id} />
              <Button variant="ghost" size="icon" aria-label="Delete document" className="h-9 w-9 rounded-full hover:bg-destructive/10" onClick={handleDelete}>
                <Trash2 size={16} className="text-muted-foreground hover:text-destructive" />
              </Button>
            </div>
          </div>

          <p role="status" className="sr-only">{announcement}</p>
          {isFailed && (
            <ReadFailed key={doc.id} doc={doc} failedAgain={retried}
              onAnnounce={setAnnouncement} onRetried={onRetried} />
          )}
          {hasNoText(doc) && (
            <p className="mt-5 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              No text was found in this file. You can view and download it, but search and DocBot can't use it. If it is a scan, try a clearer one.
            </p>
          )}
          {isProcessing && (
            <div role="status" ref={readingBanner} tabIndex={-1} className="mt-5 rounded-xl border border-primary/20 bg-primary/[0.04] p-4 flex items-center gap-4">
              <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center shrink-0">
                <Loader2 size={16} className="text-primary-foreground animate-spin" />
              </div>
              <p className="text-sm font-semibold text-primary">Reading the text…</p>
            </div>
          )}

          {!isProcessing && !isFailed && doc.document_type && (
            <FilingSuggestion key={`${accountId}-${doc.id}`} doc={doc} content={content} />
          )}
      </div>

      {/* On a short screen the failure panel can otherwise squeeze the tabs and details out of view. */}
      <div ref={content} className={`short-flow flex flex-1 flex-col ${isFailed ? 'min-h-96' : 'min-h-0'}`}>
          {/* Tabs */}
          <div ref={tabRow} data-tabs className="short-top flex shrink-0 gap-1 border-b border-border/40 bg-background px-4 narrow:px-[16px] narrow:overflow-x-auto pt-6 sm:px-8">
            <TabButton active={tab === 'info'} onClick={() => setTab('info')} icon={<FileText size={14} />} label="Summary" />
            <TabButton active={tab === 'preview'} onClick={() => setTab('preview')} icon={<Eye size={14} />} label="Preview" />
            <TabButton active={tab === 'ask'} onClick={() => setTab('ask')} icon={<MessageSquare size={14} />} label="Ask AI" />
          </div>

      {/* Main Content Area */}
      {tab === 'ask' && (
        <div className="short-flow flex-1 flex flex-col overflow-hidden">
          <DocumentChat key={doc.id} documentId={doc.id} documentTitle={doc.title} onOpenDocument={openFromCard} />
        </div>
      )}
      {/* Stays mounted while hidden so an unsaved bill correction survives a tab switch. */}
      <div hidden={tab === 'ask'} className="short-flow flex-1 overflow-auto p-4 narrow:px-[16px] sm:p-8 relative">
        <div className={`mx-auto space-y-6 pb-20 ${originalBeside ? 'max-w-[90rem]' : 'max-w-5xl'}`}>

      {tab === 'preview' && (
        <div className="">
        <Card className="border-border overflow-hidden">
          <CardContent className="p-0 bg-background/50">
            {doc.image_url ? (
              <OriginalPage key={doc.id} doc={doc} onNewLinks={storeLinks} />
            ) : (
              <div className="h-[60vh] flex flex-col items-center justify-center text-muted-foreground bg-muted/10">
                <FileText size={48} className="mb-4 opacity-20" />
                <p className="text-sm font-medium">No preview available</p>
              </div>
            )}
          </CardContent>
        </Card>
        </div>
      )}

      

      <div hidden={tab !== 'info'}>
        <div className={originalBeside ? 'grid items-start gap-6 grid-cols-[minmax(0,1fr)_minmax(0,28rem)]' : undefined}>
        <div className="min-w-0 space-y-6">
          {(doc.bill_review || doc.confirmed_bill) && (
            <BillReviewPanel
              key={`review-${doc.id}`}
              documentId={doc.id}
              review={doc.bill_review ?? null}
              confirmed={doc.confirmed_bill ?? null}
              processing={!!isProcessing}
              onViewOriginal={() => setTab('preview')}
              onConfirm={confirmBill}
              onRefresh={() => reloadDocument(queryClient, doc.id)}
            />
          )}
          {(doc.bill_review || doc.confirmed_bill) && (
            <BillSplitPanel
              key={doc.id}
              confirmed={doc.confirmed_bill ?? null}
              split={doc.bill_split ?? null}
              housemates={housemates.data}
              housematesFailed={housemates.isError}
              preferences={preferences.data}
              onAddHousemate={async label => {
                const created = await addHousemate(label)
                storeHousemates(queryClient, accountId, list => [...list, created])
              }}
              onRemoveHousemate={async removedId => {
                try {
                  await removeHousemate(removedId)
                } catch (error) {
                  // Already removed (in another tab, say): the list only needs to catch up.
                  if (!(error instanceof ApiError && error.status === 404)) throw error
                }
                storeHousemates(queryClient, accountId, list => list.filter(h => h.id !== removedId))
              }}
              onPreview={body => previewBillSplit(doc.id, body)}
              onSave={async body => {
                const saved = await saveBillSplit(doc.id, body)
                storeSavedSplit(queryClient, doc.id, saved)
                return saved
              }}
              onRefresh={() => refreshBillData(queryClient, doc.id, accountId)}
            />
          )}
          {(doc.bill_review || doc.confirmed_bill) && (
            <BillReminderPanel
              key={`reminder-${doc.id}`}
              title={doc.title}
              confirmed={doc.confirmed_bill ?? null}
              split={doc.bill_split ?? null}
              proposals={doc.reminder_proposals ?? []}
              today={irishToday()}
              onPropose={async body => {
                const result = await proposeReminder(doc.id, body)
                storeReminderProposal(queryClient, doc.id, result)
                return result
              }}
              onApprove={async proposal => {
                const result = await approveReminder(doc.id, proposal.id, proposal.details)
                storeReminderProposal(queryClient, doc.id, result)
                return result
              }}
              onCancel={async proposal => {
                const result = await cancelReminder(doc.id, proposal.id)
                storeReminderProposal(queryClient, doc.id, result)
                return result
              }}
              onRefresh={() => refreshBillData(queryClient, doc.id, accountId)}
            />
          )}
          {isProcessing ? (
            <Card className="border-border">
              <CardContent className="p-8">
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <Loader2 size={28} className="animate-spin text-primary mb-4" />
                  <p className="text-sm font-medium">Analysing document...</p>
                  <p className="text-xs text-muted-foreground mt-1">Extracting the text and indexing it for search.</p>
                </div>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* AI Summary */}
              {isGeneratedSummary(doc.summary) && doc.summary && (
                <RichSummary summary={doc.summary} onTopicClick={(topic) => { askDocument(queryClient, session, doc.id, `Tell me about ${topic} in this document`); setTab('ask') }} />
              )}

              {/* Key Information */}
              <Card className="border-border">
                <CardContent className="p-6">
                  <h3 className="text-sm font-semibold mb-4 text-foreground/80 flex items-center gap-2">
                    <Info size={15} className="text-primary" /> Key Information
                  </h3>
                  <div className="grid grid-cols-2 narrow:grid-cols-1 md:grid-cols-4 gap-4">
                    {doc.document_type && (
                      <div className="rounded-lg bg-muted/30 p-3">
                        <p className="text-[0.625rem] uppercase tracking-wider text-muted-foreground mb-1">Type</p>
                        <p className="text-sm font-semibold">{doc.document_type}</p>
                      </div>
                    )}
                    {doc.brand && (
                      <div className="rounded-lg bg-muted/30 p-3">
                        <p className="text-[0.625rem] uppercase tracking-wider text-muted-foreground mb-1">Brand</p>
                        <p className="text-sm font-semibold">{doc.brand}</p>
                      </div>
                    )}
                    {doc.model && (
                      <div className="rounded-lg bg-muted/30 p-3">
                        <p className="text-[0.625rem] uppercase tracking-wider text-muted-foreground mb-1">Model</p>
                        <p className="text-sm font-semibold">{doc.model}</p>
                      </div>
                    )}
                    <div className="rounded-lg bg-muted/30 p-3">
                      <p className="text-[0.625rem] uppercase tracking-wider text-muted-foreground mb-1">File size</p>
                      <p className="text-sm font-semibold">{formatFileSize(doc.file_size)}</p>
                    </div>
                  </div>
                  <div className="mt-4">
                    <TagEditor key={doc.id} doc={doc} onChange={tags => {
                      patchDocument(queryClient, documentId, { tags })
                      // A read that began before the change must not put the old tags back.
                      refreshDocument(queryClient, documentId)
                    }} />
                  </div>
                </CardContent>
              </Card>

              {/* Extracted Text (expandable) */}
              {doc.raw_text && !hasNoText(doc) && (
                <Card className="border-border">
                  <CardContent className="p-6">
                    <details open={!!highlightTerm}>
                      <summary className="max-lg:min-h-[44px] text-sm font-semibold text-foreground/80 cursor-pointer flex narrow:flex-wrap items-center gap-2 select-none">
                        <FileText size={15} className="text-primary" /> Extracted Text
                        <span className="text-xs text-muted-foreground font-normal ml-2">({doc.raw_text.split(/\s+/).length.toLocaleString()} words)</span>
                      </summary>
                      <div className="mt-4 max-h-[50vh] overflow-auto rounded-lg bg-muted/20 p-4">
                        <pre className="text-sm leading-7 font-[system-ui] whitespace-pre-wrap narrow:wrap-anywhere">{highlightMatches(doc.raw_text, highlightTerm)}</pre>
                      </div>
                    </details>
                  </CardContent>
                </Card>
              )}

              {/* Related Documents */}
              {doc.raw_text && !hasNoText(doc) && (
                <RelatedDocuments key={doc.id} documentId={doc.id} />
              )}
            </>
          )}
        </div>
        {originalBeside && (
          <aside aria-label="Original bill" className="sticky top-0 max-h-[calc(100vh-12rem)] overflow-auto rounded-lg border bg-card">
            <OriginalPage key={doc.id} doc={doc} onNewLinks={storeLinks} />
          </aside>
        )}
        </div>
      </div>

        </div>
      </div>

      </div>
      {confirmDialog}
    </div>
  )
}

function FilingSuggestion({ doc, content }: { doc: Document; content: React.RefObject<HTMLDivElement | null> }) {
  const [phase, setPhase] = useState<'suggest' | 'filing' | 'filed' | 'hidden'>('suggest')
  const [leaving, setLeaving] = useState(false)
  const [minHeight, setMinHeight] = useState<number>()
  const strip = useRef<HTMLDivElement>(null)
  const previousTop = useRef<number | undefined>(undefined)
  const still = useReducedMotion()
  const session = usePageSession()
  const queryClient = useQueryClient()
  const { toast } = useToast()

  // Only presentation depends on these timers. A successful move is already in the cache.
  useEffect(() => {
    if (phase !== 'filed') return
    const timer = setTimeout(() => setLeaving(true), 1000)
    return () => clearTimeout(timer)
  }, [phase])

  useLayoutEffect(() => {
    if (!leaving) return
    if (still) { setPhase('hidden'); return }
    const timer = setTimeout(() => {
      previousTop.current = content.current?.getBoundingClientRect().top
      setPhase('hidden')
    }, 210)
    return () => clearTimeout(timer)
  }, [leaving, still, content])

  // Move the existing tabs and scroll container together from their pre-removal position.
  useLayoutEffect(() => {
    const node = content.current
    if (phase !== 'hidden' || still || !node || previousTop.current === undefined) return
    const dy = previousTop.current - node.getBoundingClientRect().top
    const animation = node.animate?.([{ transform: `translateY(${dy}px)` }, { transform: 'none' }],
      { duration: 200, easing: 'cubic-bezier(.2, 0, 0, 1)' })
    return () => animation?.cancel()
  }, [phase, still, content])

  if (phase === 'hidden' || !doc.document_type || (doc.category_id && phase === 'suggest')) return null
  const type = doc.document_type
  const filing = phase === 'filing'
  const disabled = phase !== 'suggest' || leaving

  function preserveFocus() {
    if (strip.current?.contains(document.activeElement)) {
      content.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus({ preventScroll: true })
    }
  }

  async function handleFile() {
    if (disabled) return
    const queryKey = ['document', doc.id]
    const cache = queryClient.getQueryCache()
    const original = cache.find({ queryKey })
    // A login or logout can replace the cache between any two requests, even for the same key.
    const current = () => session.isCurrent()
      && original && cache.find({ queryKey }) === original && queryClient.getQueryData<Document>(queryKey)?.id === doc.id
    if (!current()) return
    preserveFocus()
    setMinHeight(strip.current?.getBoundingClientRect().height)
    setPhase('filing')
    try {
      const existing = (await getCategories()).find(c => c.name.trim().toLowerCase() === type.toLowerCase())
      if (!current()) return
      const cat = existing ?? await createCategory(type)
      if (!current()) return
      if (!existing) void queryClient.invalidateQueries({ queryKey: ['categories'] })
      await moveToCategory(doc.id, cat.id)
      if (!current()) return
      setPhase('filed')
      queryClient.setQueryData<Document>(queryKey, latest =>
        latest?.id === doc.id ? { ...latest, category_id: cat.id } : undefined)
      void refreshDocuments(queryClient)
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
    } catch {
      if (!current()) return
      setPhase('suggest')
      setMinHeight(undefined)
      toast('Could not file this document. Try again.', 'error')
    }
  }

  function handleDismiss() {
    if (disabled) return
    preserveFocus()
    setLeaving(true)
  }

  return (
    <div ref={strip} style={{ minHeight }} data-filing={phase === 'filed' || undefined}
      className={`vault-well mt-4 flex items-center gap-3 rounded-2xl px-4 py-3 max-sm:flex-wrap ${leaving ? 'vault-suggest-exit' : 'vault-suggest-enter'}`}>
      <DocBotMark variant="head" size={22} state={filing ? 'working' : 'idle'} />
      {phase === 'filed' ? (
        <p role="status" className="flex min-w-0 flex-1 items-center gap-2 text-sm text-[var(--vault-ink)]"><StatusLed state="clear" />Filed under {type}.</p>
      ) : (
        <>
          <p className="min-w-0 flex-1 text-sm text-[var(--vault-ink-2)] max-sm:min-w-[calc(100%-3rem)]">
            I can file this under <strong className="font-semibold text-[var(--vault-ink)]">{type}</strong> for you.
          </p>
          <div className="flex shrink-0 items-center gap-2 max-sm:w-full narrow:flex-wrap">
            <button type="button" disabled={disabled} onClick={() => void handleFile()} className="press inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--vault-ink)] px-3.5 text-xs font-medium text-[var(--vault-canvas)] hover:opacity-90 disabled:opacity-50 lg:min-h-9">{filing ? 'Filing…' : `File in ${type}`}</button>
            <button type="button" disabled={disabled} onClick={handleDismiss} className="press inline-flex min-h-11 items-center justify-center rounded-full px-3 text-xs font-medium text-[var(--vault-ink-2)] hover:bg-accent/50 hover:text-[var(--vault-ink)] disabled:opacity-50 lg:min-h-9">Not now</button>
          </div>
        </>
      )}
    </div>
  )
}

function OriginalPage({ doc, onNewLinks }: { doc: Document; onNewLinks: (links: OriginalLinks) => void }) {
  const { url, failed, retry } = useOriginalLink(doc, onNewLinks)
  const { clear } = useToast()
  // The page says so here, with a button, so a message about a failed download would only cover it.
  useEffect(() => { if (failed) clear('original-' + doc.id) }, [failed, clear, doc.id])
  if (failed) return (
    <div role="alert" className="flex h-[60vh] flex-col items-center justify-center gap-3 p-4 text-center">
      <p className="text-sm font-medium">{ORIGINAL_FAILED}</p>
      <Button variant="outline" size="sm" className="pointer-coarse:min-h-11" onClick={retry}>Try again</Button>
    </div>
  )
  if (!url) return <div role="status" className="p-4"><span className="sr-only">Opening the original…</span><Skeleton className="h-[60vh]" /></div>
  if (isPdfLink(url)) return <PdfViewer url={url} title={doc.title} />
  return (
    <div className="flex items-center justify-center p-4 bg-muted/30">
      <img src={url} alt={doc.title} className="max-w-full max-h-[75vh] rounded-md border" />
    </div>
  )
}

function formatFileSize(bytes: number | null): string {
  if (!bytes) return '—'
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / 1024).toFixed(1)} KB`
}

function TabButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button aria-pressed={active} onClick={onClick} className="relative px-5 py-2.5 text-sm font-semibold transition-colors duration-200 group flex items-center gap-2 whitespace-nowrap max-sm:px-3 narrow:shrink-0">
      <span className={`relative z-10 flex items-center gap-2 ${active ? 'text-foreground' : 'text-muted-foreground group-hover:text-foreground/80'}`}>
        <span className={active ? 'text-primary' : ''}>{icon}</span>
        {label}
      </span>
      {active && (
        <div className="absolute inset-0 bg-background rounded-t-lg border-t border-l border-r border-border/50 z-0" />
      )}
      {!active && (
        <div className="absolute inset-0 bg-accent/0 group-hover:bg-accent/50 rounded-t-lg z-0 transition-colors" />
      )}
    </button>
  )
}

function Badge({ children, variant = 'secondary', className = '' }: { children: React.ReactNode, variant?: 'secondary' | 'outline', className?: string }) {
  const base = "inline-flex items-center rounded-full px-2.5 py-0.5 text-[0.6875rem] font-semibold transition-colors"
  const variants = {
    secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80 border border-transparent",
    outline: "border border-border/60 text-foreground"
  }
  return <span className={`${base} ${variants[variant]} ${className}`}>{children}</span>
}

function TagEditor({ doc, onChange }: { doc: Document; onChange: (tags: Tag[]) => void }) {
  const session = usePageSession()
  const [allTags, setAllTags] = useState<Tag[]>([])
  const [input, setInput] = useState('')
  const [adding, setAdding] = useState(false)
  const docTags = doc.tags || []
  const { toast, clear } = useToast()
  const changed = (tags: Tag[]) => { clear('tags-' + doc.id); onChange(tags) }
  const ADD_FAILED = 'Could not add the tag. Try again.'

  useEffect(() => { getTags().then(setAllTags) }, [])

  async function attach(tag: Tag) {
    try {
      await addTagToDocument(doc.id, tag.id)
      changed([...docTags, tag])
    } catch {
      toast(ADD_FAILED, 'error', { about: 'tags-' + doc.id })
    }
  }

  async function detach(tag: Tag) {
    try {
      await removeTagFromDocument(doc.id, tag.id)
      changed(docTags.filter(t => t.id !== tag.id))
    } catch {
      toast('Could not remove the tag. Try again.', 'error', { about: 'tags-' + doc.id })
    }
  }

  async function createAndAttach() {
    const name = input.trim()
    if (!name) return
    try {
      const tag = await createTag(name)
      if (!session.isCurrent()) return
      setAllTags(prev => (prev.some(t => t.id === tag.id) ? prev : [...prev, tag]))
      if (!docTags.some(t => t.id === tag.id)) {
        await addTagToDocument(doc.id, tag.id)
        changed([...docTags, tag])
      }
    } catch {
      // What was typed stays, so it can be sent again.
      toast(ADD_FAILED, 'error', { about: 'tags-' + doc.id })
      return
    }
    setInput('')
    setAdding(false)
  }

  const available = allTags.filter(t => !docTags.some(dt => dt.id === t.id))

  return (
    <div className="mt-6 pt-5 border-t">
      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2.5">
        <TagIcon size={13} /> Tags
      </div>
      <div className="flex flex-wrap gap-1.5 items-center">
        {docTags.map(tag => (
          <span key={tag.id} className="inline-flex max-w-full items-center gap-1 rounded-2xl bg-primary/[0.08] px-2.5 py-1 text-xs font-medium text-primary">
            <span className="min-w-0 [overflow-wrap:anywhere]">{tag.name}</span>
            <button onClick={() => detach(tag)} className="shrink-0 hover:text-destructive" aria-label={`Remove ${tag.name}`}><X size={12} /></button>
          </span>
        ))}
        {adding ? (
          <Input
            autoFocus
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') createAndAttach(); if (e.key === 'Escape') { setAdding(false); setInput('') } }}
            onBlur={() => { if (!input.trim()) setAdding(false) }}
            placeholder="Tag name…"
            maxLength={TAG_NAME_MAX}
            className="h-7 w-32 max-w-full text-xs"
          />
        ) : (
          <button onClick={() => setAdding(true)} className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground hover:border-foreground/40 transition-colors">
            <Plus size={12} /> Add tag
          </button>
        )}
      </div>
      {adding && available.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-2">
          {available.map(tag => (
            <button key={tag.id} onClick={() => attach(tag)} className="max-w-full rounded-2xl bg-muted px-2.5 py-1 text-left text-xs [overflow-wrap:anywhere] text-muted-foreground hover:bg-primary/[0.08] hover:text-primary transition-colors">
              {tag.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function ShareButton({ documentId }: { documentId: string }) {
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(false)
  const { toast } = useToast()
  const session = usePageSession()

  async function handleShare() {
    setLoading(true)
    setFailed(false)
    try {
      const { share_url } = await shareDocument(documentId, 24)
      if (!session.isCurrent()) return
      await navigator.clipboard.writeText(share_url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2500)
    } catch {
      if (!session.isCurrent()) return
      setFailed(true)
      // Announced by the page's own status line.
      toast('Could not copy the link.', 'error', { announce: false })
    } finally {
      setLoading(false)
    }
  }

  return (<>
    <Button variant="outline" size="sm" onClick={handleShare} disabled={loading} className="h-9 rounded-full bg-background/50 hover:bg-background shadow-sm hover:shadow transition-all sm:w-24 max-sm:size-11 max-sm:p-0 narrow:size-11 narrow:p-0 max-sm:bg-background">
      {copied ? <><Check size={14} className="sm:mr-1.5 text-green-600" /> <span className="max-sm:sr-only">Copied</span></> : <><Share2 size={14} className="sm:mr-1.5" /> <span className="max-sm:sr-only">Share</span></>}
    </Button>
    {/* Said aloud too, since on a phone the button only swaps its icon. */}
    <span role="status" aria-label="Share link" className="sr-only">{copied ? 'Link copied' : failed ? 'Could not copy the link.' : ''}</span>
  </>)
}

function RelatedDocuments({ documentId }: { documentId: string }) {
  const [similar, setSimilar] = useState<SimilarDocument[]>([])
  const [loading, setLoading] = useState(true)
  const navigate = useNavigate()

  useEffect(() => {
    findSimilarDocuments(documentId).then(data => {
      setSimilar(data.similar || [])
      setLoading(false)
    }).catch(() => setLoading(false))
  }, [documentId])

  if (loading) return (
    <Card className="mt-4">
      <CardContent className="p-5">
        <div role="status" className="space-y-2">
          <span className="sr-only">Finding related documents...</span>
          <Skeleton className="h-4 w-1/2" /><Skeleton className="h-4 w-2/5" />
        </div>
      </CardContent>
    </Card>
  )

  if (similar.length === 0) return null

  return (
    <Card className="mt-4">
      <CardContent className="p-5">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-3">Related Documents</p>
        <div className="space-y-2">
          {similar.map(doc => (
            <button
              key={doc.id}
              onClick={() => navigate(`/app/documents/${doc.id}`)}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-accent/50 transition-colors text-left"
            >
              <FileText size={15} className="text-primary/60 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">{doc.title}</p>
                <p className="text-[0.6875rem] text-muted-foreground">
                  {doc.brand && `${doc.brand} · `}{doc.document_type || 'Document'} · {Math.round(doc.similarity * 100)}% similar
                </p>
              </div>
            </button>
          ))}
        </div>
      </CardContent>
    </Card>
  )
}


function PdfViewer({ url, title }: { url: string; title: string }) {
  const [page, setPage] = useState(1)
  const iframeRef = useRef<HTMLIFrameElement>(null)

  function goToPage(p: number) {
    if (p < 1) return
    setPage(p)
  }

  const pdfUrl = `${url}#page=${page}&toolbar=1&navpanes=0`

  return (
    <div className="flex flex-col">
      {/* Navigation bar */}
      <div className="flex items-center justify-center gap-3 py-3 px-4 bg-muted/30 border-b border-border/30">
        <button
          onClick={() => goToPage(page - 1)}
          disabled={page <= 1}
          className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent/50 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
        >
          <ChevronLeft size={16} />
        </button>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Page</span>
          <input
            type="number"
            min={1}
            value={page}
            onChange={(e) => { const v = parseInt(e.target.value); if (v > 0) setPage(v) }}
            className="w-12 h-7 text-center text-xs rounded-md border border-border/50 bg-background focus:outline-none focus:ring-1 focus:ring-primary/50"
          />
        </div>
        <button
          onClick={() => goToPage(page + 1)}
          className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent/50 transition-colors"
        >
          <ChevronRight size={16} />
        </button>
      </div>
      {/* PDF iframe */}
      <iframe
        ref={iframeRef}
        src={pdfUrl}
        className="w-full h-[70vh] border-0"
        title={title}
      />
    </div>
  )
}

function RichSummary({ summary, onTopicClick }: { summary: string; onTopicClick?: (topic: string) => void }) {
  // Try to parse as structured JSON; fall back to plain text display
  let parsed: {
    overview?: string
    key_topics?: string[]
    specifications?: { label: string; value: string }[]
    safety_warnings?: string[]
    quick_facts?: { label: string; value: string }[]
  } | null = null

  try {
    parsed = JSON.parse(summary)
  } catch {
    // Not JSON — show as plain text (backward compat with old summaries)
  }

  if (!parsed) {
    return (
      <Card className="border-border">
        <CardContent className="p-6">
          <h3 className="text-sm font-semibold mb-3 text-foreground/80 flex items-center gap-2">
            <Sparkles size={15} className="text-primary" /> AI Summary
          </h3>
          <p className="text-sm text-foreground/80 leading-relaxed">{summary}</p>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      {/* Overview */}
      {parsed.overview && (
        <Card className="border-border">
          <CardContent className="p-6">
            <h3 className="text-sm font-semibold mb-3 text-foreground/80 flex items-center gap-2">
              <Sparkles size={15} className="text-primary" /> AI Summary
            </h3>
            <p className="text-sm text-foreground/80 leading-relaxed">{parsed.overview}</p>
          </CardContent>
        </Card>
      )}

      {/* Key Topics + Quick Facts side by side */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Key Topics */}
        {parsed.key_topics && parsed.key_topics.length > 0 && (
          <Card className="border-border">
            <CardContent className="p-5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-2">
                <BookOpen size={13} className="text-primary/70" /> Key Topics
              </h4>
              <div className="flex flex-wrap gap-2">
                {parsed.key_topics.map((topic, i) => (
                  <button
                    key={i}
                    onClick={() => onTopicClick?.(topic)}
                    className="inline-flex max-w-full items-center gap-1.5 narrow:wrap-anywhere narrow:rounded-2xl rounded-full bg-primary/[0.06] border border-primary/10 px-3 py-1.5 text-xs font-medium text-primary/90 hover:bg-primary/[0.12] hover:border-primary/25 transition-colors cursor-pointer"
                  >
                    <Hash size={10} className="opacity-50" />
                    {topic}
                  </button>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Quick Facts */}
        {parsed.quick_facts && parsed.quick_facts.length > 0 && (
          <Card className="border-border">
            <CardContent className="p-5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-2">
                <Zap size={13} className="text-amber-500" /> Quick Facts
              </h4>
              <div className="space-y-2">
                {parsed.quick_facts.map((fact, i) => (
                  <div key={i} className="flex narrow:flex-wrap items-center justify-between py-1.5 border-b border-border/30 last:border-0">
                    <span className="text-xs text-muted-foreground">{fact.label}</span>
                    <span className="text-xs font-semibold text-foreground/90">{fact.value}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Specifications */}
      {parsed.specifications && parsed.specifications.length > 0 && (
        <Card className="border-border">
          <CardContent className="p-5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-2">
              <Info size={13} className="text-blue-500" /> Specifications
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {parsed.specifications.map((spec, i) => (
                <div key={i} className="rounded-lg bg-blue-500/[0.04] border border-blue-500/10 px-3 py-2.5">
                  <p className="text-[0.625rem] uppercase tracking-wider text-blue-600/60 dark:text-blue-400/60 mb-0.5">{spec.label}</p>
                  <p className="text-sm font-semibold text-foreground/90">{spec.value}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Safety Warnings */}
      {parsed.safety_warnings && parsed.safety_warnings.length > 0 && (
        <Card className="border-amber-500/20 bg-amber-500/[0.02] shadow-sm">
          <CardContent className="p-5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400 mb-3 flex items-center gap-2">
              <AlertTriangle size={13} className="text-amber-500" /> Safety Warnings
            </h4>
            <div className="space-y-2">
              {parsed.safety_warnings.map((warning, i) => (
                <div key={i} className="flex items-start gap-2.5 rounded-lg bg-amber-500/[0.06] border border-amber-500/10 px-3 py-2.5">
                  <AlertTriangle size={12} className="text-amber-500 shrink-0 mt-0.5" />
                  <p className="text-xs text-amber-900/80 dark:text-amber-200/80 leading-relaxed">{warning}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}


function WritingDots() {
  return (
    <div data-writing aria-hidden="true" className="flex gap-3">
      <div className="narrow:hidden w-8 h-8 rounded-full bg-primary flex items-center justify-center">
        <Bot size={14} className="text-primary-foreground" />
      </div>
      <div className="flex items-center gap-1.5 bg-card border border-border rounded-2xl rounded-bl-md px-5 py-4 shadow-sm">
        <span className="docbot-dot" /><span className="docbot-dot" /><span className="docbot-dot" />
      </div>
    </div>
  )
}

/** The document's own chat, found by the document's id. Render it with `key={documentId}`. */
function DocumentChat({ documentId, documentTitle, onOpenDocument }: {
  documentId: string
  documentTitle: string
  onOpenDocument: (documentId: string, section?: 'reminder') => void
}) {
  const queryClient = useQueryClient()
  const session = usePageSession()
  const [input, setInput] = useState('')
  const [saved, setSaved] = useState<ChatMessage[]>([])
  // Questions asked in this session, here or from the summary, and whether or not this tab was open.
  const questions = useDocumentQuestions(documentId)
  const messages = useMemo(() => {
    const read = new Set(saved.map(m => m.id))
    // One that was saved before the chat was read is already in it.
    const live = questions.filter(({ reply }) => !reply?.id || !read.has(reply.id))
    return [...saved, ...live.flatMap(({ question, reply }): ChatMessage[] => [{ role: 'user', content: question }, ...(reply ? [reply] : [])])]
  }, [saved, questions])
  const loading = questions.some(({ reply }) => !reply)
  // Questions are answered in turn, so the dots go under the first one that has no reply yet.
  const answering = messages.findIndex((m, i) => i >= saved.length && m.role === 'user' && messages[i + 1]?.role !== 'assistant')
  const chat = useChatScroll(messages, loading, saved.length)
  const latestReply = messages.map(m => m.role).lastIndexOf('assistant')
  const box = useRef<HTMLInputElement>(null)
  const noteFocus = useReturnFocus(box, loading, documentId)

  const failed = useRef(false)
  const readChat = useCallback(async () => {
    failed.current = false
    try {
      const own = (await session.keep(listConversations())).find(c => c.document_id === documentId)
      if (!own) return
      const data = await session.keep(getConversation(own.id))
      rememberDocumentChat(documentId, own.id)
      setSaved(data.messages.map(m => ({ id: m.id, role: m.role, content: m.content, action: m.action ?? null })))
    } catch {
      failed.current = true
    }
  }, [session, documentId])
  useEffect(() => { void readChat() }, [readChat])

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    // Read from the queue itself, which knows of a question before the box is drawn disabled.
    if (!input.trim() || documentQuestions(documentId).some(({ reply }) => !reply)) return
    if (failed.current) void readChat()
    noteFocus()
    askDocument(queryClient, session, documentId, input)
    setInput('')
  }

  return (
    <div className="short-flow h-full flex flex-col overflow-hidden">
      {/* Messages — scrollable area */}
      <div ref={chat.scroller} className="short-flow relative flex-1 min-h-0 overflow-y-auto">
        <div className="max-w-3xl mx-auto px-4 narrow:px-[16px] sm:px-6 py-6 space-y-6 min-h-full flex flex-col">
          {messages.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center">
              <div className="relative w-20 h-20 mb-4">
                <div className="absolute inset-0 m-auto w-12 h-12 rounded-xl bg-background border border-border/50 shadow-lg flex items-center justify-center z-10">
                  <Bot className="h-5 w-5 text-primary/70" />
                </div>
              </div>
              <h3 className="font-semibold text-foreground">Ask about {documentTitle}</h3>
              <p className="text-xs text-muted-foreground mt-1 max-w-[250px]">Get answers specifically from this document's contents.</p>
            </div>
          ) : (
            messages.map((msg, i) => (
              // Keyed by its saved id, so opened steps and edits stay with their reply when the saved chat arrives above it.
              <Fragment key={msg.id ?? i}>
              <div ref={i === messages.length - 1 ? chat.newest : undefined} data-message className={`flex scroll-mt-4 gap-3 ${msg.role === 'user' ? 'justify-end' : ''}`}>
                {msg.role === 'assistant' && (
                  <div className="narrow:hidden flex-shrink-0 w-8 h-8 rounded-full bg-primary flex items-center justify-center">
                    <Bot size={14} className="text-primary-foreground" />
                  </div>
                )}
                {/* The width rules are DocBot's own (AskAI.tsx). */}
                <div className={`min-w-0 break-words ${msg.role === 'assistant' ? 'max-w-[85%] max-lg:max-w-full max-lg:flex-1' : 'max-w-[85%]'}`}>
                <div className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-primary text-primary-foreground rounded-br-md'
                    : 'bg-card border border-border text-foreground rounded-bl-md shadow-sm'
                }`}>
                  {msg.role === 'assistant' ? (
                    <ReplyMarkdown>{msg.content}</ReplyMarkdown>
                  ) : (
                    msg.content
                  )}
                </div>
                {msg.role === 'assistant' && msg.action && <AssistantActionCard action={msg.action} onOpenDocument={onOpenDocument} />}
                <AssistantTrace trace={msg.action?.trace} latest={i === latestReply} onOpenDocument={onOpenDocument} />
                </div>
                {msg.role === 'user' && (
                  <div className="narrow:hidden flex-shrink-0 w-8 h-8 rounded-full bg-secondary flex items-center justify-center shadow-sm">
                    <User size={14} className="text-secondary-foreground" />
                  </div>
                )}
              </div>
              {i === answering && <WritingDots />}
              </Fragment>
            ))
          )}
          {/* One element for as long as DocBot is writing, so the dots moving on to the next question are not announced again. */}
          {loading && <span role="status" aria-label={`${ASSISTANT_NAME} is writing`} className="sr-only">{ASSISTANT_NAME} is writing</span>}
          <div ref={chat.end} />
        </div>
        </div>
        
        {/* Input bar — always visible at bottom */}
        <div className="short-bottom shrink-0 border-t border-border/40 bg-background px-4 narrow:px-[16px] pt-4">
          <form onSubmit={handleSubmit} className="max-w-3xl mx-auto relative group flex items-end gap-2 bg-card border border-border/60 rounded-xl p-1.5 shadow-sm focus-within:border-foreground transition-all duration-300">
            <Input 
              ref={box}
              data-focus-ring="container"
              value={input} 
              onChange={(e) => setInput(e.target.value)} 
              placeholder="Ask a question about this document..." 
              disabled={loading} 
              className="border-0 shadow-none focus-visible:outline-none focus-visible:ring-0 h-10 px-3 narrow:px-1.5" 
            />
            <Button 
              type="submit" 
              size="icon" 
              className="h-10 w-10 narrow:size-[44px] narrow:self-center rounded-lg bg-primary  shrink-0 transition-all  disabled:opacity-40 disabled:shadow-none" 
              disabled={loading || !input.trim()}
            >
              <Send size={15} />
            </Button>
          </form>
        </div>
        <div className="shrink-0 bg-background px-4 pb-4">
          <p className="text-center text-xs text-muted-foreground pt-2">Answers are grounded in this document only</p>
        </div>
    </div>
  )
}
