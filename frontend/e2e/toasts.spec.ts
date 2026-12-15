import { test, expect } from '@playwright/test';
import { submitSignIn } from './signInSubmit';

test('a toast is announced: renaming a document fills the polite toast region', async ({ page }) => {
  const { E2E_EMAIL: email, E2E_PASSWORD: password } = process.env;
  test.skip(!email || !password, 'CI seed credentials are required for this integration test');
  await page.addInitScript(() => localStorage.setItem('docvault-onboarding-done', '1'));
  await page.goto('/login');
  await page.getByPlaceholder('name@example.com').fill(email!);
  await page.getByRole('button', { name: /Continue with Email/i }).click();
  await page.getByPlaceholder('Password').fill(password!);
  await submitSignIn(page);
  await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible({ timeout: 10_000 });

  const headers = { Authorization: `Bearer ${await page.evaluate(() => localStorage.getItem('token'))}` };
  // The worker cannot read this file, so nothing changes its title while the test renames it.
  const upload = await page.request.post('/api/v1/documents', {
    headers,
    multipart: { file: { name: `toast-${Date.now()}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n' + 'x'.repeat(4096)) } },
  });
  expect(upload.status()).toBe(201);
  const { id } = await upload.json();
  const url = `/api/v1/documents/${id}`;
  const read = async () => (await page.request.get(url, { headers })).json();
  try {
    await expect.poll(async () => (await read()).processing_status, { timeout: 10_000 }).toBe('failed');
    const { title } = await read();
    await page.getByRole('button', { name: 'Documents', exact: true }).click();

    const polite = page.locator('div.sr-only[role="status"][aria-live="polite"]');
    const assertive = page.locator('div.sr-only[role="alert"][aria-live="assertive"]');
    await expect(polite).toBeAttached();
    await expect(polite).toBeEmpty();
    await page.getByRole('button', { name: `Actions for ${title}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
    const field = page.locator(`input[id="rename-${id}"]`);
    await expect(field).toBeFocused();
    await field.fill('Toast announcement check');
    await field.press('Enter');

    await expect(polite).toHaveText('Document renamed');
    await expect(assertive).toBeEmpty();
    await expect(page.locator('.toast-stack')).toContainText('Document renamed');
  } finally {
    await page.request.delete(url, { headers });
  }
});
