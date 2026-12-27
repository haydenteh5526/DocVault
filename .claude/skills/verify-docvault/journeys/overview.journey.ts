// Feature: the Overview home at /app (features/overview.md).
import { account, api, billLines, deleteDocument, evidence, expect, signIn, skipOnboarding, test, textImage, waitProcessed } from './support';

type OverviewBody = {
  attention_count: number;
  attention: { kind: string; document_id: string; title: string; source: { line: number; text: string } | null }[];
  suggestions: { label: string; question: string }[];
};

test('Overview shows approval strips, confirms a bill via the return path, and hands a chip to DocBot', async ({ page }) => {
  const proof = evidence(page, 'overview');
  const phone = test.info().project.name === 'phone';
  await skipOnboarding(page);
  // Due in 20 days, so once confirmed it is the next bill and DocBot can suggest a question about it.
  const due = new Date(Date.now() + 20 * 86_400_000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const image = await textImage(page, billLines(due));
  await signIn(page, account(1));

  // Arrange one unconfirmed bill through the API so the Overview is populated.
  const stamp = `${test.info().project.name}-${Date.now()}`;
  const created = await page.evaluate(async ({ bytes, name }) => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), name);
    const response = await fetch('/api/v1/documents', {
      method: 'POST',
      body: form,
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}` },
    });
    return { status: response.status, body: await response.json() };
  }, { bytes: [...image], name: `verify-overview-${stamp}.png` });
  expect(created.status).toBe(201);
  const id = created.body.id as string;
  let conversationId: string | null = null;
  try {
    await waitProcessed(page, id);
    const title = ((await api<{ title: string }>(page, `/api/v1/documents/${id}`)).body.title ?? '').trim();
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await nav.getByRole('button', { name: 'Documents' }).click();
    await expect(page.getByRole('heading', { name: 'Documents', exact: true })).toBeVisible();
    await nav.getByRole('button', { name: 'Overview' }).click();
    await expect(page).toHaveURL(/\/app$/);

    await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
    await expect(page.getByText(/need(s)? your yes/i).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('Ask DocBot')).toBeVisible();

    const overviewBefore = await api<OverviewBody>(page, '/api/v1/overview');
    expect(overviewBefore.status).toBe(200);
    const item = overviewBefore.body.attention.find(a => a.document_id === id && a.kind === 'bill_unconfirmed');
    expect(item, 'unconfirmed bill item').toBeTruthy();

    const needsYes = page.getByRole('region', { name: 'Needs your yes' });
    const strip = needsYes.getByRole('listitem').filter({ hasText: title });
    await expect(strip).toBeVisible();
    if (item?.source) await expect(strip).toContainText(`L${item.source.line} ${item.source.text}`);
    await proof.shot('overview-populated');
    proof.record('overview-before', overviewBefore.body);

    // Open the bill from the strip, check focus and return path, confirm it, and return to Overview.
    await strip.getByRole('link', { name: 'Confirm bill' }).click();
    await expect(page).toHaveURL(new RegExp(`/app/documents/${id}\\?tab=info#bill-review-heading$`));
    await expect(page.locator('#bill-review-heading')).toBeFocused({ timeout: 15_000 });
    if (phone) {
      await expect(page.locator('header.phone-navbar').getByRole('button', { name: 'Back to Overview' })).toBeVisible();
      await expect(nav.getByRole('button', { name: 'Documents', exact: true })).toHaveAttribute('aria-current', 'page');
    } else {
      await expect(page.getByRole('main').getByRole('button', { name: 'Overview', exact: true })).toBeVisible();
    }
    await proof.shot('bill-from-overview');

    const review = page.getByRole('region', { name: 'Bill review' });
    await review.getByRole('button', { name: 'Review and confirm' }).click();
    await review.getByRole('button', { name: 'Check values' }).click();
    await review.getByRole('button', { name: 'Confirm and save' }).click();
    await expect(review).toContainText('Confirmed · revision 1');

    if (phone) {
      await page.locator('header.phone-navbar').getByRole('button', { name: 'Back to Overview' }).click();
    } else {
      await page.getByRole('main').getByRole('button', { name: 'Overview', exact: true }).click();
    }
    await expect(page).toHaveURL(/\/app$/);
    await expect(needsYes.getByRole('listitem').filter({ hasText: title })).toHaveCount(0, { timeout: 15_000 });
    await proof.shot('overview-after-confirm');

    const overviewAfter = await api<OverviewBody>(page, '/api/v1/overview');
    expect(overviewAfter.status).toBe(200);
    expect(overviewAfter.body.attention.some(a => a.document_id === id && a.kind === 'bill_unconfirmed')).toBe(false);
    proof.record('overview-after', overviewAfter.body);

    const { label, question: chip } = overviewAfter.body.suggestions[0];
    expect(chip).toBe(`When is ${title} due?`);
    await page.getByRole('group', { name: 'Suggestions' }).getByRole('button', { name: label, exact: true }).click();
    await expect(page).toHaveURL(/\/app\/ask$/);
    expect(new URL(page.url()).search).toBe('');
    await expect(page.getByText(chip, { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => page.evaluate(() => {
      const key = Object.keys(sessionStorage).find(k => k.startsWith('docbot-thread:'));
      return key ? sessionStorage.getItem(key) : null;
    }), { timeout: 30_000 }).not.toBeNull();
    conversationId = await page.evaluate(() => {
      const key = Object.keys(sessionStorage).find(k => k.startsWith('docbot-thread:'));
      return key ? sessionStorage.getItem(key) : null;
    });
    await proof.shot('chip-handoff-docbot');
    proof.record('handoff', { id, conversationId, question: chip });
  } finally {
    if (conversationId) await api(page, `/api/v1/conversations/${conversationId}`, { method: 'DELETE' });
    await deleteDocument(page, id);
  }
});
