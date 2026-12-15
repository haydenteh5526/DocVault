import { test, expect, type Page } from '@playwright/test';
import { submitSignIn } from './signInSubmit';

const politeRegion = (page: Page) => page.locator('div.sr-only[role="status"][aria-live="polite"]');
const assertiveRegion = (page: Page) => page.locator('div.sr-only[role="alert"][aria-live="assertive"]');

/** Sign in, add a document, type a new title for it in the Documents list and press Enter. Deletes it afterwards. */
async function renameTo(page: Page, newTitle: string, check: () => Promise<void>) {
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

    for (const region of [politeRegion(page), assertiveRegion(page)]) {
      await expect(region).toBeAttached();
      await expect(region).toBeEmpty();
    }
    await page.getByRole('button', { name: `Actions for ${title}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Rename', exact: true }).click();
    const field = page.locator(`input[id="rename-${id}"]`);
    await expect(field).toBeFocused();
    await field.fill(newTitle);
    await field.press('Enter');
    await check();
  } finally {
    await page.request.delete(url, { headers });
  }
}

test('a toast is announced: renaming a document fills the polite toast region', async ({ page }) => {
  await renameTo(page, 'Toast announcement check', async () => {
    await expect(politeRegion(page)).toHaveText('Document renamed');
    await expect(assertiveRegion(page)).toBeEmpty();
    await expect(page.locator('.toast-stack')).toContainText('Document renamed');
  });
});

test('an error toast is announced: a blank title fills the assertive toast region', async ({ page }) => {
  await renameTo(page, '', async () => {
    await expect(assertiveRegion(page)).toHaveText('Title cannot be blank.');
    await expect(politeRegion(page)).toBeEmpty();
    await expect(page.locator('.toast-stack')).toContainText('Title cannot be blank.');
  });
});
