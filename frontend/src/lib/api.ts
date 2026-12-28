import { accountIdFromToken, currentSession, endSession, tokenExpiry, type Session } from './session'

const BASE = '/api/v1'

function getHeaders(): HeadersInit {
  const headers: HeadersInit = {}
  const token = localStorage.getItem('token')
  if (token) headers['Authorization'] = `Bearer ${token}`
  return headers
}

function clearSessionAndRedirect() {
  endSession()
  localStorage.removeItem('token')
  localStorage.removeItem('refresh_token')
  window.location.href = '/login'
}

// Share a refresh only among requests from the same session.
const refreshes = new Map<string, Promise<boolean>>()

async function tryRefresh(session: Session): Promise<boolean> {
  const refreshToken = localStorage.getItem('refresh_token')
  if (!refreshToken) return false

  let refreshPromise = refreshes.get(session.id)
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const res = await fetch(`${BASE}/auth/refresh`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: refreshToken }),
        })
        if (!res.ok) return false
        const data = await res.json()
        if (!session.isCurrent() || accountIdFromToken(data.access_token) !== session.accountId) return false
        if (data.access_token) localStorage.setItem('token', data.access_token)
        if (data.refresh_token) localStorage.setItem('refresh_token', data.refresh_token)
        return !!data.access_token
      } catch {
        return false
      }
    })()
    refreshes.set(session.id, refreshPromise)
    refreshPromise.finally(() => refreshes.delete(session.id))
  }
  return refreshPromise
}

/**
 * Renew an access token that ends within a minute. A closing page can send a request but can't wait to renew a token
 * first, so this is called when something is put off that may have to be sent then. A failure changes nothing.
 */
export async function keepSignInFresh(): Promise<void> {
  const session = currentSession()
  const expiry = tokenExpiry(localStorage.getItem('token'))
  if (session.accountId && expiry !== null && expiry - Date.now() < 60_000) await tryRefresh(session)
}

/**
 * Authenticated fetch with transparent token refresh. On a 401 it attempts a
 * single silent refresh using the stored refresh token, then retries the
 * original request once. If refresh fails, the session is cleared and the user
 * is redirected to /login.
 *
 * A request belongs to the session it starts in. If that session ends first, the
 * request never settles, so nothing after it runs: no next request, no message
 * and no cache write, and a late 401 cannot sign out whoever is signed in now.
 */
function authorizedFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const session = currentSession()
  const run = () => session.keep(fetch(input, { ...init, headers: { ...getHeaders(), ...(init.headers || {}) } }))
  async function request() {
    const first = await run()
    if (first.status !== 401 || !session.accountId) return first
    const response = await session.keep(tryRefresh(session)) ? await run() : first
    if (response.status === 401) clearSessionAndRedirect()
    return response
  }
  return request()
}

export interface Tag {
  id: string
  name: string
  color: string | null
}

export interface Document {
  id: string
  title: string
  brand: string | null
  model: string | null
  document_type: string | null
  category_id: string | null
  raw_text: string | null
  /** False when the server found nothing to read in `raw_text`. */
  has_text?: boolean
  bill_review?: BillReview | null
  confirmed_bill?: BillRevision | null
  bill_split?: BillSplit | null
  reminder_proposals?: ReminderProposal[]
  summary: string | null
  file_size: number | null
  image_url: string | null
  /** Saves the original under the document's title. Only a document's own page gets one. */
  download_url?: string | null
  /** When this page asked for the two links above, in milliseconds. They stop working after 15 minutes. */
  links_at?: number
  processing_status?: string
  is_favourite?: boolean
  tags?: Tag[]
  created_at: string
}

export interface BillField {
  value: string | null
  sources: { line: number; text: string }[]
}

export interface BillReview {
  amount_due: BillField
  due_date: BillField
  billing_period: BillField
}

export interface BillRevision {
  id: string
  document_id: string
  revision_number: number
  amount_due: string
  due_date: string
  billing_period_start: string
  billing_period_end: string
  evidence: BillReview
  created_at: string
}

export interface BillConfirmation {
  /** The bill the correction was made on. The server refuses it for any other. */
  document_id: string
  amount_due: string
  due_date: string
  billing_period_start: string
  billing_period_end: string
  reviewed: BillReview
  base_revision: number
}

