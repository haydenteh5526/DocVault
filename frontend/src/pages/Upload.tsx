import { useTransitionNavigate } from '@/lib/useTransitionNavigate'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { ArrowRight, Camera, CheckCircle, FileText, Upload as UploadIcon, X } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { uploadDocument } from '@/lib/api'
import { usePageSession } from '@/lib/session'
import { refreshDocuments } from '@/lib/refreshDocuments'
import { refusalFor, UPLOAD_ACCEPT, uploadFailure, withUploadType } from '@/lib/uploadRules'
import { useToast } from '@/components/Toast'

interface UploadItem {
  id: string
  file: File
  status: 'pending' | 'uploading' | 'done' | 'error'
  docId?: string
  /** Why it failed, and whether sending it again could work. */
  failure?: { message: string; retry: boolean }
}

const fileKey = (f: File) => f.name + '|' + f.size + '|' + f.lastModified

export default function UploadPage() {
  const [dragging, setDragging] = useState(false)
  const [queueResult, setQueueResult] = useState('')
  const [queue, showQueue] = useState<UploadItem[]>([])
  const latestQueue = useRef(queue)
  // The upload loop reads the queue between files, so a change counts at once and not after the next render.
  function setQueue(change: (queue: UploadItem[]) => UploadItem[]) {
    latestQueue.current = change(latestQueue.current)
    showQueue(latestQueue.current)
  }
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const uploading = useRef(false)
  // The files in this queue belong to the session that chose them.
  const session = usePageSession()
  const goTo = useTransitionNavigate()
  const client = useQueryClient()
  const { toast } = useToast()
  const location = useLocation()
  const navigate = useNavigate()
  const handedOff = useRef(false)
  const pending = queue.filter(item => item.status === 'pending')
  const completed = queue.filter(item => item.status === 'done')
  const finished = completed.length > 0 && completed.length === queue.length

  // Files handed over from the Overview's drop zone: queued once through choose(), then cleared from history.
  useEffect(() => {
    const files = (location.state as { files?: unknown } | null)?.files
    if (handedOff.current || !Array.isArray(files)) return
    handedOff.current = true
    navigate(location.pathname, { replace: true, state: null })
    choose(files.filter((file): file is File => file instanceof File))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function choose(files: FileList | File[] | null) {
    const selected = Array.from(files ?? [])
    const seen = new Set(queue.map(item => fileKey(item.file)))
    const fresh: File[] = []
    const skipped: File[] = []
    for (const file of selected) {
      const key = fileKey(file)
      if (seen.has(key)) { skipped.push(file); continue }
      seen.add(key)
      fresh.push(file)
    }
    const items = fresh.map((file): UploadItem => {
      const reason = refusalFor(file)
      return { file, id: crypto.randomUUID(), ...(reason ? { status: 'error', failure: { message: reason, retry: false } } : { status: 'pending' }) }
    })
    const refused = items.filter(item => item.failure)
    const added = items.length - refused.length
    setQueueResult([
      added && `${added} ${added === 1 ? 'file' : 'files'} added to the queue.`,
      refused.length && (refused.length === 1 ? `${refused[0].file.name}: ${refused[0].failure!.message}` : `${refused.length} files can't be uploaded.`),
      skipped.length && `${skipped.length} ${skipped.length === 1 ? 'duplicate' : 'duplicates'} skipped.`,
    ].filter(Boolean).join(' '))
    // Announced by the page's own status line.
    if (skipped.length) toast(skipped.length === 1 ? skipped[0].name + ' is already in the queue.' : skipped.length + ' files are already in the queue.', 'info', { announce: false })
    if (items.length) setQueue(prev => [...prev,...items])
  }

  async function send(items: UploadItem[]) {
    if (uploading.current || !items.length) return
    uploading.current = true
    setBusy(true)
    try {
      for (const item of items) {
        if (!session.isCurrent()) return
        // The owner can remove a file while the ones before it upload.
        if (!latestQueue.current.some(row => row.id === item.id)) continue
        setQueue(prev => prev.map(row => row.id === item.id ? {...row,status:'uploading',failure:undefined} : row))
        try {
          const doc = await uploadDocument(withUploadType(item.file), item.id)
          if (!session.isCurrent()) return
          setQueue(prev => prev.map(row => row.id === item.id ? {...row,status:'done',docId:doc.id} : row))
          await Promise.all([refreshDocuments(client), client.invalidateQueries({queryKey:['overview']})])
        } catch (error) {
          setQueue(prev => prev.map(row => row.id === item.id ? {...row,status:'error',failure:uploadFailure(error)} : row))
        }
      }
    } finally { uploading.current = false; setBusy(false) }
  }

  return <div className="mx-auto h-full max-w-3xl overflow-y-auto px-4 narrow:px-[16px] py-6 sm:px-8 sm:py-9">
    <h1 className="text-2xl font-semibold tracking-tight max-lg:sr-only lg:text-3xl">Upload Documents</h1>
    <p className="mt-2 text-sm text-muted-foreground">Drag multiple files or choose from your device</p>
    <p role="status" aria-live="polite" className="sr-only">{queueResult}</p>
    {!finished && <section className={'mt-6 rounded-lg border-2 border-dashed px-4 narrow:px-2 py-10 text-center ' + (dragging ? 'border-primary bg-muted' : 'border-input')}
      onDragOver={e => {e.preventDefault();setDragging(true)}} onDragLeave={() => setDragging(false)}
      onDrop={e => {e.preventDefault();setDragging(false);choose(e.dataTransfer.files)}}>
      <UploadIcon size={28} className="mx-auto mb-3"/>
      <h2 className="text-xl font-semibold">{dragging ? 'Release to upload' : 'Drop your documents here'}</h2>
      <p className="mt-1 text-sm text-muted-foreground">PDF, JPEG, PNG or WebP</p>
      <div className="mt-5 flex narrow:flex-wrap justify-center gap-2">
        <input ref={fileInput} type="file" hidden accept={UPLOAD_ACCEPT} multiple onChange={e => {choose(e.target.files);e.target.value=''}}/>
        <Button variant="outline" onClick={() => fileInput.current?.click()}>Choose files</Button>
        <input ref={cameraInput} type="file" hidden accept="image/*" capture="environment" onChange={e => {choose(e.target.files);e.target.value=''}}/>
        <Button variant="outline" className="sm:hidden" onClick={() => cameraInput.current?.click()}><Camera size={16}/>Take photo</Button>
      </div>
    </section>}
    {!finished && queue.length > 0 && <section className="mt-5" aria-label="Upload queue">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Files ({queue.length})</h2>
        <div className="flex items-center gap-2">{!busy && pending.length > 0 && <><Button variant="ghost" size="sm" onClick={() => setQueue(() => [])}>Clear all</Button>
          <Button onClick={() => void send(pending)}>{pending.length === 1 ? 'Upload' : 'Upload All (' + pending.length + ')'}</Button></>}</div></div>
      <ul className="divide-y rounded-lg border px-3">{queue.map(item => <li key={item.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
        <FileText size={17} className="shrink-0"/>
        {/* A reason takes the line under the name, so neither is cut short on a phone. */}
        <div className={'flex min-w-0 flex-1 ' + (item.failure ? 'flex-col gap-0.5' : 'items-center gap-3 narrow:flex-wrap')}>
          <span className={'min-w-0 truncate' + (item.failure ? '' : ' flex-1 narrow:basis-full')} title={item.file.name}>{item.file.name}</span>
          <span aria-live="polite" className={item.failure ? 'text-destructive' : 'shrink-0'}>{item.failure ? item.failure.message : item.status === 'uploading' ? 'Uploading' : item.status === 'done' ? 'Uploaded' : Math.ceil(item.file.size / 1024) + ' KB'}</span>
        </div>
        {item.failure?.retry && <Button disabled={busy} size="sm" variant="outline" onClick={() => void send([item])}>Try again</Button>}
        {(item.status === 'pending' || item.status === 'error') && <button aria-label={'Remove ' + item.file.name} className="-my-3 -mr-3 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:text-foreground" onClick={() => setQueue(prev => prev.filter(row => row.id !== item.id))}><X size={16}/></button>}
      </li>)}</ul>
    </section>}
    {finished && <section aria-label="Upload results" className="mt-6 rounded-lg border bg-card p-5 sm:p-7">
      <CheckCircle className="mb-3 text-success" size={25}/><h2 className="text-xl font-semibold">Upload Complete!</h2>
      <p className="mt-1 text-sm text-muted-foreground">{completed.length} {completed.length === 1 ? 'file' : 'files'} uploaded successfully.</p>
      <p className="mt-3 text-sm">DocVault is reading the text and indexing your documents for search.</p>
      <div className="mt-5 flex flex-wrap gap-2"><Button onClick={() => goTo('/app/documents')}>View Documents <ArrowRight size={16}/></Button>
        <Button variant="outline" onClick={() => setQueue(() => [])}>Upload More</Button></div>
      <ul className="mt-5 divide-y border-t">{completed.map(item => <li key={item.id}><button className="flex w-full items-center justify-between gap-2 py-3 text-left text-sm" onClick={() => goTo('/app/documents/' + item.docId)}>
        <span className="truncate">{item.file.name}</span><ArrowRight size={15}/></button></li>)}</ul>
    </section>}
  </div>
}
