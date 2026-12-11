import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'

export function EmptyVault({ onAnnounce }: { onAnnounce?: (msg: string) => void }) {
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const navigate = useNavigate()

  function startDrag() {
    if (!dragging) {
      setDragging(true)
      onAnnounce?.('Release to add files')
    }
  }

  function handOff(list: FileList | null | undefined) {
    const files = Array.from(list ?? [])
    if (!files.length) return
    onAnnounce?.(files.length === 1 ? `Added ${files[0].name}.` : `Added ${files.length} files.`)
    navigate('/app/upload', { state: { files } })
  }

  return (
    <section
      aria-label="Add your first document"
      data-dragging={dragging ? 'true' : undefined}
      onDragEnter={e => { e.preventDefault(); startDrag() }}
      onDragOver={e => { e.preventDefault(); startDrag() }}
      onDragLeave={e => {
        if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget as Node)) return
        setDragging(false)
      }}
      onDrop={e => {
        e.preventDefault()
        setDragging(false)
        handOff(e.dataTransfer?.files)
      }}
      className="vault-well flex min-h-[200px] flex-col items-center justify-center gap-4 px-6 py-8 text-center lg:min-h-[240px]"
    >
      <p className="vault-ledger max-w-xl text-balance">
        DocBot reads due dates, renewals and warranty end dates automatically.
      </p>
      <p className="text-[15px] font-medium text-[var(--vault-ink)]">
        {dragging ? 'Release to add files' : 'Drop a bill, receipt or policy here'}
      </p>
      <input
        ref={inputRef}
        type="file"
        hidden
        accept="image/*,.pdf"
        multiple
        onChange={e => { handOff(e.target.files); e.target.value = '' }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        className="vault-key press inline-flex min-h-11 items-center justify-center rounded-md px-4 py-2.5 text-sm font-semibold"
      >
        Choose files
      </button>
    </section>
  )
}