export interface BillShare {
  days_home?: number | null
  housemate_id: string
  label: string
  amount: string
}

export interface BillSplitRequest {
  bill_revision: number
  rule: 'equal' | 'days_home'
  days_home?: number[]
  housemate_ids: string[]
}

export interface BillSplitSave extends BillSplitRequest {
  base_split: number
  reviewed: BillShare[]
}

export interface BillSplitPreview {
  period_days: number
  bill_revision: number
  rule: string
  total: string
  remainder_cents: number
  shares: BillShare[]
}

export interface BillSplit extends BillSplitPreview {
  id: string
  document_id: string
  split_number: number
  stale: boolean
  created_at: string
}

export interface ReminderSplit {
  split_number: number
  total: string
  shares: BillShare[]
}

export interface ReminderDetails {
  bill_revision: number
  amount_due: string
  due_date: string
  billing_period_start: string
  billing_period_end: string
  days_before_due: number
  remind_on: string
  split: ReminderSplit | null
}

export interface ReminderEvent {
  sequence: number
  event: 'proposed' | 'approved' | 'saved' | 'cancelled' | 'stale'
  detail: Record<string, unknown>
  created_at: string
}

export interface ReminderProposal {
  id: string
  document_id: string
  proposal_number: number
  action: string
  source: 'owner' | 'assistant' | 'routine'
  status: 'pending' | 'cancelled' | 'stale' | 'saved'
  inputs_changed: 'revision_changed' | 'split_changed' | null
  details: ReminderDetails
  reminder: { id: string; proposal_id: string; remind_on: string; created_at: string } | null
  history: ReminderEvent[]
  created_at: string
  decided_at: string | null
}

export interface ReminderProposalRequest {
  action: 'bill_reminder'
  days_before_due: number
  bill_revision: number
  bill_split: number
  base_proposal: number
}

/** An API failure carrying the HTTP status and, when the server gives one, a reason code. */
export class ApiError extends Error {
  status: number
  code?: string

