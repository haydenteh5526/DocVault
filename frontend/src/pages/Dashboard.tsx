import { parseTimestamp } from '@/lib/dates'
import { useOverview } from '@/lib/useOverview'
import { needYourYes } from '@/lib/attention'
import { useTransitionNavigate } from '@/lib/useTransitionNavigate'
import { lazy, Suspense, useEffect, useState, useMemo, useRef } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { replaceEqualDeep, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/lib/auth'
import { usePageSession } from '@/lib/session'
import { changeFavourite, FAVOURITE_FAILED, patchDocument, refreshDocument } from '@/lib/documentCache'
import { refreshDocuments } from '@/lib/refreshDocuments'
import { holdDelete } from '@/lib/waitingDeletes'
import { Trash2, FolderOpen, FolderPlus, Upload, Pencil, Star, Search } from 'lucide-react'
import { DocumentStatus, hasNoText, NO_TEXT, statusLabel } from '@/components/DocumentStatus'
import { DocumentRowMenu } from '@/components/DocumentRowMenu'
import { FacetFilter } from '@/components/FacetFilter'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { DOCUMENT_TABLE, WIDE, useMediaQuery } from '@/lib/useMediaQuery'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ApiError, RETRY_FAILED_MESSAGE, retryDocumentProcessing, getDocuments, searchDocuments, deleteDocument, keepSignInFresh, bulkDeleteDocuments, getCategories, createCategory, renameCategory, deleteCategory, moveToCategory, renameDocument, KINDS, type Document } from '@/lib/api'
import { kindOf } from '@/lib/kinds'
import { useConfirm } from '@/components/ConfirmDialog'
import { useToast } from '@/components/Toast'
import { FOLDER_NAME_MAX, TITLE_MAX } from '@/lib/nameLimits'
const AnalyticsWidgets = lazy(() => import('@/components/AnalyticsWidgets').then(({ AnalyticsWidgets }) => ({ default: AnalyticsWidgets })))
import { DocumentPreviewModal } from '@/components/DocumentPreviewModal'
import { Skeleton } from '@/components/ui/skeleton'
import { useEntrance } from '@/lib/useEntrance'

type SortKey = 'name' | 'date' | 'size' | 'type'
type SortDir = 'asc' | 'desc'
type ViewMode = 'grid' | 'list'
type FileFilter = 'all' | 'pdf' | 'image'

/** Older labels filter under their kind, so the list matches the Vault index's counts; unclassified labels stay as written. */
const typeFacetOf = (doc: Document) => kindOf(doc.document_type) ?? doc.document_type

// Keep the same Undo map across navigation, only for the lifetime of this account's list.
const deletesByList = new WeakMap<object, Map<string, Document | null>>()

