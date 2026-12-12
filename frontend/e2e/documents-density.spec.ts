import { test, expect } from '@playwright/test';
import { submitSignIn } from './signInSubmit';

test('twelve documents fit and both toolbar panels stay on screen', async ({ browser, page, request }) => {
  test.setTimeout(90_000);
  await page.goto('/login');
  await page.getByPlaceholder('name@example.com').fill(process.env.E2E_EMAIL!);
  await page.getByRole('button', { name: /Continue with Email/i }).click();
  await page.getByPlaceholder('Password').fill(process.env.E2E_PASSWORD!);
  const login = await submitSignIn(page);
  expect(login.ok()).toBeTruthy();
  const token = (await login.json()).access_token;
  const headers = { Authorization: `Bearer ${token}` };

  // A folder isolates these twelve rows from other scenarios using the same account.
  const folder = await request.post('/api/v1/categories', { headers, data: { name: 'Density ' + Date.now() } });
  expect(folder.ok()).toBeTruthy();
  const { id } = await folder.json();
  const ids: string[] = [];
  try {
    await page.setContent('<main style="font:40px Arial;padding:40px">Synthetic household receipt</main>');
    const buffer = await page.locator('main').screenshot();
    for (let i = 1; i <= 12; i++) {
      const upload = await request.post('/api/v1/documents', {
        headers, multipart: { title: 'Household receipt ' + i, file: { name: i + '.png', mimeType: 'image/png', buffer } },
      });
      expect(upload.status()).toBe(201);
      ids.push((await upload.json()).id);
    }
    const filed = await request.post('/api/v1/documents/bulk/categorise', { headers, data: { document_ids: ids, category_id: id } });
    expect((await filed.json()).updated).toBe(12);

    for (const [width, height, minimum] of [[320, 700, 0], [390, 844, 4], [820, 1180, 10], [1366, 768, 8], [1920, 1080, 12]]) {
      const view = await browser.newPage({ viewport: { width, height }, hasTouch: width < 1024, reducedMotion: 'reduce' });
      await view.addInitScript(value => {
        localStorage.setItem('token', value);
        localStorage.setItem('docvault-onboarding-done', '1');
      }, token);
      await view.goto('/app/documents?folder=' + id);
      const rows = view.locator('main [draggable="true"]');
      await expect(rows).toHaveCount(12);
      await view.evaluate(async () => { await document.fonts.ready; });
      if (width === 820) {
        const targets = await rows.first().evaluate(row => {
          const box = row.querySelector('input')!;
          return [box.closest('label') ?? box, row.querySelector('a')!, row.querySelector('button')!]
            .map(el => Math.min(el.getBoundingClientRect().width, el.getBoundingClientRect().height));
        });
        expect(Math.min(...targets), 'touch targets in a table row').toBeGreaterThanOrEqual(44);
      }
      const bottom = width < 1024 ? (await view.locator('.phone-tabbar').boundingBox())!.y : height;
      const visible = await rows.evaluateAll((elements, limit) => elements.filter(el => {
        const rect = el.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= limit;
      }).length, bottom);
      expect(visible, width + 'px whole rows').toBeGreaterThanOrEqual(minimum);
      const overflow = () => view.evaluate(() => Math.max(document.documentElement.scrollWidth - innerWidth,
        ...[...document.querySelectorAll('main, main .overflow-y-auto')].map(el => el.scrollWidth - el.clientWidth)));
      expect(await overflow(), width + 'px list').toBeLessThanOrEqual(0);
      for (const name of ['Folders', 'List options']) {
        const toggle = view.getByText(name, { exact: true });
        await toggle.click();
        const panel = view.locator('main details[open] > div');
        await expect(panel).toBeVisible();
        const box = (await panel.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, width + 'px ' + name).toBeLessThanOrEqual(width);
        if (width < 768) {
          const toolbar = (await view.getByRole('textbox', { name: 'Search documents' }).boundingBox())!;
          expect(box.x).toBe(toolbar.x);
          expect(box.width).toBe(toolbar.width);
        }
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height, width + 'px ' + name).toBeLessThanOrEqual(bottom);
        expect(box.height).toBeLessThanOrEqual(Math.min(320, height * 0.6));
        expect(await overflow()).toBeLessThanOrEqual(0);
        await toggle.click();
      }
      await view.close();
    }
  } finally {
    if (ids.length) await request.post('/api/v1/documents/bulk/delete', { headers, data: { document_ids: ids } });
    await request.delete('/api/v1/categories/' + id, { headers });
  }
});
