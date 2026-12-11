// Feature: the Overview home at /app (features/overview.md).
import { account, api, billLines, deleteDocument, evidence, expect, signIn, skipOnboarding, test, textImage, waitProcessed } from './support';

test('Overview shows the greeting, LED pill, brief and command bar, and hands a chip to DocBot', async ({ page }) => {
  const proof = evidence(page, 'overview');
  await skipOnboarding(page);
  const image = await textImage(page, billLines());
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
    const nav = page.getByRole('navigation', { name: 'Main navigation' });
    await nav.getByRole('button', { name: 'Documents' }).click();
    await expect(page.getByRole('heading', { name: 'Documents', exact: true })).toBeVisible();
    await nav.getByRole('button', { name: 'Overview' }).click();
    await expect(page).toHaveURL(/\/app$/);

    await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
    await expect(page.getByText(/need(s)? your yes/i).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('Ask DocBot')).toBeVisible();
    await proof.shot('overview-populated');

    const overview = await api<Record<string, unknown>>(page, '/api/v1/overview');
    expect(overview.status).toBe(200);
    proof.record('overview', overview.body);

    const chip = 'When is my next bill due?';
    await page.getByRole('button', { name: chip, exact: true }).click();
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
