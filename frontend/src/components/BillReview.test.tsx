// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import '@testing-library/jest-dom/vitest'
import { render, screen, cleanup, within, fireEvent, act, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ApiError, type BillReview, type BillRevision } from '@/lib/api'
import { ReloadFailedError } from '@/lib/billConfirm'
import { BillReviewPanel } from './BillReview'

afterEach(cleanup)

const review: BillReview = {
  amount_due: { value: '123.47', sources: [{ line: 2, text: 'Total amount due: EUR 123.47' }] },
  due_date: { value: '2026-11-23', sources: [{ line: 4, text: 'Payment due date: 23 November 2026' }] },
  billing_period: {
    value: '2026-10-01/2026-10-31',
    sources: [{ line: 3, text: 'Billing period: 1 October 2026 to 31 October 2026' }],
  },
}

const changedReview: BillReview = {
  ...review,
  amount_due: { value: '130.00', sources: [{ line: 2, text: 'Total amount due: EUR 130.00' }] },
}

function confirmedRevision(revision: number, amount: string, evidence: BillReview = review): BillRevision {
  return {
    id: `rev-${revision}`,
    document_id: 'doc-1',
    revision_number: revision,
    amount_due: amount,
    due_date: '2026-11-23',
    billing_period_start: '2026-10-01',
    billing_period_end: '2026-10-31',
    evidence,
    created_at: '2026-11-11T10:00:00',
  }
}

const TRANSCRIPT_CHANGED_NOTICE = 'The transcript has changed since this was confirmed.'
const NO_CANDIDATES_NOTICE =
  'The current transcript no longer produces bill candidates. These are the values and evidence you confirmed.'

const region = () => screen.getByRole('region', { name: 'Bill review' })
const button = (name: string) => screen.getByRole('button', { name })

async function replace(label: string, value: string) {
  const input = screen.getByLabelText(label)
  await userEvent.clear(input)
  await userEvent.type(input, value)
}