  constructor(status: number, message: string, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export interface SearchResult {
  chunk_text: string
  document_id: string
  document_title: string
  similarity: number
}

export interface AskResponse {
  answer: string
  sources: { document_id: string; document_title: string; chunk_text: string; similarity: number; line_start?: number | null; line_end?: number | null }[]
}

/** Which optional sign-in methods the server offers. Public call: no session is needed. */
export async function getAuthProviders(): Promise<{ google: boolean }> {
  const res = await fetch(`${BASE}/auth/providers`)
  if (!res.ok) throw new Error('Could not load sign-in options')
  return res.json()
}

export async function registerUser(email: string, password: string, displayName?: string): Promise<{ message: string }> {
  const res = await fetch(`${BASE}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, display_name: displayName }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text ? detailMessage(safeJson(text)?.detail, 'Registration failed', 'Check your email address and password.') : 'Server unavailable')
  }
  return res.json()
}

/** A refused account call. `status` lets a page tell, say, an unverified sign-in (403) or a used reset link (400) from other failures. */
export class AuthError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'AuthError'
    this.status = status
  }
}

function safeJson(text: string): { detail?: unknown } | undefined {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/**
 * Turn a FastAPI `detail` into text for the user. String details pass through;
 * a 422 validation list shows its first item's `msg`, else `listFallback`;
 * an object detail ({code, message}) explains a rate limit, or shows its `message`.
 */
export function detailMessage(detail: unknown, fallback: string, listFallback = fallback): string {
  if (typeof detail === 'string' && detail) return detail
  if (Array.isArray(detail)) {
    const msg = (detail[0] as { msg?: unknown } | undefined)?.msg
    // The server's own validators reach the client as "Value error, <our text>".
    return typeof msg === 'string' && msg ? msg.replace(/^Value error, /, '') : listFallback
  }
  if (detail && typeof detail === 'object') {
    // The server sends a rate limit as {code, message}, and other refusals may use the same shape.
    const { code, message } = detail as { code?: unknown; message?: unknown }
    if (code === 'RATE_LIMITED') return 'Too many attempts. Wait a minute, then try again.'
    return typeof message === 'string' && message ? message : fallback
  }
  return fallback
}

// The verification token is single use, so each token is redeemed once per page
// load. React StrictMode runs effects twice in development; both runs share
// this promise instead of sending a second request that the server would reject.
type VerifyResult = { ok: true; message: string } | { ok: false; message: string; status: number }
const verifications = new Map<string, Promise<VerifyResult>>()

/** Redeem an email verification token. Public call: no session is needed. */
export function verifyEmail(token: string): Promise<VerifyResult> {
  let pending = verifications.get(token)
  if (!pending) {
    pending = (async () => {
      const res = await fetch(`${BASE}/auth/verify?token=${encodeURIComponent(token)}`)
      let data: { message?: unknown; detail?: unknown }
      try {
        data = await res.json()
      } catch {
        // No JSON body (e.g. a proxy 502): the server never judged the token.
        throw new Error('Server unavailable')
      }
      if (res.status >= 500) throw new Error('Server unavailable')
      if (res.ok) {
        return { ok: true, message: typeof data.message === 'string' ? data.message : 'Email verified' }
      }
      return { ok: false, message: detailMessage(data.detail, 'Verification failed'), status: res.status }
    })()
    verifications.set(token, pending)
    // A network failure is not a verdict on the token, so let a retry run.
    pending.catch(() => verifications.delete(token))
  }
  return pending
}

export async function loginUser(email: string, password: string, rememberMe = false): Promise<{ access_token?: string; refresh_token?: string; requires_2fa?: boolean }> {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, remember_me: rememberMe }),
  })
  if (!res.ok) {
    const text = await res.text()
    if (!text) throw new Error('Server unavailable')
    throw new AuthError(detailMessage(safeJson(text)?.detail, 'Login failed'), res.status)
  }
  return res.json()
}

export async function verify2FA(email: string, password: string, code: string, rememberMe = false): Promise<{ access_token: string; refresh_token?: string }> {
  const res = await fetch(`${BASE}/auth/login/2fa`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, code, remember_me: rememberMe }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text ? detailMessage(safeJson(text)?.detail, 'Invalid code') : 'Server unavailable')
  }
  return res.json()
}

export interface UserProfile {
  email: string
  display_name: string | null
  created_at: string
  two_factor_enabled: boolean
}

export async function getProfile(): Promise<UserProfile> {
  const res = await authorizedFetch(`${BASE}/auth/me`)
  if (!res.ok) throw new Error('Failed to load profile')
  return res.json()
}

export async function updateProfile(displayName: string): Promise<{ email: string; display_name: string | null }> {
  const res = await authorizedFetch(`${BASE}/auth/me`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ display_name: displayName }),
  })
  if (!res.ok) throw new Error('Failed to update profile')
  return res.json()
}

export async function forgotPassword(email: string): Promise<{ message: string }> {
  const res = await fetch(`${BASE}/auth/forgot-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text ? detailMessage(safeJson(text)?.detail, 'Request failed') : 'Server unavailable')
  }
  return res.json()
}

export async function resetPassword(token: string, newPassword: string): Promise<{ message: string }> {
  const res = await fetch(`${BASE}/auth/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, new_password: newPassword }),
  })
  if (!res.ok) {
    const text = await res.text()
    if (!text) throw new Error('Server unavailable')
    throw new AuthError(detailMessage(safeJson(text)?.detail, 'Reset failed'), res.status)
  }
  return res.json()
}

/** Ask for a new verification link. Public call: the reply is the same whether or not the account exists. */
export async function resendVerification(email: string): Promise<{ message: string }> {
  const res = await fetch(`${BASE}/auth/resend-verification`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  })
  if (!res.ok) {
    const text = await res.text()
    if (!text) throw new Error('Server unavailable')
    throw new AuthError(detailMessage(safeJson(text)?.detail, 'Request failed'), res.status)
  }
  return res.json()
}

/** Every try of one file sends the same `uploadId`, so a try whose answer was lost doesn't store the file again. */
export async function uploadDocument(file: File, uploadId: string): Promise<Document> {
  const form = new FormData()
  form.append('file', file)
  form.append('upload_id', uploadId)
  const res = await authorizedFetch(`${BASE}/documents`, { method: 'POST', body: form })
  // uploadFailure (uploadRules.ts) words a refusal that gives no reason.
  if (!res.ok) throw await apiErrorFrom(res, '')
  return res.json()
}

export async function getDocuments(categoryId?: string): Promise<{ documents: Document[]; total: number }> {
  // Request a high limit so the full collection loads — the Dashboard does its
  // own client-side folders / sort / filter / analytics over the whole set.
  // (The backend still supports skip/limit for future server-side pagination.)
  const params = new URLSearchParams({ limit: '1000' })
  if (categoryId) params.set('category_id', categoryId)
  const links_at = Date.now()
  const res = await authorizedFetch(`${BASE}/documents?${params.toString()}`)
  if (!res.ok) throw await apiErrorFrom(res, 'Could not load documents')
  const data = await res.json()
  return { ...data, documents: data.documents.map((doc: Document) => ({ ...doc, links_at })) }
}

export async function exportDocuments(format: 'json' | 'csv'): Promise<void> {
  const session = currentSession()
  const res = await authorizedFetch(`${BASE}/documents/export?format=${format}`)
  // The documents can take a while to arrive, and must not be saved in a later session.
  const blob = await session.keep(res.blob())
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `docvault-export.${format}`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export const RETRY_FAILED_MESSAGE = 'Could not start reading this file again. Try again.'

/** Read a failed or finished document's file again from the start. A 409 `already_processing` means a read is under way. */
export async function retryDocumentProcessing(id: string): Promise<Document> {
  const res = await authorizedFetch(`${BASE}/documents/${id}/reprocess`, { method: 'POST' })
  if (!res.ok) throw await apiErrorFrom(res, RETRY_FAILED_MESSAGE)
  return res.json()
}

/** Read a completed document's title, kind, summary and warranty again, keeping everything the owner set. */
export async function refreshDocumentDetails(id: string): Promise<Document> {
  const res = await authorizedFetch(`${BASE}/documents/${id}/refresh-details`, { method: 'POST' })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not read the details again. Try again.')
  return res.json()
}

export async function getDocument(id: string): Promise<Document> {
  const links_at = Date.now()
  const res = await authorizedFetch(`${BASE}/documents/${id}`)
  if (!res.ok) throw await apiErrorFrom(res, 'Could not load document')
  return { ...await res.json(), links_at }
}

/** Build an ApiError from a failed response, reading the reason code from a `{code, message}` detail. */
async function apiErrorFrom(res: Response, fallback: string): Promise<ApiError> {
  let detail: unknown
  try {
    detail = (await res.json())?.detail
  } catch {
    detail = undefined
  }
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
    const { message, code } = detail as { message?: unknown; code?: unknown }
    return new ApiError(
      res.status,
      typeof message === 'string' ? message : fallback,
      typeof code === 'string' ? code : undefined,
    )
  }
  return new ApiError(res.status, typeof detail === 'string' ? detail : fallback)
}

export async function confirmBill(documentId: string, body: BillConfirmation): Promise<BillRevision> {
  const res = await authorizedFetch(`${BASE}/documents/${documentId}/bill-revisions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not save the bill')
  return res.json()
}

export interface Housemate {
  id: string
  label: string
  position: number
  created_at: string
}

export async function getHousemates(): Promise<Housemate[]> {
  const res = await authorizedFetch(`${BASE}/housemates`)
  if (!res.ok) throw await apiErrorFrom(res, 'Could not load your housemates')
  return res.json()
}

export async function addHousemate(label: string): Promise<Housemate> {
  const res = await authorizedFetch(`${BASE}/housemates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ label }),
  })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not add that name')
  return res.json()
}

export async function removeHousemate(id: string): Promise<void> {
  const res = await authorizedFetch(`${BASE}/housemates/${id}`, { method: 'DELETE' })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not remove that name')
}

export interface HouseholdPreferences {
  reminder_days_before_due: number
  default_split_rule: 'equal' | 'days_home'
  routines_enabled: boolean
  /** False until the account saves them; the other fields are then the defaults. */
  saved: boolean
}

export async function getHouseholdPreferences(): Promise<HouseholdPreferences> {
  const res = await authorizedFetch(`${BASE}/household/preferences`)
  if (!res.ok) throw await apiErrorFrom(res, 'Could not load your household settings')
  return res.json()
}

export async function saveHouseholdPreferences(
  body: Omit<HouseholdPreferences, 'saved'>,
): Promise<HouseholdPreferences> {
  const res = await authorizedFetch(`${BASE}/household/preferences`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not save your household settings')
  return res.json()
}

export interface BillCheckResult {
  proposed: { document_id: string; title: string; proposal_number: number; remind_on: string }[]
  skipped: { document_id: string; title: string; reason: string }[]
  warranties_ending: { document_id: string; title: string; expiry_date: string }[]
}

/** Runs the daily check for the signed-in account now. It only proposes; nothing is saved until approval. */
export async function checkBillsNow(): Promise<BillCheckResult> {
  const res = await authorizedFetch(`${BASE}/routines/check`, { method: 'POST' })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not check your bills')
  return res.json()
}

export async function previewBillSplit(documentId: string, body: BillSplitRequest): Promise<BillSplitPreview> {
  const res = await authorizedFetch(`${BASE}/documents/${documentId}/bill-splits/preview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not calculate the shares')
  return res.json()
}

export async function saveBillSplit(documentId: string, body: BillSplitSave): Promise<BillSplit> {
  const res = await authorizedFetch(`${BASE}/documents/${documentId}/bill-splits`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not save the split')
  return res.json()
}

export async function proposeReminder(documentId: string, body: ReminderProposalRequest): Promise<ReminderProposal> {
  const res = await authorizedFetch(`${BASE}/documents/${documentId}/reminder-proposals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not propose the reminder')
  return res.json()
}

export async function approveReminder(
  documentId: string,
  proposalId: string,
  reviewed: ReminderDetails,
): Promise<ReminderProposal> {
  const res = await authorizedFetch(`${BASE}/documents/${documentId}/reminder-proposals/${proposalId}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reviewed }),
  })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not save the reminder')
  return res.json()
}

export async function cancelReminder(documentId: string, proposalId: string): Promise<ReminderProposal> {
  const res = await authorizedFetch(`${BASE}/documents/${documentId}/reminder-proposals/${proposalId}/cancel`, {
    method: 'POST',
  })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not cancel the proposal')
  return res.json()
}

export async function deleteDocument(id: string): Promise<void> {
  // The owner can no longer undo it, so it goes through even if the page is closed now.
  const res = await authorizedFetch(`${BASE}/documents/${id}`, { method: 'DELETE', keepalive: true })
  if (!res.ok) throw await apiErrorFrom(res, 'Failed to delete document')
}

export async function bulkDeleteDocuments(documentIds: string[]): Promise<void> {
  const res = await authorizedFetch(`${BASE}/documents/bulk/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ document_ids: documentIds }) })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not delete the documents. Try again.')
}

/**
 * Delete documents as the page closes. It is one request, because a browser limits how many can outlive a page, and it
 * never renews or ends the session: the page may be gone before an answer comes. True once they are deleted.
 */
export async function sendDeletesOnClose(documentIds: string[]): Promise<boolean> {
  const res = await currentSession().keep(fetch(`${BASE}/documents/bulk/delete`, {
    method: 'POST',
    keepalive: true,
    headers: { ...getHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ document_ids: documentIds }),
  }))
  return res.ok
}

export async function setFavourite(id: string, isFavourite: boolean): Promise<{ is_favourite: boolean }> {
  const res = await authorizedFetch(`${BASE}/documents/${id}/favourite`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ is_favourite: isFavourite }),
  })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not update favourites')
  return res.json()
}

export async function shareDocument(id: string, expiresHours = 24): Promise<{ share_url: string; expires_in_hours: number }> {
  const res = await authorizedFetch(`${BASE}/documents/${id}/share?expires_hours=${expiresHours}`)
  if (!res.ok) throw await apiErrorFrom(res, 'Could not create a share link')
  return res.json()
}

export interface SimilarDocument {
  id: string
  title: string
  brand: string | null
  document_type: string | null
  similarity: number
}

export async function findSimilarDocuments(id: string): Promise<{ similar: SimilarDocument[] }> {
  const res = await authorizedFetch(`${BASE}/documents/${id}/similar`)
  return res.json()
}

export async function searchDocuments(q: string): Promise<{ results: SearchResult[] }> {
  const res = await authorizedFetch(`${BASE}/search?q=${encodeURIComponent(q)}`)
  if (!res.ok) throw new Error('Search failed')
  return res.json()
}

export async function askQuestion(question: string, documentId?: string, history?: { role: string; content: string }[]): Promise<AskResponse> {
  const res = await authorizedFetch(`${BASE}/ai/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, document_id: documentId, history: history || [] }) })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not get an answer')
  return res.json()
}

