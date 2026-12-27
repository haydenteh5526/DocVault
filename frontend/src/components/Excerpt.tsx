/**
 * A search excerpt: text read from an uploaded file, with `<b>` marks the server puts round the match.
 * It is always shown as text, so HTML inside a document is only something to read. A document that itself
 * contains `<b>…</b>` may show bold words and nothing worse.
 */
export function Excerpt({ text, match = 'bold' }: { text: string; match?: 'bold' | 'highlight' }) {
  return <>{text.split(/(<b>.*?<\/b>)/gis).map((part, i) => {
    if (!/^<b>.*<\/b>$/is.test(part)) return part
    const words = part.slice(3, -4)
    return match === 'bold' ? <b key={i}>{words}</b> : <mark key={i} className="bg-mark text-mark-text">{words}</mark>
  })}</>
}
