import { useEffect, useState } from 'react'
import { getDocument, type Document } from './api'

export const ORIGINAL_FAILED = 'Could not open the original. Try again.'

// The server signs a link for 15 minutes. A new one is asked for well before that.
const LINK_AGE_MS = 10 * 60 * 1000

export type OriginalLinks = Pick<Document, 'image_url' | 'download_url' | 'links_at'>

function isFresh({ links_at }: OriginalLinks): boolean {
  return links_at !== undefined && Date.now() - links_at < LINK_AGE_MS
}

export function isPdfLink(url: string | null | undefined): boolean {
  return /\.pdf($|[?#])/i.test(url ?? '')
}

/** The document's links, or new ones when they are too old or `kind` is missing. Rejects when a new one can't be had. */
export async function freshLinks(doc: Document, kind: 'image_url' | 'download_url'): Promise<OriginalLinks> {
  if (isFresh(doc) && doc[kind]) return doc
  const { image_url, download_url, links_at } = await getDocument(doc.id)
  const links = { image_url, download_url, links_at }
  if (!links[kind]) throw new Error('The document has no original')
  return links
}

/**
 * The address to show the original from. It is settled once, when the preview opens, so a preview on screen never
 * reloads. `onNewLinks` hears about links that had to be asked for.
 */
export function useOriginalLink(doc: Document, onNewLinks?: (links: OriginalLinks) => void) {
  const [url, setUrl] = useState(() => isFresh(doc) ? doc.image_url : null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const needed = !url && !!doc.image_url
  useEffect(() => {
    if (!needed) return
    let shown = true
    freshLinks(doc, 'image_url').then(links => {
      if (!shown) return
      setUrl(links.image_url)
      onNewLinks?.(links)
    }, () => { if (shown) setFailed(true) })
    return () => { shown = false }
    // Asked for once when the preview opens, and again only on request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needed, attempt])
  return { url, failed, retry: () => { setFailed(false); setAttempt(n => n + 1) } }
}
