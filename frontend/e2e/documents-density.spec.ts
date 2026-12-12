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
  const longTitle = 'Household receipt for the washing machine and dishwasher in the rented house';
  const titles = [
    longTitle,
    'Home insurance renewal 2027',
    'Example Energy electricity bill, December 2026',
    'Linkline Broadband bill, December 2026 Monthly Statement',
    'Tenancy agreement, 14 Oak Street',
  ];
  try {
    await page.setContent('<main style="font:40px Arial;padding:40px">Synthetic household receipt</main>');
    const buffer = await page.locator('main').screenshot();
    for (let i = 1; i <= 12; i++) {
      const upload = await request.post('/api/v1/documents', {
        headers, multipart: { title: titles[i - 1] ?? 'Household receipt ' + i, file: { name: i + '.png', mimeType: 'image/png', buffer } },
      });
      expect(upload.status()).toBe(201);
      ids.push((await upload.json()).id);
    }
    const filed = await request.post('/api/v1/documents/bulk/categorise', { headers, data: { document_ids: ids, category_id: id } });
    expect((await filed.json()).updated).toBe(12);

    for (const [width, height, minimum] of [[320, 700, 0], [390, 844, 4], [820, 1180, 10], [1024, 768, 9], [1366, 768, 8], [1920, 1080, 12]]) {
      const view = await browser.newPage({ viewport: { width, height }, hasTouch: width < 1024, reducedMotion: 'reduce' });
      await view.addInitScript(value => {
        localStorage.setItem('token', value);
        localStorage.setItem('docvault-onboarding-done', '1');
      }, token);
      let release!: () => void;
      const hold = new Promise<void>(resolve => { release = resolve; });
      if (width >= 768) await view.route(/\/api\/v1\/documents\?/, async route => {
        await hold;
        if (width !== 1024) return route.continue();
        // Reproduce the space taken by the star, longest type and inline retry in the proof.
        const response = await route.fetch();
        const data = await response.json();
        for (const doc of data.documents) {
          if (doc.id === ids[1]) doc.is_favourite = true;
          if (doc.id === ids[5]) doc.document_type = 'Sales Receipt';
          if (doc.id === ids[6]) doc.processing_status = 'failed';
        }
        await route.fulfill({ response, json: data });
      });
      await view.goto('/app/documents?folder=' + id);
      const placeholder = view.locator('main [role=status] > div.flex').first();
      const loadingTop = width >= 768 ? (await placeholder.boundingBox())!.y : 0;
      release();
      const rows = view.locator('main [draggable="true"]');
      await expect(rows).toHaveCount(12);
      await view.evaluate(async () => { await document.fonts.ready; });
      if (width >= 768) {
        expect(Math.round((await rows.first().boundingBox())!.y)).toBe(Math.round(loadingTop));
        const lines = await view.getByTitle(longTitle).locator('span').evaluate(span =>
          Math.round(span.getBoundingClientRect().height / parseFloat(getComputedStyle(span).lineHeight)));
        expect(lines).toBe(width < 1280 ? 2 : 1);
      }
      if (width === 1024) {
        await expect(view.getByRole('button', { name: 'Try again' })).toBeVisible();
        for (const title of titles.slice(1)) {
          // A clamped link still has its whole accessible name. Measure the required text itself.
          const fits = await view.getByTitle(title, { exact: true }).locator('span').evaluate((span, required) => {
            const range = document.createRange();
            range.setStart(span.firstChild!, 0);
            range.setEnd(span.firstChild!, required.length);
            const box = span.getBoundingClientRect();
            const rects = Array.from(range.getClientRects());
            return rects.length > 0 && rects.every(rect => rect.bottom <= box.bottom && rect.right <= box.right);
          }, title.replace(' Monthly Statement', ''));
          expect.soft(fits, title).toBe(true);
        }
        await expect(view.getByRole('textbox', { name: 'Search documents' })).toHaveAttribute('placeholder', 'Search documents');
      }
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
