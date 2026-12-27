// Feature: asking DocBot, with its reminder approval card (features/docbot-ask.md).
import { dublinDate } from '../../../../frontend/e2e/dublinDate';
import { account, api, billLines, deleteDocument, evidence, expect, goInApp, signIn, skipOnboarding, test, textImage, uploadThroughPage, waitProcessed } from './support';

type Proposal = { reminder: { id: string } | null };

test('DocBot answers from a confirmed bill and its reminder card saves nothing until approved there', async ({ page }) => {
  const proof = evidence(page, 'docbot-ask');
  await skipOnboarding(page);
  const due = dublinDate(20).text; // a chat reminder needs a bill that isn't overdue
  const remindOn = dublinDate(18).text;
  const image = await textImage(page, billLines(due));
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
    await expect(facts).toContainText(due);
    await proof.shot('answer-with-bill-facts');

    await say("Remind me two days before it's due.");
    const card = page.getByRole('region', { name: 'Reminder proposal' });
    await expect(card.getByText('Proposal 1 · not saved yet', { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(card.getByText(remindOn, { exact: true })).toBeVisible();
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

    // The owner approves on the card. It still says so after a reload, and the bill's own panel agrees.
    await card.getByRole('button', { name: 'Approve and save' }).click();
    const saved = card.getByText(`Saved · reminder for ${remindOn}`, { exact: true });
    await expect(saved).toBeVisible();
    await page.reload();
    await expect(saved).toBeVisible({ timeout: 30_000 });
    await expect(card.getByRole('button', { name: 'Approve and save' })).toHaveCount(0);
    await card.scrollIntoViewIfNeeded();
    await proof.shot('approved-on-card-after-reload');
    await card.getByRole('button', { name: 'Open bill' }).click();
    const reminder = page.getByRole('region', { name: 'Reminder', exact: true });
    await expect(reminder.getByText(`Saved · reminder for ${remindOn}`, { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(reminder.getByRole('group', { name: 'History' })).toContainText('Proposed by DocBot');
    await proof.shot('saved-in-bill-panel');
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
