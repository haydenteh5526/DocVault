// Feature: bill reminder approval (features/bill-reminder.md).
import { account, api, billLines, deleteDocument, evidence, expect, signIn, skipOnboarding, test, textImage, uploadThroughPage, waitProcessed } from './support';

type Proposal = { id: string; proposal_number: number; reminder: { id: string } | null };

test('a reminder is saved only after the owner approves the exact proposal', async ({ page }) => {
  const proof = evidence(page, 'bill-reminder');
  await skipOnboarding(page);
  const image = await textImage(page, billLines());
  await signIn(page, account(1));

  let id: string | undefined;
  try {
    id = await uploadThroughPage(page, image, `verify-reminder-${test.info().project.name}-${Date.now()}.png`);
    await waitProcessed(page, id);
    const review = page.getByRole('region', { name: 'Bill review' });
    await review.getByRole('button', { name: 'Review and confirm' }).click({ timeout: 30_000 });
    await review.getByRole('button', { name: 'Check values' }).click();
    await review.getByRole('button', { name: 'Confirm and save' }).click();
    await expect(review).toContainText('Confirmed · revision 1');

    const reminder = page.getByRole('region', { name: 'Reminder' });
    await expect(reminder.getByText('No reminder yet', { exact: true })).toBeVisible();
    await reminder.getByLabel('Days before the due date').fill('2');
    await reminder.getByRole('button', { name: 'Propose reminder' }).click();
    await expect(reminder.getByText('Approve this reminder', { exact: true })).toBeVisible();
    await expect(reminder.getByText('€123.47 (revision 1)', { exact: true })).toBeVisible();
    await expect(reminder.getByText('21 November 2026', { exact: true })).toBeVisible();
    await reminder.scrollIntoViewIfNeeded();
    await proof.shot('proposal-awaiting-approval');

    // Nothing is saved before approval.
    const before = await api<{ reminder_proposals: Proposal[] }>(page, `/api/v1/documents/${id}`);
    expect(before.body.reminder_proposals.map(p => p.reminder)).toEqual([null]);

    await reminder.getByRole('button', { name: 'Approve and save' }).click();
    await expect(reminder.getByText('Saved · reminder for 21 November 2026', { exact: true })).toBeVisible();
    await page.reload();
    await expect(reminder.getByText('Saved · reminder for 21 November 2026', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(reminder.getByRole('group', { name: 'History' })).toContainText('Proposed by you');
    await reminder.scrollIntoViewIfNeeded();
    await proof.shot('reminder-saved-after-reload');

    const after = await api<{ reminder_proposals: Proposal[] }>(page, `/api/v1/documents/${id}`);
    expect(after.body.reminder_proposals).toHaveLength(1);
    expect(after.body.reminder_proposals[0].reminder).not.toBeNull();
    proof.record('side-effects', {
      id,
      before: before.body.reminder_proposals.map(p => ({ number: p.proposal_number, saved: p.reminder !== null })),
      after: after.body.reminder_proposals.map(p => ({ number: p.proposal_number, saved: p.reminder !== null })),
    });
  } finally {
    await deleteDocument(page, id);
  }
});
