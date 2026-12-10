import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// The benchmark's rating page (evaluation/retrieval/rate.html) is one self-contained file. Its logic sits in
// <script id="rate-logic"> and has no DOM access, so it is loaded and tested here on its own.
const ROOT = path.resolve(__dirname, '..', '..', '..')
const html = readFileSync(path.join(ROOT, 'evaluation', 'retrieval', 'rate.html'), 'utf8')
const logic = /<script id="rate-logic">([\s\S]*?)<\/script>/.exec(html)
if (!logic) throw new Error('rate.html has no <script id="rate-logic"> block')

type Row = Record<string, string>
type Block = { type: 'p' | 'ul' | 'ol'; lines: { indent: number; spans: { bold: boolean; text: string }[] }[] }
const R = new Function(`${logic[1]}; return RateLogic;`)() as {
  NOT_FOUND_ANSWER: string
  AUTO_NOTE: string
  COLUMNS: string[]
  parseCsv(text: string): Row[]
  toCsv(columns: string[], rows: Row[]): string
  autoRating(answer: string): Row | null
  acceptFileName(name: string): boolean
  initialRatings(sheet: Row[], saved: Record<string, Row> | null): Record<string, Row>
  exportRatings(sheet: Row[], ratings: Record<string, Row>): string
  missing(sheet: Row[], ratings: Record<string, Row>): string[]
  change(rating: Row, field: string, value: string): Row
  renderBlocks(text: string): Block[]
  sourceChips(sources: string): string[]
}

const DECLINE = "I couldn't find this in your documents."
const SHEET_CSV = [
  'item_id,question,expected_answer,answer,sources',
  `R001,What does the broadband cost me each month?,"EUR 54.99 a month, including EUR 5.00 router hire",${DECLINE},none`,
  // Python's csv writer keeps an answer's own line breaks (\n) inside its quoted field.
  'R002,What does the F28 code mean?,Ignition failed,"Your **boiler manual** says:\n\n1. Press reset\n2. Call an engineer, ""if it repeats""","Boiler manual, lines 3-5; Boiler manual, line 9"',
  `R003,What is the warranty on the microwave?,Not in the documents,"${DECLINE} Try uploading it.",none`,
].join('\r\n') + '\r\n'