function setDate(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

function panel(props: Partial<Parameters<typeof BillReviewPanel>[0]> = {}) {
  return (
    <BillReviewPanel
      documentId="doc-1"
      review={review}
      confirmed={null}
      onViewOriginal={() => {}}
      onConfirm={vi.fn().mockResolvedValue(undefined)}
      {...props}
    />
  )
}

describe('BillReviewPanel', () => {
  it('shows candidates with their OCR evidence', () => {
    const { container } = render(panel({ confirmed: null }))
    const bill = region()
    expect(bill).toHaveTextContent('€123.47')
    expect(bill).toHaveTextContent('23 November 2026')
    expect(bill).toHaveTextContent('1 October 2026 – 31 October 2026')
    expect(container.querySelectorAll('blockquote')).toHaveLength(3)
    expect(within(bill).getByText('Not confirmed yet')).toBeInTheDocument()
  })

  it("shows 'Check the original bill' for an unresolved field", () => {
    render(panel({ review: { ...review, due_date: { ...review.due_date, value: null } } }))
    expect(screen.getByText('Check the original bill')).toBeInTheDocument()
  })

  it('a correction is saved only after explicit confirmation', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    render(panel({ onConfirm }))
    await userEvent.click(button('Review and confirm'))
    expect(screen.getByLabelText('Amount due (€)')).toHaveValue('123.47')
    await replace('Amount due (€)', '125.00')
    await userEvent.click(button('Check values'))

    expect(screen.getByRole('heading', { name: 'Confirm these values' })).toBeInTheDocument()
    expect(region()).toHaveTextContent('€125.00')
    expect(screen.getByText('OCR read: €123.47')).toBeInTheDocument()
    expect(onConfirm).not.toHaveBeenCalled()

    await userEvent.click(button('Confirm and save'))
    expect(onConfirm).toHaveBeenCalledOnce()
    expect(onConfirm).toHaveBeenCalledWith({
      document_id: 'doc-1',
      amount_due: '125.00',
      due_date: '2026-11-23',
      billing_period_start: '2026-10-01',
      billing_period_end: '2026-10-31',
      reviewed: review,
      base_revision: 0,
    })
  })

  it('the save carries the evidence and revision captured when editing started', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    const { rerender } = render(panel({ confirmed: confirmedRevision(1, '125.00'), onConfirm }))
    await userEvent.click(button('Edit confirmed values'))
    rerender(panel({ review: changedReview, confirmed: confirmedRevision(2, '126.50', changedReview), onConfirm }))

    expect(region()).toHaveTextContent('Total amount due: EUR 123.47')
    expect(region()).not.toHaveTextContent('Total amount due: EUR 130.00')

    await userEvent.click(button('Check values'))
    await userEvent.click(button('Confirm and save'))
    expect(onConfirm).toHaveBeenCalledOnce()
    expect(onConfirm.mock.calls[0][0]).toMatchObject({ reviewed: review, base_revision: 1 })
  })

  it('names the bill the correction was started on, even if the page shows another by then', async () => {
    const onConfirm = vi.fn().mockRejectedValue(new ApiError(409, 'x', 'document_mismatch'))
    const { rerender } = render(panel({ onConfirm }))
    await userEvent.click(button('Review and confirm'))
    rerender(panel({ documentId: 'doc-2', onConfirm }))
    await userEvent.click(button('Check values'))
    await userEvent.click(button('Confirm and save'))
    expect(onConfirm.mock.calls[0][0]).toMatchObject({ document_id: 'doc-1' })
    expect(await screen.findByRole('alert')).toHaveTextContent('This correction was made on another bill. Nothing was saved.')
    expect(button('Review and confirm')).toBeVisible()
  })

  it('asks for a reload when the server expects something this page does not send', async () => {
    render(panel({ onConfirm: vi.fn().mockRejectedValue(new ApiError(422, 'x')) }))
    await userEvent.click(button('Review and confirm'))
    await userEvent.click(button('Check values'))
    await userEvent.click(button('Confirm and save'))
    expect(await screen.findByRole('alert')).toHaveTextContent('Reload the page, then confirm again.')
    expect(button('Confirm and save')).toBeEnabled()
  })

  it('an unreadable date must be decided by the owner', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    render(panel({ review: { ...review, due_date: { ...review.due_date, value: null } }, onConfirm }))
    await userEvent.click(button('Review and confirm'))
    expect(screen.getByLabelText('Due date')).toHaveValue('')

    await userEvent.click(button('Check values'))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter every date.')
    expect(onConfirm).not.toHaveBeenCalled()

    setDate('Due date', '2026-11-24')
    await userEvent.click(button('Check values'))
    expect(screen.getByRole('heading', { name: 'Confirm these values' })).toBeInTheDocument()
    expect(screen.getByText('OCR could not read this')).toBeInTheDocument()
  })

  it('malformed amounts and reversed periods are rejected', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    render(panel({ onConfirm }))
    await userEvent.click(button('Review and confirm'))

    await replace('Amount due (€)', '123.4')
    await userEvent.click(button('Check values'))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the amount as euros and cents, for example 123.47.')

    await replace('Amount due (€)', '١٢٣.٤٧')
    await userEvent.click(button('Check values'))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter the amount as euros and cents, for example 123.47.')

    await replace('Amount due (€)', '123.47')
    setDate('Billing period end', '2026-09-30')
    await userEvent.click(button('Check values'))
    expect(screen.getByRole('alert')).toHaveTextContent('The billing period must end on or after it starts.')
    expect(screen.queryByRole('heading', { name: 'Confirm these values' })).not.toBeInTheDocument()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it.each(['Due date', 'Billing period start', 'Billing period end'])('%s needs a year from 2000 to 2099', async label => {
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    render(panel({ onConfirm }))
    await userEvent.click(button('Review and confirm'))
    setDate('Billing period start', '2000-01-01')
    setDate('Billing period end', '2099-12-31')
    for (const year of ['0001', '0027', '1999', '2100', '10000']) {
      setDate(label, `${year}-01-10`)
      await userEvent.click(button('Check values'))
      expect(screen.getByRole('alert')).toHaveTextContent('Enter a full year, for example 2027.')
      expect(screen.queryByRole('heading', { name: 'Confirm these values' })).not.toBeInTheDocument()
    }
    for (const date of ['2000-01-01', '2099-12-31']) {
      setDate('Billing period start', '2000-01-01')
      setDate('Billing period end', '2099-12-31')
      setDate(label, date)
      await userEvent.click(button('Check values'))
      expect(screen.getByRole('heading', { name: 'Confirm these values' })).toBeInTheDocument()
      await userEvent.click(button('Back'))
    }
    expect(onConfirm).not.toHaveBeenCalled()
  })

  describe('a message about one field', () => {
    const fill = (values: Record<string, string>) => { for (const [label, value] of Object.entries(values)) fireEvent.change(screen.getByLabelText(label), { target: { value } }) }
    const good = { 'Amount due (€)': '45.00', 'Due date': '2027-01-10', 'Billing period start': '2026-12-01', 'Billing period end': '2026-12-31' }
    const labels = Object.keys(good)

    it.each([
      ['the amount', { 'Amount due (€)': '45' }, 'Amount due (€)', 'Enter the amount as euros and cents, for example 123.47.'],
      ['a missing due date', { 'Due date': '' }, 'Due date', 'Enter every date.'],
      ['a missing end', { 'Billing period end': '' }, 'Billing period end', 'Enter every date.'],
      ['a short due year', { 'Due date': '0027-01-10', 'Billing period end': '0026-12-31' }, 'Due date', 'Enter a full year, for example 2027.'],
      ['a short start year', { 'Billing period start': '0026-12-01', 'Billing period end': '0026-12-31' }, 'Billing period start', 'Enter a full year, for example 2027.'],
      ['a period that ends first', { 'Billing period end': '2026-11-30' }, 'Billing period end', 'The billing period must end on or after it starts.'],
    ])('sits under that field, is linked to it and moves focus there: %s', async (_, wrong, label, message) => {
      render(panel())
      await userEvent.click(button('Review and confirm'))
      fill({ ...good, ...wrong })
      await userEvent.click(button('Check values'))
      const field = screen.getByLabelText(label)
      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent(message)
      expect(field).toHaveFocus()
      expect(field.nextElementSibling).toBe(alert)
      expect(field).toHaveAccessibleDescription(message)
      for (const each of labels) {
        if (each === label) expect(screen.getByLabelText(each)).toBeInvalid()
        else expect(screen.getByLabelText(each)).not.toHaveAttribute('aria-invalid')
      }

      // Checking again without a change brings the owner back to the same field.
      button('Check values').focus()
      await userEvent.click(button('Check values'))
      expect(field).toHaveFocus()

      // The mark goes as soon as the field is corrected.
      fill({ [label]: good[label as keyof typeof good] })
      expect(field).not.toHaveAttribute('aria-invalid')
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('about the period goes when its start is corrected instead', async () => {
      render(panel())
      await userEvent.click(button('Review and confirm'))
      fill({ ...good, 'Billing period start': '2027-01-01' })
      await userEvent.click(button('Check values'))
      expect(screen.getByLabelText('Billing period end')).toBeInvalid()
      fill({ 'Billing period start': '2026-12-01' })
      expect(screen.queryByRole('alert')).toBeNull()
    })
  })

  it('a bill saved with a bad year keeps it on the page and asks for a full one before it is confirmed again', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    render(panel({ confirmed: { ...confirmedRevision(1, '123.47'), due_date: '0027-01-10' }, onConfirm }))
    await userEvent.click(button('Edit confirmed values'))
    expect(screen.getByLabelText('Due date')).toHaveValue('0027-01-10')
    await userEvent.click(button('Check values'))
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a full year, for example 2027.')
    setDate('Due date', '2027-01-10')
    await userEvent.click(button('Check values'))
    await userEvent.click(button('Confirm and save'))
    expect(onConfirm.mock.calls[0][0]).toMatchObject({ due_date: '2027-01-10', base_revision: 1 })
  })

  it('a confirmed revision reopens with its saved evidence', () => {
    const confirmed = confirmedRevision(2, '125.00')
    const { container, rerender } = render(panel({ confirmed }))
    expect(region()).toHaveTextContent('Confirmed · revision 2')
    expect(region()).toHaveTextContent('€125.00')
    expect(screen.getByText('Corrected from €123.47')).toBeInTheDocument()
    expect(container.querySelectorAll('blockquote')).toHaveLength(3)
    expect(region()).not.toHaveTextContent(TRANSCRIPT_CHANGED_NOTICE)
    expect(region()).not.toHaveTextContent(NO_CANDIDATES_NOTICE)

    rerender(panel({ review: changedReview, confirmed }))
    expect(region()).toHaveTextContent(TRANSCRIPT_CHANGED_NOTICE)
    const quotes = Array.from(container.querySelectorAll('blockquote')).map(quote => quote.textContent).join(' ')
    expect(quotes).toContain('Total amount due: EUR 123.47')
    expect(quotes).not.toContain('Total amount due: EUR 130.00')
  })

  it('a confirmed revision reopens when the transcript has no candidates', () => {
    const { container } = render(panel({ review: null, confirmed: confirmedRevision(2, '125.00') }))
    expect(region()).toHaveTextContent('Confirmed · revision 2')
    expect(region()).toHaveTextContent('€125.00')
    const quotes = Array.from(container.querySelectorAll('blockquote')).map(quote => quote.textContent)
    expect(quotes).toHaveLength(3)
    expect(quotes.join(' ')).toContain('Total amount due: EUR 123.47')
    expect(quotes.join(' ')).toContain('Payment due date: 23 November 2026')
    expect(quotes.join(' ')).toContain('Billing period: 1 October 2026 to 31 October 2026')
    expect(region()).toHaveTextContent(NO_CANDIDATES_NOTICE)
    expect(screen.queryByRole('button', { name: 'Edit confirmed values' })).not.toBeInTheDocument()
  })

  it('a changed transcript reloads the candidates and explains', async () => {
    let rerender: (ui: ReactNode) => void = () => {}
    const onConfirm = vi.fn(async () => {
      rerender(panel({ review: changedReview, onConfirm }))
      throw new ApiError(409, 'changed', 'transcript_changed')
    })
    ;({ rerender } = render(panel({ onConfirm })))
    await userEvent.click(button('Review and confirm'))
    await userEvent.click(button('Check values'))
    await userEvent.click(button('Confirm and save'))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The bill text changed while you were reviewing. Nothing was saved. The values below come from the updated text.',
    )
    expect(region()).toHaveTextContent('€130.00')
    expect(button('Review and confirm')).toBeInTheDocument()
    expect(screen.queryByLabelText('Amount due (€)')).not.toBeInTheDocument()
  })

  it('another saved confirmation reloads the confirmed bill and explains', async () => {
    let rerender: (ui: ReactNode) => void = () => {}
    const onConfirm = vi.fn(async () => {
      rerender(panel({ confirmed: confirmedRevision(1, '126.50'), onConfirm }))
      throw new ApiError(409, 'changed', 'revision_changed')
    })
    ;({ rerender } = render(panel({ onConfirm })))
    await userEvent.click(button('Review and confirm'))
    await userEvent.click(button('Check values'))
    await userEvent.click(button('Confirm and save'))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Another confirmation was saved while you were reviewing. Nothing was saved. The latest confirmed values are shown below.',
    )
    expect(region()).toHaveTextContent('Confirmed · revision 1')
    expect(region()).toHaveTextContent('€126.50')
  })

  describe('when the reload after a save fails', () => {
    const NOTICE =
      'Saved as revision 2. The latest version could not be loaded, so this page may be out of date.'

    async function saveWithFailedReload(onRefresh: () => Promise<void>) {
      const saved = confirmedRevision(2, '125.00')
      let rerender: (ui: ReactNode) => void = () => {}
      const onConfirm = vi.fn(async () => {
        // The saved revision is already in the cache, so the panel's props carry it.
        rerender(panel({ confirmed: saved, onConfirm, onRefresh }))
        throw new ReloadFailedError(saved)
      })
      ;({ rerender } = render(panel({ onConfirm, onRefresh })))
      await userEvent.click(button('Review and confirm'))
      await userEvent.click(button('Check values'))
      await userEvent.click(button('Confirm and save'))
    }

    it('shows the saved revision when the reload fails', async () => {
      const onRefresh = vi.fn().mockResolvedValue(undefined)
      await saveWithFailedReload(onRefresh)

      expect(await screen.findByRole('status')).toHaveTextContent(NOTICE)
      expect(region()).toHaveTextContent('Confirmed · revision 2')
      expect(screen.queryByText('Could not save. Try again.')).not.toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: 'Confirm these values' })).not.toBeInTheDocument()

      await userEvent.click(button('Load latest'))
      expect(onRefresh).toHaveBeenCalledOnce()
      await waitFor(() => expect(screen.queryByText(NOTICE, { exact: false })).not.toBeInTheDocument())
      expect(screen.queryByRole('button', { name: 'Load latest' })).not.toBeInTheDocument()
    })

    it('keeps the notice when Load latest fails too', async () => {
      const onRefresh = vi.fn().mockRejectedValue(new Error('down'))
      await saveWithFailedReload(onRefresh)
      await userEvent.click(await screen.findByRole('button', { name: 'Load latest' }))

      expect(await screen.findByRole('status')).toHaveTextContent(NOTICE)
      expect(button('Load latest')).toBeEnabled()
    })
  })

  it('other save errors keep the draft', async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error('network'))
    render(panel({ onConfirm }))
    await userEvent.click(button('Review and confirm'))
    await replace('Amount due (€)', '125.00')
    await userEvent.click(button('Check values'))
    await userEvent.click(button('Confirm and save'))

    expect(await screen.findByText('Could not save. Try again.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Confirm these values' })).toBeInTheDocument()
    expect(region()).toHaveTextContent('€125.00')
  })

  it('cancel leaves nothing saved', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined)
    render(panel({ onConfirm }))
    await userEvent.click(button('Review and confirm'))
    await replace('Amount due (€)', '999.99')
    await userEvent.click(button('Cancel'))

    expect(region()).toHaveTextContent('€123.47')
    expect(region()).not.toHaveTextContent('999.99')
    expect(button('Review and confirm')).toBeInTheDocument()
    expect(onConfirm).not.toHaveBeenCalled()
  })

  it('a confirmed revision reopens during reprocessing with its saved evidence', () => {
    const { container } = render(panel({ review: null, confirmed: confirmedRevision(2, '125.00'), processing: true }))
    expect(region()).toHaveTextContent('Confirmed · revision 2')
    expect(container.querySelectorAll('blockquote')).toHaveLength(3)
    expect(region()).toHaveTextContent(
      'This document is being reprocessed. These are the values and evidence you confirmed.',
    )
    expect(region()).not.toHaveTextContent(NO_CANDIDATES_NOTICE)
    expect(screen.queryByRole('button', { name: 'Edit confirmed values' })).not.toBeInTheDocument()
  })

  it('shows the confirmation date in Irish time', () => {
    render(panel({ confirmed: { ...confirmedRevision(2, '125.00'), created_at: '2026-11-11T23:30:00' } }))
    expect(region()).toHaveTextContent('Confirmed · revision 2 · 11 November 2026')
  })

  it('shows a summer confirmation on the Irish date, not the UTC one', () => {
    render(panel({ confirmed: { ...confirmedRevision(2, '125.00'), created_at: '2026-06-30T23:30:00' } }))
    expect(region()).toHaveTextContent('Confirmed · revision 2 · 1 July 2026')
  })

  it('offers to edit a confirmed revision whose evidence matches the transcript', () => {
    render(panel({ confirmed: confirmedRevision(2, '125.00') }))
    expect(button('Edit confirmed values')).toBeInTheDocument()
  })

  it('a document that no longer produces a bill review explains that nothing was saved', async () => {
    const onConfirm = vi.fn().mockRejectedValue(new ApiError(409, 'gone', 'no_bill_review'))
    render(panel({ onConfirm }))
    await userEvent.click(button('Review and confirm'))
    await userEvent.click(button('Check values'))
    await userEvent.click(button('Confirm and save'))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This document no longer produces a bill review. Nothing was saved.',
    )
  })

  it('a conflict without a reason code uses the general message', async () => {
    const onConfirm = vi.fn().mockRejectedValue(new ApiError(409, 'changed'))
    render(panel({ onConfirm }))
    await userEvent.click(button('Review and confirm'))
    await userEvent.click(button('Check values'))
    await userEvent.click(button('Confirm and save'))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This bill changed while you were reviewing. Nothing was saved. The latest version is shown below.',
    )
    expect(button('Review and confirm')).toBeInTheDocument()
  })

  it('disables Confirm and save while the save is pending', async () => {
    let finish: () => void = () => {}
    const onConfirm = vi.fn(() => new Promise<void>(resolve => { finish = resolve }))
    render(panel({ onConfirm }))
    await userEvent.click(button('Review and confirm'))
    await userEvent.click(button('Check values'))
    await userEvent.click(button('Confirm and save'))

    expect(button('Confirm and save')).toBeDisabled()
    expect(onConfirm).toHaveBeenCalledOnce()
    await act(async () => finish())
  })
})