export async function getCategories(): Promise<{ id: string; name: string }[]> {
  const res = await authorizedFetch(`${BASE}/categories`)
  if (!res.ok) throw await apiErrorFrom(res, 'Could not load folders.')
  return res.json()
}

export async function createCategory(name: string): Promise<{ id: string; name: string }> {
  const res = await authorizedFetch(`${BASE}/categories`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not create folder.')
  return res.json()
}

export async function renameCategory(id: string, name: string): Promise<{ id: string; name: string }> {
  const res = await authorizedFetch(`${BASE}/categories/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not rename folder.')
  return res.json()
}

export async function deleteCategory(id: string): Promise<void> {
  const res = await authorizedFetch(`${BASE}/categories/${id}`, { method: 'DELETE' })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not delete the folder.')
}

export async function moveToCategory(documentId: string, categoryId: string | null): Promise<void> {
  const res = await authorizedFetch(`${BASE}/documents/${documentId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category_id: categoryId }) })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not move document.')
}

// === 2FA ===
export async function setup2FA(): Promise<{ secret: string; qr_code: string; uri: string }> {
  const res = await authorizedFetch(`${BASE}/auth/2fa/setup`, { method: 'POST' })
  if (!res.ok) throw new Error('Failed to set up 2FA')
  return res.json()
}