export default function Dashboard() {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const shortHint = !useMediaQuery(WIDE)
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [editingFolder, setEditingFolder] = useState<string | null>(null)
  const [editFolderName, setEditFolderName] = useState('')
  const [dragDocId, setDragDocId] = useState<string | null>(null)
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null)
  const [renamingDoc, setRenamingDoc] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('date')
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [viewMode, setViewMode] = useState<ViewMode>(() => (localStorage.getItem('docvault-view') as ViewMode) || 'list')
  const [fileFilter, setFileFilter] = useState<FileFilter>('all')
  const [statusFacet, setStatusFacet] = useState<Set<string>>(new Set())
  const [searchParams, setSearchParams] = useSearchParams()
  // The Vault index links to ?type={Kind}; only the seven kinds are honoured.
  const [typeFacet, setTypeFacet] = useState<Set<string>>(() => {
    const kind = searchParams.get('type')
    return new Set(kind && KINDS.includes(kind) ? [kind] : [])
  })
  const wide = useMediaQuery(DOCUMENT_TABLE)
  const [previewDoc, setPreviewDoc] = useState<Document | null>(null)
  const [showAnalytics, setShowAnalytics] = useState(() => localStorage.getItem('docvault-analytics') === 'shown')
  const currentFolder = searchParams.get('folder')
  const navigate = useNavigate()
  const goTo = useTransitionNavigate()
  const { toast, clear } = useToast()
  const [confirm, confirmDialog] = useConfirm()
  const [deleting, setDeleting] = useState(false)
  const queryClient = useQueryClient()
  const { accountId } = useAuth()
  const session = usePageSession()
  const listQuery = () => queryClient.getQueryCache().find({ queryKey: ['documents'] })
  // Keep the latest copy for Undo. Null blocks late responses after success or a 404.
  const pendingDeletes = useRef(new Map<string, Document | null>())

  const docsQuery = useQuery({
    queryKey: ['documents'],
    queryFn: async () => (await getDocuments()).documents,
    // Only accepted writes reach this point. A cancelled poll cannot overwrite the copy for Undo.
    structuralSharing: (previous, next) => {
      const list = listQuery()
      const pending = list && deletesByList.get(list)
      if (!pending?.size) return replaceEqualDeep(previous, next)
      return replaceEqualDeep(previous, (next as Document[]).filter(doc => {
        if (!pending.has(doc.id)) return true
        if (pending.get(doc.id)) pending.set(doc.id, doc)
        return false
      }))
    },
    // Poll every 3s while any document is still processing, otherwise stop.
    refetchInterval: (query) =>
      query.state.data?.some(
        d => d.processing_status && d.processing_status !== 'complete' && d.processing_status !== 'failed',
      )
        ? 3000
        : false,
  })
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: getCategories,
  })

  const allDocs = useMemo(() => docsQuery.data ?? [], [docsQuery.data])
  const query = (searchParams.get('q') ?? '').trim()
  const [typedQuery, setTypedQuery] = useState(query)
  const searchRef = useRef<HTMLInputElement>(null)
  const titleClick = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(titleClick.current), [])
  const [announcement, setAnnouncement] = useState('')
  // Follow the address, but never replace what is being typed with its trimmed copy (that would drop a typed space).
  useEffect(() => { setTypedQuery(typed => typed.trim() === query ? typed : query) }, [query])
  useEffect(() => {
    const focus = (event: KeyboardEvent) => {
      if (event.key === '/' && !(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || (event.target as HTMLElement)?.isContentEditable)) {
        event.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', focus)
    return () => window.removeEventListener('keydown', focus)
  }, [])
  useEffect(() => {
    if (typedQuery.trim() === query) return
    const timer = setTimeout(() => setSearchParams(params => {
      if (typedQuery.trim()) params.set('q',typedQuery.trim())
      else params.delete('q')
      return params
    }, { replace: true }), 200)
    return () => clearTimeout(timer)
  }, [typedQuery, query, setSearchParams])

  const search = useQuery({queryKey:['document-search', query], queryFn:() => searchDocuments(query), enabled:!!query})
  const excerpts = useMemo(() => new Map((search.data?.results ?? []).filter(r => r.similarity === 1 || r.chunk_text.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map(r => [r.document_id, r.chunk_text.replace(/<\/?b>/gi,'')])), [search.data,query])
  // Statuses and the attention count come from the owner's overview, the same answer DocBot and the bell read.
  const overview = useOverview()
  const statusOf = (doc: Document) => overview.data?.statuses[doc.id] ??
    (overview.isError ? { label: 'Status unavailable', tone: 'neutral' as const, bill: null } : undefined)
  const attentionCount = overview.isError ? 0 : overview.data?.attention_count ?? 0
  // The Warranties page shows each document's title, so a delete or rename must refresh it.
  const refreshWarranties = () => queryClient.invalidateQueries({ queryKey: ['warranties'] })
  // DocBot, Documents and the bell read the overview, so every write that changes it refreshes it.
  const refreshOverview = () => queryClient.invalidateQueries({ queryKey: ['overview'] })
  const loading = docsQuery.isLoading
  const error = docsQuery.isError

  // Optimistic cache updaters (replace the old setAllDocs/setCategories).
  // A result that arrives after the session has ended is not put in the next one's cache.
  const setDocs = (updater: (docs: Document[]) => Document[]) => session.isCurrent() &&
    queryClient.setQueryData<Document[]>(['documents'], (old = []) => updater(old))
  const setCats = (updater: (cats: { id: string; name: string }[]) => { id: string; name: string }[]) => session.isCurrent() &&
    queryClient.setQueryData<{ id: string; name: string }[]>(['categories'], (old = []) => updater(old))

  // Toast when a document transitions to complete/failed (replaces the old
  // manual polling loop; refetchInterval above drives the refresh).
  const prevStatusRef = useRef<Record<string, string>>({})
  useEffect(() => {
    const docs = docsQuery.data
    if (!docs) return
    // A document finished reading: its status and any attention it raises are in the overview now.
    if (docs.some(d => { const prev = prevStatusRef.current[d.id]; return prev && prev !== d.processing_status && (d.processing_status === 'complete' || d.processing_status === 'failed') })) {
      void queryClient.invalidateQueries({ queryKey: ['overview'] })
    }
    docs.forEach(d => {
      const prev = prevStatusRef.current[d.id]
      if (prev && prev !== 'complete' && d.processing_status === 'complete') {
        setAnnouncement(d.title + (hasNoText(d) ? ': ' + NO_TEXT : " is ready to review."))
      }
      if (prev && prev !== 'failed' && d.processing_status === 'failed') {
        setAnnouncement(d.title + ": Could not read this file")
      }
    })
    prevStatusRef.current = Object.fromEntries(docs.map(d => [d.id, d.processing_status || '']))
  }, [docsQuery.data, toast, queryClient])

  async function handleDelete(id: string) {
    const doc = allDocs.find(d => d.id === id)
    const list = listQuery()
    if (!doc || !list || !accountId) return
    const current = () => listQuery() === list && session.isCurrent()
    const pending = deletesByList.get(list) ?? pendingDeletes.current
    if (pending.has(id) || !current()) return
    deletesByList.set(list, pending)
    pending.set(id, doc)
    setDocs(docs => docs.filter(d => d.id !== id))
    setSelected(prev => { const n = new Set(prev); n.delete(id); return n })
    const restore = () => {
      const latest = pending.get(id)
      if (!latest) return
      pending.delete(id)
      setDocs(docs => docs.some(d => d.id === id) ? docs : [...docs, latest])
    }
    const deleted = () => {
      pending.set(id, null)
      void refreshDocuments(queryClient)
      void queryClient.invalidateQueries({ queryKey: ['document', id] })
      void queryClient.invalidateQueries({ queryKey: ['document-search'] })
      void refreshWarranties()
      void refreshOverview()
    }
    let started = false
    const start = () => {
      started = true
      clearTimeout(timer)
      release()
      dismiss()
    }
    void keepSignInFresh()
    // Closing or reloading the page ends Undo, so the delete is sent then rather than lost.
    const release = holdDelete(id, {
      current,
      sending: start,
      settled: ok => {
        if (!current()) return
        if (ok) return deleted()
        restore()
        void refreshDocuments(queryClient)
      },
    })
    const timer = setTimeout(async () => {
      start()
      if (!current()) return
      try {
        await deleteDocument(id)
      } catch (error) {
        if (!current()) return
        if (!(error instanceof ApiError && error.status === 404)) {
          restore()
          toast('Failed to delete document', 'error', { about: 'delete-' + id })
          void refreshDocuments(queryClient)
          return
        }
        toast('This document has already been deleted.', 'error', { about: 'delete-' + id })
      }
      if (current()) deleted()
    }, 5000)
    const dismiss = toast(`Deleting "${doc.title || 'Document'}"`, 'info', {
      about: 'delete-' + id,
      action: {
        label: 'Undo',
        onClick: () => {
          if (started || !current()) return
          clearTimeout(timer)
          release()
          restore()
          void refreshOverview()
        },
      },
    })
  }

  function toggleSelect(id: string) {
    setSelected(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const folderProblem = (error: unknown, fallback: string) =>
    toast(error instanceof ApiError && error.code === 'folder_exists' ? error.message : fallback, 'error', { about: 'folder' })

  async function handleCreateFolder() {
    const name = newFolderName.trim()
    if (!name) return
    try {
      const cat = await createCategory(name)
      setCats(cats => [...cats, cat])
      setCreatingFolder(false)
      setNewFolderName('')
      toast(`Folder "${name}" created`, 'success', { about: 'folder' })
    } catch (error) {
      folderProblem(error, 'Could not create folder. Try again.')
    }
  }

  async function handleRenameFolder(id: string) {
    const name = editFolderName.trim()
    if (!name) return
    try {
      const updated = await renameCategory(id, name)
      setCats(cats => cats.map(c => c.id === id ? updated : c))
      setEditingFolder(null)
      setEditFolderName('')
      clear('folder')
    } catch (error) {
      folderProblem(error, 'Could not rename folder. Try again.')
    }
  }

  async function handleDeleteFolder(e: React.MouseEvent, { id, name }: { id: string; name: string }) {
    e.stopPropagation()
    const count = allDocs.filter(d => d.category_id === id).length
    const stays = count === 0 ? '' : ` Its ${count} ${count === 1 ? 'document stays' : 'documents stay'} in your library.`
    if (!(await confirm(`Delete the folder ${name}?${stays}`, 'Delete'))) return
    try {
      await deleteCategory(id)
    } catch {
      toast('Could not delete the folder. Try again.', 'error', { about: 'folder' })
      return
    }
    clear('folder')
    setCats(cats => cats.filter(c => c.id !== id))
    void queryClient.invalidateQueries({ queryKey: ['document'] })
    // Docs in this folder become uncategorised
    setDocs(docs => docs.map(d => d.category_id === id ? { ...d, category_id: null } : d))
    if (currentFolder === id) setSearchParams({})
  }

  function handleDragStart(docId: string) {
    setDragDocId(docId)
  }

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortKey(key); setSortDir('asc') }
  }

  function switchView(mode: ViewMode) {
    setViewMode(mode)
    localStorage.setItem('docvault-view', mode)
  }

  async function handleRenameDoc(docId: string) {
    const name = renameValue.trim()
    if (!name) {
      setRenamingDoc(null)
      toast('Title cannot be blank.', 'error', { about: 'rename-' + docId })
      return
    }
    try {
      await renameDocument(docId, name)
      void refreshWarranties()
      patchDocument(queryClient, docId, { title: name })
      refreshDocument(queryClient, docId)
      setRenamingDoc(null)
      toast('Document renamed', 'success', { about: 'rename-' + docId })
    } catch (err) {
      setRenamingDoc(null)
      toast(err instanceof Error ? err.message : 'Could not rename the document. Try again.', 'error', { about: 'rename-' + docId })
    }
  }

  async function handleToggleFavourite(doc: Document) {
    try {
      await changeFavourite(queryClient, doc.id, !doc.is_favourite)
    } catch {
      toast(FAVOURITE_FAILED, 'error', { about: 'favourite-' + doc.id })
    }
  }

  function handleDragOverFolder(e: React.DragEvent, folderId: string) {
    e.preventDefault()
    setDragOverFolder(folderId)
  }

  async function handleDropOnFolder(folderId: string) {
    if (!dragDocId) return
    try {
      const categoryId = folderId === '__root__' ? null : folderId
      await moveToCategory(dragDocId, categoryId)
      setDocs(docs => docs.map(d => d.id === dragDocId ? { ...d, category_id: categoryId } : d))
      void refreshOverview()
      const folderName = folderId === '__root__' ? 'All Documents' : categories.find(c => c.id === folderId)?.name || 'folder'
      toast(`Moved to ${folderName}`, 'success', { about: 'move-' + dragDocId })
    } catch {
      toast('Could not move document. Try again.', 'error', { about: 'move-' + dragDocId })
    } finally {
      setDragDocId(null)
      setDragOverFolder(null)
    }
  }

  // Current view
  const currentCategoryName = categories.find(c => c.id === currentFolder)?.name
  // What the folder, the search and the file filter leave. The two facets narrow this further, and their counts come from it.
  const baseDocs = useMemo(() => {
    let docs = currentFolder
      ? allDocs.filter(d => d.category_id === currentFolder)
      : allDocs

    if (query) {
      const needle = query.toLocaleLowerCase()
      docs = docs.filter(d => d.title.toLocaleLowerCase().includes(needle) || (d.raw_text ?? '').toLocaleLowerCase().includes(needle) || excerpts.has(d.id))
    }
    // File type filter
    if (fileFilter === 'pdf') docs = docs.filter(d => d.title.toLowerCase().endsWith('.pdf'))
    else if (fileFilter === 'image') docs = docs.filter(d => !d.title.toLowerCase().endsWith('.pdf'))
    return docs
  }, [allDocs, currentFolder, fileFilter, query, excerpts])

  // The text of a document's status, as a filter value: "Confirmed · revision 2" counts as "Confirmed", and a document still being checked has none.
  const statusFacetOf = (doc: Document): string | null => {
    const label = statusLabel(doc, statusOf(doc))
    if (label === 'Checking status' || label === 'Status unavailable') return null
    return label.startsWith('Confirmed') ? 'Confirmed' : label
  }
  const statusCounts = new Map<string, number>()
  const typeCounts = new Map<string, number>()
  for (const d of baseDocs) {
    const status = statusFacetOf(d)
    if (status) statusCounts.set(status, (statusCounts.get(status) ?? 0) + 1)
    const type = typeFacetOf(d)
    if (type) typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1)
  }
  const statusOptions = ['Needs confirming', 'Reminder awaiting approval', 'Split out of date', 'Confirmed', 'Ready', NO_TEXT, 'Reading the text', 'Could not read this file']
    .map(value => ({ value, label: value, count: statusCounts.get(value) ?? 0 }))

  const docsInFolder = useMemo(() => {
    let docs = baseDocs
    // Within a facet the options combine with OR; the facets combine with AND.
    if (statusFacet.size) docs = docs.filter(d => { const status = statusFacetOf(d); return status !== null && statusFacet.has(status) })
    if (typeFacet.size) docs = docs.filter(d => { const type = typeFacetOf(d); return !!type && typeFacet.has(type) })

    // Sort (favourites always first)
    docs = [...docs].sort((a, b) => {
      if (a.is_favourite && !b.is_favourite) return -1
      if (!a.is_favourite && b.is_favourite) return 1
      let cmp = 0
      switch (sortKey) {
        case 'name': cmp = a.title.localeCompare(b.title); break
        case 'date': cmp = parseTimestamp(a.created_at).getTime() - parseTimestamp(b.created_at).getTime(); break
        case 'size': cmp = (a.file_size || 0) - (b.file_size || 0); break
        case 'type': cmp = (a.document_type || '').localeCompare(b.document_type || ''); break
      }
      return sortDir === 'desc' ? -cmp : cmp
    })

    return docs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseDocs, statusFacet, typeFacet, sortKey, sortDir, overview.data])
  const totalDocs = allDocs.length
  const visibleSelection = useMemo(() => new Set(
    docsInFolder.filter(doc => selected.has(doc.id)).map(doc => doc.id),
  ), [docsInFolder, selected])
  const latestSelection = useRef(visibleSelection)
  useEffect(() => { latestSelection.current = visibleSelection }, [visibleSelection])

  async function handleBulkDelete() {
    const ids = [...visibleSelection]
    const count = `${ids.length} document${ids.length === 1 ? '' : 's'}`
    if (!ids.length || !(await confirm(`Delete ${count}? This cannot be undone.`, 'Delete'))) return
    // A search or status refresh can change the visible rows while the dialog is open.
    if (ids.length !== latestSelection.current.size || ids.some(id => !latestSelection.current.has(id))) {
      toast('The list changed. Check your selection and try again.', 'error')
      return
    }
    setDeleting(true)
    try {
      await bulkDeleteDocuments(ids)
      await queryClient.cancelQueries({ queryKey: ['documents'] })
      setDocs(docs => docs.filter(doc => !visibleSelection.has(doc.id)))
      // Replace any cancelled refresh so concurrent uploads and retries still reach the list.
      void docsQuery.refetch()
      setSelected(previous => new Set([...previous].filter(id => !visibleSelection.has(id))))
      void refreshWarranties()
      void refreshOverview()
      toast(`${count} deleted`)
    } catch (error) {
      toast(error instanceof ApiError && error.code === 'delete_incomplete' ? error.message : 'Could not delete the documents. Try again.', 'error')
      // Some may have gone, even if the answer never came.
      void refreshDocuments(queryClient)
      void refreshWarranties()
      void refreshOverview()
    } finally {
      setDeleting(false)
    }
  }

  // Distinct document types present in the collection, capitalised as the old select did, in alphabetical order.
  const typeOptions = useMemo(() => {
    const set = new Set<string>()
    allDocs.forEach(d => { const type = typeFacetOf(d); if (type) set.add(type) })
    return Array.from(set).sort().map(value => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1), count: typeCounts.get(value) ?? 0 }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allDocs, baseDocs])

  async function retryProcessing(id: string) {
    try {
      await retryDocumentProcessing(id)
    } catch (error) {
      toast(error instanceof ApiError ? error.message : RETRY_FAILED_MESSAGE, 'error')
    } finally {
      void refreshOverview()
      void queryClient.invalidateQueries({ queryKey: ['document', id] })
      await docsQuery.refetch()
    }
  }

  function rowMenu(doc: Document) {
    return <DocumentRowMenu doc={doc}
      onPreview={() => setPreviewDoc(doc)}
      onRename={() => { setRenamingDoc(doc.id); setRenameValue(doc.title) }}
      onToggleFavourite={() => void handleToggleFavourite(doc)}
      onDelete={() => void handleDelete(doc.id)} />
  }

  function titleBlock(doc: Document, stacked: boolean) {
    return <div className="min-w-0 flex-1">
      {renamingDoc === doc.id ? <form onSubmit={e => {e.preventDefault();void handleRenameDoc(doc.id)}}><Input id={'rename-' + doc.id} aria-label="Document title" maxLength={TITLE_MAX} autoFocus value={renameValue} onChange={e => setRenameValue(e.target.value)} onKeyDown={e => {if(e.key === 'Escape')setRenamingDoc(null)}}/></form> :
        <Link to={'/app/documents/' + doc.id} className={'font-medium hover:underline ' + (stacked ? 'flex min-h-11 min-w-0 items-center' : 'block content-center text-[0.9375rem] max-lg:min-h-11 pointer-coarse:min-h-11')} title={doc.title} onClick={e => {if (viewMode === 'grid' && e.detail > 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
          e.preventDefault()
          clearTimeout(titleClick.current)
          if (e.detail === 1) titleClick.current = setTimeout(() => goTo('/app/documents/' + doc.id), 300)
        }}} onDoubleClick={e => {if(viewMode === 'grid'){e.preventDefault();clearTimeout(titleClick.current);setRenamingDoc(doc.id);setRenameValue(doc.title)}}}><span className={stacked ? 'truncate max-lg:whitespace-normal max-lg:line-clamp-2 narrow:line-clamp-none max-lg:[overflow-wrap:anywhere]' : 'line-clamp-2 leading-5 [overflow-wrap:anywhere] xl:block xl:truncate'}><Highlight text={doc.title} query={query}/></span></Link>}
      {query && excerpts.get(doc.id) && <p className="truncate text-sm text-muted-foreground"><Highlight text={excerpts.get(doc.id)!} query={query}/></p>}
    </div>
  }

  const retryButton = (doc: Document) => doc.processing_status === 'failed' && <button className="text-sm underline pointer-coarse:min-h-11" onClick={() => void retryProcessing(doc.id)}>Try again</button>
  const dateOf = (doc: Document) => parseTimestamp(doc.created_at).toLocaleDateString('en-IE',{day:'numeric',month:'short',year:'numeric'})
  const rowDrag = (doc: Document) => ({ draggable: true, onDragStart: () => handleDragStart(doc.id), onDragEnd: () => {setDragDocId(null);setDragOverFolder(null)} })

  // The rows fade up once, on this visit's first load (plan PR 7, Revision 2).
  const enter = useEntrance(loading || error ? undefined : docsInFolder.map(doc => doc.id))

  function showPanel({ currentTarget }: React.ToggleEvent<HTMLDetailsElement>) {
    if (currentTarget.open) currentTarget.querySelector('div')?.scrollIntoView?.({ block: 'nearest' })
  }

  const panel = 'absolute inset-x-0 top-full z-20 mt-1 max-h-[min(20rem,60dvh)] overflow-y-auto rounded-lg border bg-popover shadow-md md:left-auto md:w-56'
  const filtered = query !== '' || statusFacet.size > 0 || typeFacet.size > 0 || fileFilter !== 'all'

  return <div className="mx-auto h-full max-w-6xl overflow-y-auto px-4 narrow:px-[16px] py-6 sm:px-8 sm:py-9 lg:max-xl:px-4">
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0 flex-1 narrow:basis-full">
        <h1 className="break-words text-2xl font-semibold tracking-tight max-lg:sr-only lg:text-3xl">{currentCategoryName || 'Documents'}</h1>
        <div className="mt-1 flex min-h-5 flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground max-lg:min-h-11 max-sm:min-h-16">
          {loading ? <Skeleton className="h-5 w-40"/> : (!error || docsQuery.data) && <>
            <span>{filtered || currentFolder
              ? `${docsInFolder.length} of ${totalDocs} documents`
              : `${totalDocs} ${totalDocs === 1 ? 'document' : 'documents'} · ${categories.length} ${categories.length === 1 ? 'folder' : 'folders'}`}</span>
            {!error && attentionCount > 0 && <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="max-sm:hidden">·</span>
              <Link to="/app" className="inline-flex items-center gap-1.5 font-medium text-attention hover:underline max-lg:min-h-11">
                <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--vault-led-amber)]"/>
                {needYourYes(attentionCount)}
              </Link>
            </span>}
          </>}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Button onClick={() => navigate('/app/upload')}><Upload size={16}/> Upload</Button>
      </div>
    </header>
    <p className="sr-only" aria-live="polite">{announcement}</p>
    <div className="relative mb-4 flex flex-wrap items-center gap-2">
      <div className="relative min-w-[min(100%,16rem)] flex-1 max-lg:basis-full"><Search className="absolute top-3 left-3 text-muted-foreground" size={18}/>
        <Input ref={searchRef} aria-label="Search documents" placeholder={shortHint ? 'Search documents' : "Search by name or by what's on the page"} className="pl-10" value={typedQuery} onChange={e => setTypedQuery(e.target.value)}/>
      </div>
      <FacetFilter label="Status" options={statusOptions} selected={statusFacet} onChange={setStatusFacet}/>
      <FacetFilter label="Type" options={typeOptions} selected={typeFacet} onChange={setTypeFacet}/>
      <div className="contents md:relative md:flex md:gap-2 [&_details:not([open])>div]:hidden">
        <details name="documents-toolbar" onToggle={showPanel}>
          <summary className="content-center rounded-md border border-input px-3 py-2 text-sm max-lg:min-h-11 pointer-coarse:min-h-11">Folders</summary>
          <div className={panel + ' p-2'}>
            <button className="block w-full rounded-md px-2 py-2 text-left text-sm hover:bg-accent" onClick={() => setSearchParams({})} onDragOver={e => e.preventDefault()} onDrop={() => void handleDropOnFolder('__root__')}>All Documents</button>
            {categories.map(cat => <div key={cat.id} className={'flex items-center gap-1 rounded-md px-2 py-1 ' + (cat.id === dragOverFolder ? 'bg-accent' : '')} onDragOver={e => handleDragOverFolder(e,cat.id)} onDragLeave={() => setDragOverFolder(null)} onDrop={() => void handleDropOnFolder(cat.id)}>
              {editingFolder === cat.id ? <form onSubmit={e => { e.preventDefault(); void handleRenameFolder(cat.id) }}><Input aria-label="Folder name" maxLength={FOLDER_NAME_MAX} autoFocus value={editFolderName} onChange={e => setEditFolderName(e.target.value)}/></form> : <>
                <button className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm" title={cat.name} aria-label={cat.name} onClick={() => setSearchParams({folder:cat.id})}><FolderOpen size={15} className="shrink-0"/><span className="line-clamp-2 narrow:line-clamp-none min-w-0 [overflow-wrap:anywhere]">{cat.name}</span></button>
                <button aria-label={'Rename folder ' + cat.name} onClick={() => { setEditingFolder(cat.id); setEditFolderName(cat.name) }}><Pencil size={14}/></button>
                <button aria-label={'Delete folder ' + cat.name} onClick={e => void handleDeleteFolder(e,cat)}><Trash2 size={14}/></button>
              </>}
            </div>)}
            <button className="mt-1 flex items-center gap-2 px-2 py-2 text-sm" onClick={e => { e.currentTarget.closest('details')!.open = false; setCreatingFolder(true) }}><FolderPlus size={15}/>New Folder</button>
          </div>
        </details>
        <details name="documents-toolbar" onToggle={showPanel}>
          <summary className="content-center rounded-md border border-input px-3 py-2 text-sm max-lg:min-h-11 pointer-coarse:min-h-11">List options</summary>
          <div className={panel + ' flex flex-col gap-2 p-3 text-sm [&_label]:flex [&_label]:items-center [&_label]:justify-between'}>
            <label>Sort by <select value={sortKey} onChange={e => toggleSort(e.target.value as SortKey)}><option value="date">Date added</option><option value="name">Name</option><option value="size">Size</option><option value="type">Type</option></select></label>
            <button onClick={() => setSortDir(sortDir === 'asc' ? 'desc' : 'asc')}>{sortDir === 'asc' ? 'Ascending' : 'Descending'}</button>
            <label>File type <select value={fileFilter} onChange={e => setFileFilter(e.target.value as FileFilter)}><option value="all">All files</option><option value="pdf">PDF</option><option value="image">Image</option></select></label>
            <label>View <select value={viewMode} onChange={e => switchView(e.target.value as ViewMode)}><option value="list">List</option><option value="grid">Grid</option></select></label>
          </div>
        </details>
      </div>
      {currentFolder && <Button size="sm" variant="ghost" onClick={() => setSearchParams({})}>All Documents</Button>}
      {visibleSelection.size > 0 && <div className="flex flex-wrap items-center gap-2 max-lg:basis-full pointer-coarse:[&_button]:min-h-11"><span className="whitespace-nowrap text-sm">{visibleSelection.size} selected</span><Button size="sm" variant="destructive" disabled={deleting} onClick={handleBulkDelete}>Delete selected</Button><Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear selection</Button></div>}
    </div>
    {creatingFolder && <form className="my-3 flex flex-wrap gap-2" onSubmit={e => {e.preventDefault(); void handleCreateFolder()}}>
      <Input aria-label="Folder name" maxLength={FOLDER_NAME_MAX} placeholder="Folder name..." value={newFolderName} onChange={e => setNewFolderName(e.target.value)} autoFocus/>
      <Button disabled={!newFolderName.trim()}>Create</Button><Button type="button" variant="ghost" onClick={() => setCreatingFolder(false)}>Cancel</Button>
    </form>}
    {loading && <div role="status" className="divide-y border-y">
      <span className="sr-only">Loading your files...</span>
      {viewMode === 'list' && wide && <div className="h-9" aria-hidden="true"/>}
      {[0, 1, 2, 3, 4].map(i => <div key={i} className="flex h-12 items-center gap-3 px-2 py-1.5 pointer-coarse:h-[57px]">
        <Skeleton className="size-4 shrink-0 rounded-sm"/>
        <div className="flex-1 space-y-1"><Skeleton className="h-4 w-1/2"/><Skeleton className="h-3 w-1/4"/></div>
      </div>)}
    </div>}
    {error && <div role="alert"><p>Could not load your documents. Check that DocVault is running, then try again.</p><Button className="mt-3" variant="outline" onClick={() => docsQuery.refetch()}>Try again</Button></div>}
    {!loading && !error && !docsInFolder.length && <div className="rounded-lg border border-dashed p-6">
      {filtered ? <><p>No documents match {query ? '"' + query + '"' : 'your filters'}. Check the spelling, or search the words printed on the page.</p><Button variant="outline" className="mt-3" onClick={() => {setTypedQuery('');setStatusFacet(new Set());setTypeFacet(new Set());setFileFilter('all')}}>Clear search</Button></>
      : <><p>{currentFolder ? 'This folder is empty' : 'Your bills, receipts and manuals will appear here.'}</p><Button className="mt-3" onClick={() => navigate('/app/upload')}>Upload a bill</Button></>}
    </div>}
    {viewMode === 'list' && wide ? (docsInFolder.length > 0 && <Table>
      <TableHeader className="[&_th]:max-xl:px-2"><TableRow>
        <TableHead className="w-10"><span className="sr-only">Select</span></TableHead>
        <TableHead>Document</TableHead><TableHead>Type</TableHead><TableHead>Added</TableHead><TableHead>Status</TableHead>
        <TableHead className="w-12"><span className="sr-only">Actions</span></TableHead>
      </TableRow></TableHeader>
      <TableBody className="[&_td]:py-1.5 [&_td]:max-xl:px-2">{docsInFolder.map(doc => <TableRow key={doc.id} {...rowDrag(doc)} style={enter(doc.id).style} className={'h-12 transition-colors duration-150 hover:bg-accent/50 ' + (enter(doc.id).className ?? '')}>
        <TableCell>
          <label className="flex items-center justify-center max-lg:-mx-2 max-lg:size-11 pointer-coarse:-mx-2 pointer-coarse:size-11">
            <input type="checkbox" aria-label={'Select ' + doc.title} checked={selected.has(doc.id)} onChange={() => toggleSelect(doc.id)} />
          </label>
        </TableCell>
        <TableCell className="max-w-0 w-full"><div className="flex min-w-0 items-center gap-2">
          {doc.is_favourite && <><Star size={14} className="shrink-0 fill-current text-muted-foreground" aria-hidden="true"/><span className="sr-only">Starred</span></>}
          {titleBlock(doc, false)}
        </div></TableCell>
        <TableCell className="whitespace-nowrap text-muted-foreground">{doc.document_type}</TableCell>
        <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground"><time dateTime={doc.created_at}>{dateOf(doc)}</time></TableCell>
        <TableCell><div className="flex items-center gap-2 whitespace-nowrap"><DocumentStatus doc={doc} status={statusOf(doc)}/>{retryButton(doc)}</div></TableCell>
        <TableCell className="text-right"><div className="flex justify-end pointer-fine:-my-px">{rowMenu(doc)}</div></TableCell>
      </TableRow>)}</TableBody>
    </Table>) : <ul className={viewMode === 'grid' ? 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3' : 'divide-y border-y'}>
      {docsInFolder.map(doc => <li key={doc.id} {...rowDrag(doc)} style={enter(doc.id).style}
        className={(viewMode === 'grid' ? 'rounded-lg border bg-card p-4' : 'px-2 narrow:px-0 py-1') + ' flex min-h-11 items-start gap-2 transition-colors duration-150 hover:bg-accent/50 ' + (enter(doc.id).className ?? '')}>
        {/* On a phone an invisible area gives the box a 44 px target without moving the row. */}
        <label className="relative mt-3.5 flex shrink-0 max-lg:before:absolute max-lg:before:-inset-y-4 max-lg:before:-left-6 max-lg:before:-right-2 max-lg:before:content-['']"><input type="checkbox" aria-label={'Select ' + doc.title} checked={selected.has(doc.id)} onChange={() => toggleSelect(doc.id)} /></label>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            {doc.is_favourite && <><Star size={14} className="shrink-0 fill-current text-muted-foreground" aria-hidden="true"/><span className="sr-only">Starred</span></>}
            {titleBlock(doc, true)}
          </div>
          <p className="text-[0.8125rem] text-muted-foreground">{doc.document_type && <><span>{doc.document_type}</span> · </>}<time dateTime={doc.created_at}>{dateOf(doc)}</time></p>
          <div className="mb-1 mt-1 flex flex-wrap items-center gap-2"><DocumentStatus doc={doc} status={statusOf(doc)}/>{retryButton(doc)}</div>
        </div>
        {rowMenu(doc)}
      </li>)}
    </ul>}
    {!loading && !error && !currentFolder && totalDocs > 0 && <div className="mt-6">
      <button className="rounded-md px-2 py-2 text-sm text-muted-foreground underline underline-offset-4" aria-expanded={showAnalytics} onClick={() => {const next=!showAnalytics;setShowAnalytics(next);localStorage.setItem('docvault-analytics',next?'shown':'hidden')}}>Storage and activity</button>
      {showAnalytics && <Suspense fallback={<p role="status">Loading activity…</p>}><AnalyticsWidgets docs={allDocs} categories={categories}/></Suspense>}
    </div>}
    {confirmDialog}
    {/* Kept mounted, so on a phone its sheet slides away rather than vanishing. */}
    <DocumentPreviewModal doc={previewDoc} onClose={() => setPreviewDoc(null)} />
  </div>
}

function Highlight({text,query}:{text:string;query:string}) {
  const start = query ? text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase()) : -1
  if (start < 0) return <>{text}</>
  return <>{text.slice(0,start)}<mark className="bg-mark text-mark-text">{text.slice(start,start+query.length)}</mark>{text.slice(start+query.length)}</>
}
