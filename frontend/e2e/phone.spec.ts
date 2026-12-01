import { test, expect, devices, type Page, type APIRequestContext } from '@playwright/test';

// The iOS-style phone layout (plan PR 7): one design for every phone, chosen by width only.
// Runs at 390×844 and again as Playwright's Pixel 7 (Android user agent, 412×915).
// Needs a disposable stack and a verified synthetic account (E2E_EMAIL, E2E_PASSWORD).

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const { defaultBrowserType, ...pixel7 } = devices['Pixel 7'];
const phones = [
  { name: '390×844', use: { viewport: { width: 390, height: 844 } } },
  { name: 'Pixel 7', use: pixel7 },
];

let token = '';

async function signInOnce(request: APIRequestContext) {
  if (token) return;
  const response = await request.post('/api/v1/auth/login', { data: { email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD } });
  expect(response.status(), 'sign-in').toBe(200);
  token = (await response.json()).access_token;
}

/** Enough documents for the Documents list to scroll, so its large title can collapse. */
async function ensureDocuments(request: APIRequestContext, count = 10) {
  const headers = { Authorization: `Bearer ${token}` };
  const listed = await (await request.get('/api/v1/documents?limit=50', { headers })).json();
  // A 1×1 PNG: the list only needs rows, not readable pages.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
  for (let i = listed.total ?? 0; i < count; i++) {
    const created = await request.post('/api/v1/documents', { headers, multipart: { file: { name: `phone-${i + 1}.png`, mimeType: 'image/png', buffer: png } } });
    expect(created.status()).toBe(201);
  }
}

async function open(page: Page, path: string) {
  await page.addInitScript(value => {
    localStorage.setItem('token', value);
    localStorage.setItem('docvault-onboarding-done', '1');
  }, token);
  await page.goto(path);
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  await signInOnce(request);
  await ensureDocuments(request);
});

for (const phone of phones) {
  test.describe(`phone layout, ${phone.name}`, () => {
    test.use(phone.use);

    test('the tab bar sits at the bottom with no sideways scroll at 320, 360 and 390 px', async ({ page }) => {
      await open(page, '/app/documents');
      const tabBar = page.getByRole('navigation', { name: 'Main navigation' });
      await expect(tabBar.getByRole('button', { name: 'Documents' })).toHaveAttribute('aria-current', 'page');
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 800 });
        const box = (await tabBar.boundingBox())!;
        expect(Math.round(box.y + box.height), `tab bar bottom at ${width}`).toBe(800);
        expect(box.width).toBe(width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `scroll width at ${width}`).toBeLessThanOrEqual(width);
      }
    });

    test('every control in the bars and the account sheet is at least 44×44 px', async ({ page }) => {
      await open(page, '/app/documents');
      await expect(page.locator('h1[data-large-title]')).toHaveText('Documents');
      await page.getByRole('button', { name: /^Account/ }).click();
      const sheet = page.getByRole('dialog', { name: 'Account' });
      await expect(sheet).toBeVisible();
      await page.waitForTimeout(400);
      const small = await page.evaluate(() => [...document.querySelectorAll('header.ios-navbar button, nav.ios-tabbar button, [role="dialog"] button')]
        .map(el => ({ name: el.getAttribute('aria-label') || el.textContent, box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width < 44 || box.height < 44)
        .map(({ name, box }) => `${name} ${Math.round(box.width)}×${Math.round(box.height)}`));
      expect(small).toEqual([]);
    });

    test('the account sheet opens and Log out is reachable', async ({ page }) => {
      await open(page, '/app/documents');
      await page.getByRole('button', { name: /^Account/ }).click();
      const sheet = page.getByRole('dialog', { name: 'Account' });
      await expect(sheet.getByRole('button', { name: 'Log out' })).toBeInViewport();
      await expect(sheet.getByRole('button', { name: 'Log out' })).toBeEnabled();
      for (const name of ['Profile', 'Search', 'Warranties', 'Settings', 'Theme']) await expect(sheet.getByRole('button', { name })).toBeVisible();
    });

    test("the browser's back closes an open sheet before it leaves the page", async ({ page }) => {
      await open(page, '/app/upload');
      await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Documents' }).click();
      await expect(page).toHaveURL(/\/app\/documents$/);
      await page.getByRole('button', { name: /^Account/ }).click();
      await expect(page.getByRole('dialog', { name: 'Account' })).toBeVisible();
      await page.goBack();
      await expect(page.getByRole('dialog', { name: 'Account' })).toBeHidden();
      await expect(page).toHaveURL(/\/app\/documents$/);
      await page.goBack();
      await expect(page).toHaveURL(/\/app\/upload$/);
    });

    test('the Documents large title collapses into the bar after scrolling', async ({ page }) => {
      await open(page, '/app/documents');
      const bar = page.locator('header.ios-navbar');
      await expect(page.locator('h1[data-large-title]')).toHaveText('Documents');
      await expect(bar).toHaveAttribute('data-collapsed', 'false');
      // Scroll only once the rows are there, or the list is too short to scroll.
      await page.locator('a[href^="/app/documents/"]').first().waitFor();
      await page.locator('h1[data-large-title]').evaluate(h1 => h1.closest('.overflow-y-auto')!.scrollTo({ top: 400 }));
      await expect(bar).toHaveAttribute('data-collapsed', 'true');
      await expect(bar.locator('.ios-navbar-title')).toHaveText('Documents');
      await expect(bar.locator('.ios-navbar-title')).toHaveCSS('opacity', '1');
    });

    test("the document page's back button returns to Documents", async ({ page }) => {
      await open(page, '/app/documents');
      const first = page.locator('a[href^="/app/documents/"]').first();
      await first.click();
      await expect(page).toHaveURL(/\/app\/documents\/[^/]+$/);
      const back = page.locator('header.ios-navbar').getByRole('button', { name: 'Documents' });
      await expect(back).toBeVisible();
      await expect(page.locator('header.ios-navbar')).toHaveAttribute('data-collapsed', 'true');
      await back.click();
      await expect(page).toHaveURL(/\/app\/documents$/);
    });
  });
}