/** Turn two-factor sign-in on by proving the authenticator app shows the right code. */
export async function confirm2FA(code: string): Promise<void> {
  const res = await authorizedFetch(`${BASE}/auth/2fa/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  })
  if (!res.ok) {
    const body = safeJson(await res.text().catch(() => ''))
    throw new Error(detailMessage(body?.detail, 'Could not turn on two-factor sign-in. Try again.'))
  }
}

export async function disable2FA(): Promise<void> {
  const res = await authorizedFetch(`${BASE}/auth/2fa/disable`, { method: 'POST' })
  if (!res.ok) throw new Error('Could not turn off two-factor sign-in. Try again.')
}

// === Warranties ===
export interface Warranty {
  id: string
  document_id: string
  document_title: string
  purchase_date: string | null
  expiry_date: string | null
  notes: string | null
}

export async function getWarranties(): Promise<Warranty[]> {
  const res = await authorizedFetch(`${BASE}/warranties`)
  return res.json()
}

export async function getExpiringWarranties(days = 30): Promise<{ warranty_id: string; document_title: string; expiry_date: string; days_remaining: number }[]> {
  const res = await authorizedFetch(`${BASE}/warranties/expiring?days=${days}`)
  if (!res.ok) throw await apiErrorFrom(res, 'Could not load expiring warranties')
  return res.json()
}

// === Overview (mirrors backend/app/schemas/overview.py) ===
/** The seven fixed kinds (backend KINDS), in the Vault index's order. */
export const KINDS: readonly string[] = ['Bill', 'Insurance', 'Warranty', 'Receipt', 'Contract', 'Manual', 'Other']
export type AttentionKind = 'reminder_pending' | 'bill_unconfirmed' | 'split_stale' | 'processing_failed' | 'warranty_ending'
export type UpcomingKind = 'bill_due' | 'renewal' | 'contract_end' | 'warranty_end'
export type StatusTone = 'neutral' | 'attention' | 'danger'
export type RecentOutcome =
  | 'processing' | 'failed' | 'due_date_flagged' | 'bill_confirmed'
  | 'warranty_added' | 'renewal_found' | 'term_end_found' | 'no_text' | 'ready'

export interface SourceLine {
  line: number
  text: string
}

export interface AttentionItem {
  kind: AttentionKind
  document_id: string
  title: string
  /** Due date, remind-on date or warranty end (YYYY-MM-DD). */
  date: string | null
  /** "45.00" */
  amount_due: string | null
  proposal_id: string | null
  source: SourceLine | null
}

export interface UpcomingItem {
  kind: UpcomingKind
  document_id: string
  title: string
  date: string
  amount_due: string | null
  /** True for confirmed bills and saved warranties. */
  confirmed: boolean
  source: SourceLine | null
}

export interface BillFacts {
  amount_due: string | null
  due_date: string | null
  confirmed: boolean
}

export interface DocumentStatusInfo {
  label: string
  tone: StatusTone
  bill: BillFacts | null
}

export interface RecentDocument {
  id: string
  title: string
  /** Null for a document with no kind yet. */
  kind: string | null
  processing_status: string
  created_at: string
  outcome: RecentOutcome
  outcome_label: string
}

export interface Overview {
  attention: AttentionItem[]
  attention_count: number
  /** Today to today + 60, soonest first. */
  upcoming: UpcomingItem[]
  next_after_window: UpcomingItem | null
  /** Newest five. */
  recent: RecentDocument[]
  /** {"total": n, "Bill": n, ...}: kinds with n > 0. */
  counts: Record<string, number>
  /** Every document of the owner, by id. */
  statuses: Record<string, DocumentStatusInfo>
  /** Documents pending or processing. */
  processing: number
  /** Questions DocBot can answer from these documents: the button's words, and what is sent. */
  suggestions: { label: string; question: string }[]
}

/** The owner's overview: the one answer every surface that shows attention reads. */
export async function getOverview(): Promise<Overview> {
  const res = await authorizedFetch(`${BASE}/overview`)
  if (!res.ok) throw await apiErrorFrom(res, 'Could not load the overview')
  return res.json()
}

// === Account ===
export async function deleteAccount(): Promise<void> {
  const res = await authorizedFetch(`${BASE}/auth/account`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Could not delete your account. Some files may already be gone. Try again.')
}

// === Tags ===
export async function getTags(): Promise<Tag[]> {
  const res = await authorizedFetch(`${BASE}/tags`)
  return res.json()
}

export async function createTag(name: string, color?: string): Promise<Tag> {
  const res = await authorizedFetch(`${BASE}/tags`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, color }) })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not create the tag.')
  return res.json()
}

export async function deleteTag(tagId: string): Promise<void> {
  await authorizedFetch(`${BASE}/tags/${tagId}`, { method: 'DELETE' })
}

export async function addTagToDocument(documentId: string, tagId: string): Promise<void> {
  const res = await authorizedFetch(`${BASE}/tags/documents/${documentId}/tags/${tagId}`, { method: 'PUT' })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not add the tag.')
}

export async function removeTagFromDocument(documentId: string, tagId: string): Promise<void> {
  const res = await authorizedFetch(`${BASE}/tags/documents/${documentId}/tags/${tagId}`, { method: 'DELETE' })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not remove the tag.')
}

// === Version history ===
export interface DocumentVersion {
  id: string
  version_number: number
  created_at: string | null
  preview: string
  char_count: number
}

export async function updateDocumentText(documentId: string, rawText: string): Promise<Document> {
  const res = await authorizedFetch(`${BASE}/documents/${documentId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ raw_text: rawText }) })
  return res.json()
}

