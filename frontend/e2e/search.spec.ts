import { test, expect } from '@playwright/test';
import { submitSignIn } from './signInSubmit';

// The real app in a real browser, with the search answer planted: a file's text must never run or become markup.
test('the quick search box shows HTML from a file as text, and Enter opens the first document', async ({ page }) => {
  const email = process.env.E2E_EMAIL;
  const password = process.env.E2E_PASSWORD;
  test.skip(!email || !password, 'CI seed credentials are required for this integration test');
  test.setTimeout(120_000);

  const planted = '<b>kettle</b> <img src=x onerror="window.planted=1"> <svg/onload=window.planted=1>';
  const id = '00000000-0000-4000-8000-000000000001';
  await page.addInitScript(() => localStorage.setItem('docvault-onboarding-done', '1'));
  await page.route('**/api/v1/search?**', route => route.fulfill({
    json: { results: [{ document_id: id, document_title: 'Planted notes', chunk_text: planted, similarity: 1 }] },
  }));

  await page.goto('/login');
  await page.getByPlaceholder('name@example.com').fill(email!);
  await page.getByRole('button', { name: /Continue with Email/i }).click();
  await page.getByPlaceholder('Password').fill(password!);
  await submitSignIn(page);
  await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible({ timeout: 15_000 });

  await page.keyboard.press('Control+k');
  const box = page.getByRole('dialog', { name: 'Command palette' });
  await box.getByRole('combobox').fill('kettle');
  const option = box.getByRole('option', { name: /Planted notes/ });
  await expect(option).toHaveAttribute('aria-selected', 'true');
  await expect(option).toContainText('<img src=x onerror="window.planted=1">');
  await expect(option.locator('b')).toHaveText('kettle');
  await expect(option.locator('img')).toHaveCount(0);
  await page.waitForTimeout(300); // long enough for a failed image to report its error
  expect(await page.evaluate(() => 'planted' in window)).toBe(false);

  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/app/documents/${id}$`));
});
