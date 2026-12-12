import { KINDS } from './api'

// Mirrors the backend's classify_kind, which the Vault index counts by. Change both together.
const LEGACY_GUESS_LABELS = ['User Manual', 'Warranty Card', 'Quick Start Guide', 'Specification Sheet']
const KIND_KEYWORDS: [RegExp, string][] = [
  [/insurance|policy|premium|cover note/, 'Insurance'],
  [/bill|statement|invoice/, 'Bill'],
  [/receipt|till|order confirmation/, 'Receipt'],
  [/manual|instructions|quick start|guide|specification/, 'Manual'],
  [/warranty|guarantee/, 'Warranty'],
  [/agreement|tenancy|lease|contract/, 'Contract'],
]

/** One of the seven kinds for a document's type label, or null when it counts as unclassified. First match wins. */
export function kindOf(label: string | null | undefined): string | null {
  const lowered = label?.trim().toLowerCase()
  if (!label || !lowered || LEGACY_GUESS_LABELS.includes(label)) return null
  return KINDS.find(kind => kind.toLowerCase() === lowered)
    ?? KIND_KEYWORDS.find(([pattern]) => pattern.test(lowered))?.[1]
    ?? 'Other'
}