export async function renameDocument(documentId: string, title: string): Promise<Document> {
  const res = await authorizedFetch(`${BASE}/documents/${documentId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) })
  if (!res.ok) {
    const body = safeJson(await res.text().catch(() => ''))
    throw new Error(detailMessage(body?.detail, 'Could not rename the document. Try again.'))
  }
  return res.json()
}

export async function getDocumentVersions(documentId: string): Promise<DocumentVersion[]> {
  const res = await authorizedFetch(`${BASE}/documents/${documentId}/versions`)
  return res.json()
}

export async function restoreDocumentVersion(documentId: string, versionId: string): Promise<Document> {
  const res = await authorizedFetch(`${BASE}/documents/${documentId}/versions/${versionId}/restore`, { method: 'POST' })
  return res.json()
}

// === Conversations ===
export interface Conversation {
  id: string
  title: string
  /** The document whose own chat this is; null for a normal chat. */
  document_id: string | null
  is_pinned: boolean
  created_at: string
  updated_at: string
  message_count?: number
}

export interface AssistantSelection {
  tool: 'get_bill_facts' | 'split_bill' | 'propose_reminder' | 'draft_enquiry' | 'answer_from_documents' | 'decline'
  document_ref: string | null
  people: string[]
  count: number | null
  days_before_due: number | null
  topic: string | null
  decline_reason: 'payment' | 'external_sending' | 'other' | null
}

export interface AssistantBillFacts {
  confirmed: boolean
  revision: number | null
  amount_due: string | null
  due_date: string | null
  billing_period_start: string | null
  billing_period_end: string | null
  evidence: BillReview | null
}

export interface TraceStep {
  kind: 'understood' | 'read_bill' | 'used_setting' | 'calculated' | 'proposed' | 'drafted' | 'searched'
    | 'wrote' | 'checked' | 'asked' | 'refused' | 'stopped'
  text: string
  documents: { id: string; title: string }[]
  /** How a `checked` step ended. Steps saved before this was recorded have none. */
  check?: 'passed' | 'rejected' | 'failed' | null
}

/** What the assistant did for a chat message. Mirrors `AssistantAction` in `backend/app/schemas/assistant.py`. */
export interface AssistantAction {
  trace?: TraceStep[]
  kind: 'answer' | 'bill_facts' | 'split_preview' | 'reminder_proposal' | 'enquiry_draft' | 'question' | 'notice' | 'declined'
  meta: { selector: 'model' | 'rules' | 'pending'; model: string | null; fallback_reason: string | null }
  document_id?: string | null
  document_title?: string | null
  facts?: AssistantBillFacts | null
  // Saved chat previews from earlier releases do not have the billing period length.
  preview?: Omit<BillSplitPreview, 'period_days'> | null
  proposal?: ReminderProposal | null
  draft?: string | null
  topic?: string | null
  evidence?: { line: number; text: string }[] | null
  missing?: 'which_bill' | 'which_people' | 'how_many_days' | 'what_topic' | null
  options?: string[] | null
  option_ids?: string[] | null
  pending?: AssistantSelection | null
  reason?: string | null
}

export interface ConversationMessage {
  id: string
  conversation_id: string
  role: 'user' | 'assistant'
  content: string
  sources: AskResponse['sources'] | null
  action?: AssistantAction | null
  created_at: string
}

export interface ConversationDetail extends Conversation {
  messages: ConversationMessage[]
}

export async function listConversations(): Promise<Conversation[]> {
  const res = await authorizedFetch(`${BASE}/conversations`)
  if (!res.ok) throw await apiErrorFrom(res, 'Could not load your conversations')
  return res.json()
}

/** Starts a normal chat, or the document's own chat when a document is given. */
export async function createConversation(documentId?: string): Promise<Conversation> {
  const res = await authorizedFetch(`${BASE}/conversations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ document_id: documentId ?? null }) })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not start a conversation')
  return res.json()
}

