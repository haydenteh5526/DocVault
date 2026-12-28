// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { fireEvent, render, screen, cleanup, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { endSession } from '@/lib/session'
import { useConfirm, useTextPrompt } from './ConfirmDialog'

const QUESTION = "Delete this conversation? This can't be undone."

function mediaAt(width: number) {
  window.matchMedia = vi.fn((query: string) => {
    const min = /min-width:\s*(\d+)(px|rem)/.exec(query)
    const wide = min ? width >= Number(min[1]) * (min[2] === 'rem' ? 16 : 1) : false
    return { matches: query.startsWith('not all and') ? !wide : wide, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }
  }) as unknown as typeof window.matchMedia
}

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentNode } })
})
afterEach(() => { cleanup(); window.history.replaceState(null, '') })

function ConfirmHarness() {
  const [confirm, dialog] = useConfirm()
  const [answer, setAnswer] = useState('none')
  return <>
    <button onClick={() => void confirm(QUESTION, 'Delete').then(yes => setAnswer(String(yes)))}>Delete chat</button>
    <p>Answer: {answer}</p>
    {dialog}
  </>
}

function RenameHarness() {
  const [ask, dialog] = useTextPrompt()
  const [answer, setAnswer] = useState('none')
  return <>
    <button onClick={() => void ask({ title: 'Rename conversation', label: 'Conversation title', value: 'Bills', submitLabel: 'Save' }).then(v => setAnswer(String(v)))}>Rename chat</button>
    <p>Answer: {answer}</p>
    {dialog}
  </>
}

describe("the app's own confirmation (plan PR 7, Revision 5)", () => {
  it('asks on desktop in a small dialog with that exact question; Cancel answers no', async () => {
    mediaAt(1366)
    const user = userEvent.setup()
    render(<ConfirmHarness/>)
    await user.click(screen.getByRole('button', { name: 'Delete chat' }))
    const dialog = screen.getByRole('alertdialog', { name: QUESTION })
    expect(dialog).not.toHaveClass('phone-sheet')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('Answer: false')).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('answers yes on desktop when Delete is chosen, and Delete is destructive', async () => {
    mediaAt(1366)
    const user = userEvent.setup()
    render(<ConfirmHarness/>)
    await user.click(screen.getByRole('button', { name: 'Delete chat' }))
    const remove = within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' })
    expect(remove.className).toMatch(/destructive/)
    await user.click(remove)
    expect(await screen.findByText('Answer: true')).toBeInTheDocument()
  })

  it.each([1366, 390])('breaks a long name without spaces at %i px', async width => {
    mediaAt(width)
    const user = userEvent.setup()
    render(<ConfirmHarness/>)
    await user.click(screen.getByRole('button', { name: 'Delete chat' }))
    const box = screen.getByRole(width === 390 ? 'dialog' : 'alertdialog')
    expect(within(box).getByText(QUESTION)).toHaveClass('[overflow-wrap:anywhere]')
  })

  it('asks on a phone in an action sheet with a destructive Delete and Cancel', async () => {
    mediaAt(390)
    const user = userEvent.setup()
    render(<ConfirmHarness/>)
    await user.click(screen.getByRole('button', { name: 'Delete chat' }))
    const sheet = screen.getByRole('dialog', { name: QUESTION })
    expect(sheet).toHaveClass('phone-sheet')
    expect(within(sheet).getAllByRole('button').map(b => b.textContent)).toEqual(['Delete', 'Cancel'])
    expect(within(sheet).getByRole('button', { name: 'Delete' })).toHaveClass('text-destructive')
    await user.click(within(sheet).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Answer: true')).toBeInTheDocument()
  })

  it('answers no on a phone when the sheet is dismissed', async () => {
    mediaAt(390)
    const user = userEvent.setup()
    render(<ConfirmHarness/>)
    await user.click(screen.getByRole('button', { name: 'Delete chat' }))
    await user.keyboard('{Escape}')
    expect(await screen.findByText('Answer: false')).toBeInTheDocument()
  })
})

describe('Rename with a text field instead of window.prompt (plan PR 7, Revision 5)', () => {
  it('asks on desktop in a dialog with the current title, and answers the trimmed new one', async () => {
    mediaAt(1366)
    const user = userEvent.setup()
    render(<RenameHarness/>)
    await user.click(screen.getByRole('button', { name: 'Rename chat' }))
    const dialog = screen.getByRole('dialog', { name: 'Rename conversation' })
    const field = within(dialog).getByRole('textbox', { name: 'Conversation title' })
    expect(field).toHaveValue('Bills')
    expect(field).toHaveAttribute('maxlength', '255')
    await user.clear(field)
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled()
    await user.type(field, '  Bills this month  {Enter}')
    expect(await screen.findByText('Answer: Bills this month')).toBeInTheDocument()
  })

  it('answers nothing on Cancel', async () => {
    mediaAt(1366)
    const user = userEvent.setup()
    render(<RenameHarness/>)
    await user.click(screen.getByRole('button', { name: 'Rename chat' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('Answer: null')).toBeInTheDocument()
  })

  it('asks on a phone in a sheet that fits its content', async () => {
    mediaAt(390)
    const user = userEvent.setup()
    render(<RenameHarness/>)
    await user.click(screen.getByRole('button', { name: 'Rename chat' }))
    const sheet = screen.getByRole('dialog', { name: 'Rename conversation' })
    expect(sheet).toHaveClass('phone-sheet', 'phone-sheet-fit')
    await waitFor(() => expect(within(sheet).getByRole('textbox', { name: 'Conversation title' })).toHaveFocus())
    await user.click(within(sheet).getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Answer: Bills')).toBeInTheDocument()
  })
})

describe.each([1366, 390])('a question whose session ends (%i px)', width => {
  const token = `h.${btoa(JSON.stringify({ sub: 'a1' }))}.s`
  // The same person signing in again, which only the session can tell apart.
  const signInAgain = () => { endSession(); localStorage.removeItem('token'); localStorage.setItem('token', token) }
  beforeEach(() => { mediaAt(width); localStorage.setItem('token', token) })
  afterEach(() => localStorage.clear())
  const phone = width === 390

  it('answers no to Delete', async () => {
    render(<ConfirmHarness/>)
    await userEvent.click(screen.getByRole('button', { name: 'Delete chat' }))
    signInAgain()
    await userEvent.click(within(screen.getByRole(phone ? 'dialog' : 'alertdialog')).getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('Answer: false')).toBeInTheDocument()
  })

  it('answers nothing to Save', async () => {
    render(<RenameHarness/>)
    await userEvent.click(screen.getByRole('button', { name: 'Rename chat' }))
    signInAgain()
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Answer: null')).toBeInTheDocument()
  })

  // On desktop the answer is given at once, so there is no wait for the session to end in.
  if (phone) it('answers no and nothing when it ends while the sheet is closing', async () => {
    render(<><ConfirmHarness/><RenameHarness/></>)
    await userEvent.click(screen.getByRole('button', { name: 'Delete chat' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }))
    expect(screen.getAllByText('Answer: none')).toHaveLength(2)
    signInAgain()
    expect(await screen.findByText('Answer: false')).toBeInTheDocument()
    cleanup()

    render(<RenameHarness/>)
    await userEvent.click(screen.getByRole('button', { name: 'Rename chat' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Answer: none')).toBeInTheDocument()
    signInAgain()
    expect(await screen.findByText('Answer: null')).toBeInTheDocument()
  })
})