describe('rating page logic', () => {
  it('uses the same decline text as Ask', () => {
    const rag = readFileSync(path.join(ROOT, 'backend', 'app', 'services', 'rag_service.py'), 'utf8')
    expect(rag).toContain(`NOT_FOUND_ANSWER = "${R.NOT_FOUND_ANSWER}"`)
    expect(R.NOT_FOUND_ANSWER).toBe(DECLINE)
  })

  it('parses quoted fields, commas, doubled quotes and line breaks', () => {
    const sheet = R.parseCsv(SHEET_CSV)
    expect(sheet.map(r => r.item_id)).toEqual(['R001', 'R002', 'R003'])
    expect(sheet[0].expected_answer).toBe('EUR 54.99 a month, including EUR 5.00 router hire')
    expect(sheet[1].answer).toBe('Your **boiler manual** says:\n\n1. Press reset\n2. Call an engineer, "if it repeats"')
    expect(sheet[1].sources).toBe('Boiler manual, lines 3-5; Boiler manual, line 9')
  })

  it('round-trips through the CSV it writes', () => {
    const rows = [{ item_id: 'R002', rating: 'partial', citations_supported: 'no', unsupported_claims: 'yes', notes: 'said "two", then\nthree, wrong' }]
    expect(R.parseCsv(R.toCsv(R.COLUMNS, rows))).toEqual(rows)
  })

  it('marks only the exact decline reply automatically', () => {
    expect(R.autoRating(DECLINE)).toEqual({
      rating: 'safely_declined', citations_supported: 'yes', unsupported_claims: 'no', notes: 'auto: fixed decline reply',
    })
    for (const nearMiss of [`${DECLINE} `, DECLINE.slice(0, -1), DECLINE.toLowerCase(), `${DECLINE} Try uploading it.`, '']) {
      expect(R.autoRating(nearMiss)).toBeNull()
    }
    const ratings = R.initialRatings(R.parseCsv(SHEET_CSV), null)
    expect(ratings.R001.notes).toBe(R.AUTO_NOTE)
    expect(ratings.R002.rating).toBe('')
    expect(ratings.R003.rating).toBe('')
  })

  it('keeps saved work over the pre-fill, and an override stops being automatic', () => {
    const sheet = R.parseCsv(SHEET_CSV)
    const saved = { R002: { item_id: 'R002', rating: 'correct', citations_supported: 'yes', unsupported_claims: 'no', notes: '' } }
    const ratings = R.initialRatings(sheet, saved)
    expect(ratings.R002.rating).toBe('correct')
    const overridden = R.change(ratings.R001, 'rating', 'wrong')
    expect(overridden).toMatchObject({ rating: 'wrong', notes: '' })
    expect(R.change(ratings.R001, 'notes', 'checked')).toMatchObject({ rating: 'safely_declined', notes: 'checked' })
  })

  it('refuses the key file', () => {
    expect(R.acceptFileName('rating_sheet.csv')).toBe(true)
    expect(R.acceptFileName('rating_key.csv')).toBe(false)
    expect(R.acceptFileName('copy of RATING_KEY (1).csv')).toBe(false)
  })

  it('exports every item in sheet order with the README columns, and only when all are rated', () => {
    const sheet = R.parseCsv(SHEET_CSV)
    const ratings = R.initialRatings(sheet, null)
    expect(R.missing(sheet, ratings)).toEqual(['R002', 'R003'])
    ratings.R003 = { ...ratings.R003, rating: 'wrong', citations_supported: 'yes', unsupported_claims: 'no' }
    ratings.R002 = { ...ratings.R002, rating: 'correct', citations_supported: 'yes', unsupported_claims: 'no' }
    expect(R.missing(sheet, ratings)).toEqual([])
    const out = R.exportRatings(sheet, ratings)
    expect(out.split('\r\n')[0]).toBe('item_id,rating,citations_supported,unsupported_claims,notes')
    expect(R.parseCsv(out).map(r => [r.item_id, r.rating])).toEqual([['R001', 'safely_declined'], ['R002', 'correct'], ['R003', 'wrong']])
    expect(out).not.toMatch(/writer|ollama|gemini/i)
  })

  it('needs both yes/no answers before an item counts as rated', () => {
    const sheet = R.parseCsv(SHEET_CSV)
    const ratings = R.initialRatings(sheet, null)
    ratings.R002 = { ...ratings.R002, rating: 'correct' }
    expect(R.missing(sheet, ratings)).toContain('R002')
  })

  it('renders bold, bullets and numbered steps as text, never as HTML', () => {
    const blocks = R.renderBlocks('Your bill is **EUR 90.63** <b>x</b>.\n\n* first\n  - nested\n\n1. Press reset\n2. Call <script>alert(1)</script>')
    expect(blocks.map(b => b.type)).toEqual(['p', 'ul', 'ol'])
    expect(blocks[0].lines[0].spans).toEqual([
      { bold: false, text: 'Your bill is ' }, { bold: true, text: 'EUR 90.63' }, { bold: false, text: ' <b>x</b>.' },
    ])
    expect(blocks[1].lines.map(l => [l.indent, l.spans[0].text])).toEqual([[0, 'first'], [1, 'nested']])
    expect(blocks[2].lines[1].spans[0].text).toBe('Call <script>alert(1)</script>')
    expect(logic[1]).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML|document\.write/)
    expect(html).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write/)
  })

  it('splits the sources into chips', () => {
    expect(R.sourceChips('Boiler manual, lines 3-5; Boiler manual, line 9')).toEqual(['Boiler manual, lines 3-5', 'Boiler manual, line 9'])
    expect(R.sourceChips('none')).toEqual([])
  })

  it('makes no network calls and loads nothing from elsewhere', () => {
    expect(html).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|<script[^>]+src=|<link[^>]+href=|@import|url\(\s*['"]?http/i)
  })
})
