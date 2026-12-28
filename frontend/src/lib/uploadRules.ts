import { ApiError } from './api'

// The server keeps the same types, limit and words in backend/app/routers/documents.py. uploadRules.test.ts compares them.
export const UPLOAD_LIMIT_MB = 20
/** Each accepted type and the extensions it goes by. */
export const UPLOAD_TYPES: Record<string, string[]> = {
  'application/pdf': ['pdf'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
}
export const TOO_LARGE = `Too large. The limit is ${UPLOAD_LIMIT_MB} MB.`
export const NOT_SUPPORTED = 'Not supported. Use PDF, JPEG, PNG or WebP.'
export const EMPTY = 'This file is empty.'

/** What a file picker offers. A picker can still be told to show every file, so refusalFor checks each one. */
export const UPLOAD_ACCEPT = [...Object.keys(UPLOAD_TYPES), '.pdf'].join(',')

/** The file's type, or the one its extension stands for when the system gives none. */
function typeOf(file: File): string | undefined {
  if (file.type) return file.type
  // Something has to come before the dot: "pdf" and ".pdf" are names without an extension.
  const extension = /.\.([^.]+)$/.exec(file.name)?.[1].toLowerCase()
  return Object.keys(UPLOAD_TYPES).find(type => extension && UPLOAD_TYPES[type].includes(extension))
}

/** Why a chosen file can't be uploaded, or null when it can be sent. */
export function refusalFor(file: File): string | null {
  const type = typeOf(file)
  if (!type || !Object.keys(UPLOAD_TYPES).includes(type)) return NOT_SUPPORTED
  if (!file.size) return EMPTY
  if (file.size > UPLOAD_LIMIT_MB * 1024 * 1024) return TOO_LARGE
  return null
}

/** The server reads the type from the upload, so a file the system gave none is sent with the one its name says. */
export function withUploadType(file: File): File {
  return file.type ? file : new File([file], file.name, { type: typeOf(file), lastModified: file.lastModified })
}

/** What to show for a failed upload, and whether sending the same file again could work. */
export function uploadFailure(error: unknown): { message: string; retry: boolean } {
  const refused = error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status)
  if (!refused) return { message: 'Could not upload. Try again.', retry: true }
  // A proxy in front of the server can refuse a large file without giving a reason.
  return { message: error.message || (error.status === 413 ? TOO_LARGE : 'Could not upload this file.'), retry: false }
}