describe('BillReviewPanel source ties', () => {
  it('shows each value beside its source line, as a source tie with one blockquote', () => {
    const view = render(panel({ confirmed: null }))
    const ties = view.container.querySelectorAll('.source-tie')
    expect(ties).toHaveLength(3)
    ties.forEach(tie => expect(within(tie as HTMLElement).getAllByRole('blockquote')).toHaveLength(1))
    expect(view.container.querySelectorAll('blockquote')).toHaveLength(3)
  })

  it('keeps every competing reading inside the value’s own tie', () => {
    const competing: BillReview = {
      ...review,
      amount_due: {
        value: null,
        sources: [{ line: 2, text: 'Total amount due: EUR 123.47' }, { line: 9, text: 'Total amount due: EUR 125.00' }],
      },
    }
    const view = render(panel({ review: competing, confirmed: null }))
    const ties = view.container.querySelectorAll('.source-tie')
    expect(ties).toHaveLength(3)
    expect(within(ties[0] as HTMLElement).getAllByRole('blockquote')).toHaveLength(2)
    expect(ties[0]).toHaveTextContent('Check the original bill')
  })

  it('shows a correction on the confirmed value’s tie', () => {
    const view = render(panel({ review, confirmed: confirmedRevision(1, '125.00') }))
    const ties = view.container.querySelectorAll('.source-tie')
    expect(ties).toHaveLength(3)
    expect(ties[0]).toHaveTextContent('€125.00')
    expect(ties[0]).toHaveTextContent('Corrected from €123.47')
  })
})

describe('the compare step markup', () => {
  it('keeps every term and description inside a description list', async () => {
    const { container } = render(panel({ confirmed: null }))
    await userEvent.click(button('Review and confirm'))
    await userEvent.click(button('Check values'))
    expect(await screen.findByText('Confirm these values')).toBeInTheDocument()
    const items = container.querySelectorAll('dt, dd')
    expect(items.length).toBeGreaterThan(0)
    items.forEach(item => expect(item.closest('dl')).not.toBeNull())
  })
})