export async function getConversation(id: string): Promise<ConversationDetail> {
  const res = await authorizedFetch(`${BASE}/conversations/${id}`)
  if (!res.ok) throw await apiErrorFrom(res, 'Could not load conversation')
  return res.json()
}

export async function deleteConversation(id: string): Promise<void> {
  const res = await authorizedFetch(`${BASE}/conversations/${id}`, { method: 'DELETE' })
  // A conversation already gone (404, say deleted in another tab) counts as deleted.
  if (!res.ok && res.status !== 404) throw await apiErrorFrom(res, 'Could not delete the conversation')
}

export async function renameConversation(id: string, title: string): Promise<Conversation> {
  const res = await authorizedFetch(`${BASE}/conversations/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not rename the conversation')
  return res.json()
}

export async function togglePinConversation(id: string, is_pinned: boolean): Promise<Conversation> {
  const res = await authorizedFetch(`${BASE}/conversations/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ is_pinned }) })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not update the conversation')
  return res.json()
}

export async function sendMessage(conversationId: string, question: string, documentId?: string): Promise<{ user_message: ConversationMessage; assistant_message: ConversationMessage }> {
  const res = await authorizedFetch(`${BASE}/conversations/${conversationId}/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, document_id: documentId || null }) })
  if (!res.ok) throw await apiErrorFrom(res, 'Could not send the message')
  return res.json()
}
