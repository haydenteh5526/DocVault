// Feature: asking DocBot, with its reminder approval card (features/docbot-ask.md).
import { account, api, billLines, deleteDocument, evidence, expect, goInApp, signIn, skipOnboarding, test, textImage, uploadThroughPage, waitProcessed } from './support';

type Proposal = { reminder: { id: string } | null };

test('DocBot answers from a confirmed bill and its reminder card saves nothing until approved', async ({ page }) => {
  const proof = evidence(page, 'docbot-ask');
  await skipOnboarding(page);
  const image = await textImage(page, billLines());
  await signIn(page, account(2));

  const stamp = Date.now();
  const say = async (text: string) => {
    await page.getByPlaceholder('Message DocBot').fill(text);
    await page.getByRole('button', { name: 'Send message' }).click();
  };
  let id: string | undefined;
  let conversation: string | null = null;
  try {
    id = await uploadThroughPage(page, image, `verify-docbot-${stamp}.png`);
    await waitProcessed(page, id);
    const review = page.getByRole('region', { name: 'Bill review' });
    await review.getByRole('button', { name: 'Review and confirm' }).click({ timeout: 30_000 });
    await review.getByRole('button', { name: 'Check values' }).click();
    await review.getByRole('button', { name: 'Confirm and save' }).click();
    await expect(review).toContainText('Confirmed · revision 1');
    const title = ((await page.getByRole('heading', { name: new RegExp(`verify[- ]docbot[- ]${stamp}`, 'i') }).first().textContent()) ?? '').trim();
    expect(title).not.toBe('');

    await goInApp(page, '/app/ask');
    await say(`How much is ${title} and when is it due?`);
    const facts = page.getByRole('region', { name: 'Bill facts' });
    await expect(facts).toContainText('€123.47', { timeout: 30_000 });
    await expect(facts).toContainText('23 November 2026');
    await proof.shot('answer-with-bill-facts');

    await say("Remind me two days before it's due.");
    const card = page.getByRole('region', { name: 'Reminder proposal' });
    await expect(card).toContainText('not saved when proposed', { timeout: 30_000 });
    await expect(card).toContainText('Remind on 21 November 2026');
    await card.scrollIntoViewIfNeeded();
    await proof.shot('reminder-proposal-card');
    conversation = await page.evaluate(() => {
      const key = Object.keys(sessionStorage).find(k => k.startsWith('docbot-thread:'));
      return key ? sessionStorage.getItem(key) : null;
    });

    // The chat proposed; nothing was saved.
    const proposed = await api<{ reminder_proposals: Proposal[] }>(page, `/api/v1/documents/${id}`);
    expect(proposed.body.reminder_proposals.length).toBeGreaterThan(0);
    expect(proposed.body.reminder_proposals.every(p => p.reminder === null)).toBe(true);

    // Approval happens in the bill's own panel.
    await card.getByRole('button', { name: 'Open bill to see its status' }).click();
    const reminder = page.getByRole('region', { name: 'Reminder' });
    await expect(reminder.getByText('Approve this reminder', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(reminder.getByRole('group', { name: 'History' })).toContainText('Proposed by DocBot');
    await reminder.getByRole('button', { name: 'Approve and save' }).click();
    await expect(reminder.getByText('Saved · reminder for 21 November 2026', { exact: true })).toBeVisible();
    await reminder.scrollIntoViewIfNeeded();
    await proof.shot('approved-in-bill-panel');
    const approved = await api<{ reminder_proposals: Proposal[] }>(page, `/api/v1/documents/${id}`);
    proof.record('side-effects', {
      id, conversation,
      savedBeforeApproval: proposed.body.reminder_proposals.filter(p => p.reminder).length,
      savedAfterApproval: approved.body.reminder_proposals.filter(p => p.reminder).length,
    });
    expect(approved.body.reminder_proposals.filter(p => p.reminder)).toHaveLength(1);
  } finally {
    if (conversation) await api(page, `/api/v1/conversations/${conversation}`, { method: 'DELETE' });
    await deleteDocument(page, id);
  }
});
