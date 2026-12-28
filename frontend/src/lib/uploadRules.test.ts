import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError } from './api'
import { EMPTY, NOT_SUPPORTED, refusalFor, TOO_LARGE, UPLOAD_LIMIT_MB, UPLOAD_TYPES, uploadFailure, withUploadType } from './uploadRules'

function file(name: string, type: string, size = 10): File {
  const made = new File(['x'], name, { type })
  Object.defineProperty(made, 'size', { value: size })
  return made
}

const LIMIT = UPLOAD_LIMIT_MB * 1024 * 1024

describe('files checked before they are sent', () => {
  it.each([
    ['bill.pdf', 'application/pdf', LIMIT, null],
    ['bill.pdf', 'application/pdf', LIMIT + 1, TOO_LARGE],
    ['bill.pdf', 'application/pdf', 0, EMPTY],
    ['photo.jpg', 'image/jpeg', 10, null],
    ['scan.png', 'image/png', 10, null],
    ['scan.webp', 'image/webp', 10, null],
    ['moving.gif', 'image/gif', 10, NOT_SUPPORTED],
    ['notes.txt', 'text/plain', 10, NOT_SUPPORTED],
    // The type decides, as it does on the server.
    ['scan.dat', 'application/pdf', 10, null],
    ['bill.pdf', 'text/plain', 10, NOT_SUPPORTED],
    // Some systems give no type, so the name decides.
    ['BILL.PDF', '', 10, null],
    ['photo.jpeg', '', 10, null],
    ['bill', '', 10, NOT_SUPPORTED],
    // A name that only looks like an extension is not one.
    ['pdf', '', 10, NOT_SUPPORTED],
    ['JPG', '', 10, NOT_SUPPORTED],
    ['.pdf', '', 10, NOT_SUPPORTED],
    ['pdf', 'application/pdf', 10, null],
    ['my.scan.pdf', '', 10, null],
    // A type that can never work is the more useful reason.
    ['film.gif', 'image/gif', LIMIT + 1, NOT_SUPPORTED],
  ])('%s of type "%s" and %i bytes', (name, type, size, reason) => {
    expect(refusalFor(file(name, type, size))).toBe(reason)
  })

  it('gives a file without a type the one its name says, and leaves others alone', () => {
    expect(withUploadType(file('photo.JPG', '')).type).toBe('image/jpeg')
    expect(withUploadType(file('photo.JPG', '')).name).toBe('photo.JPG')
    const typed = file('scan.dat', 'application/pdf')
    expect(withUploadType(typed)).toBe(typed)
  })
})

describe('why an upload failed', () => {
  const again = { message: 'Could not upload. Try again.', retry: true }
  it.each([
    ['a lost connection', new TypeError('Failed to fetch'), again],
    ['a timeout', new ApiError(408, 'x'), again],
    ['too many requests', new ApiError(429, 'Too many requests.'), again],
    ['a server error', new ApiError(500, 'x'), again],
    ['a gateway timeout', new ApiError(504, 'x'), again],
    ['the server refusing the type', new ApiError(400, NOT_SUPPORTED), { message: NOT_SUPPORTED, retry: false }],
    ['the server refusing an empty file', new ApiError(400, EMPTY), { message: EMPTY, retry: false }],
    ['the server refusing the size', new ApiError(413, TOO_LARGE), { message: TOO_LARGE, retry: false }],
    ['a proxy refusing the size without a reason', new ApiError(413, ''), { message: TOO_LARGE, retry: false }],
    ['a refusal without a reason', new ApiError(422, ''), { message: 'Could not upload this file.', retry: false }],
  ])('%s', (_, error, expected) => {
    expect(uploadFailure(error)).toEqual(expected)
  })
})

it('has the same types, limit and words as the server', () => {
  const server = readFileSync('../backend/app/routers/documents.py', 'utf8').replace(/\r/g, '')
  const types = /^UPLOAD_EXTENSIONS = \{([^}]*)\}/m.exec(server)![1]
  expect([...types.matchAll(/"([^"]+)": "[^"]+"/g)].map(m => m[1]).sort()).toEqual(Object.keys(UPLOAD_TYPES).sort())
  expect(Number(/^MAX_FILE_SIZE_MB = (\d+)$/m.exec(server)![1])).toBe(UPLOAD_LIMIT_MB)
  const words = (name: string) => new RegExp(`^${name} = f?"(.*)"$`, 'm').exec(server)![1].replace('{MAX_FILE_SIZE_MB}', String(UPLOAD_LIMIT_MB))
  expect([words('TOO_LARGE'), words('NOT_SUPPORTED'), words('EMPTY')]).toEqual([TOO_LARGE, NOT_SUPPORTED, EMPTY])
})
