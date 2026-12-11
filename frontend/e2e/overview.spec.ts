import AxeBuilder from '@axe-core/playwright';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';

const GREETING = /^Good (morning|afternoon|evening)/;
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

let token = '';
let docId = '';

async function signInApi(request: APIRequestContext, email: string, password: string): Promise<string> {
  const attempt = () => request.post('/api/v1/auth/login', { data: { email, password } });
  let response = await attempt();
  if (response.status() === 429) {
    test.info().setTimeout(test.info().timeout + 75_000);
    await new Promise(r => setTimeout(r, (Number(response.headers()['retry-after']) || 61) * 1000));
    response = await attempt();
  }
  expect(response.status(), 'sign-in').toBe(200);
  return (await response.json()).access_token as string;
}

async function openOverview(page: Page, theme: 'dark' | 'light' = 'dark') {
  await page.addInitScript(({ value, mode }) => {
    localStorage.setItem('token', value);
    localStorage.setItem('docvault-onboarding-done', '1');
    localStorage.setItem('theme', mode);
  }, { value: token, mode: theme });
  await page.goto('/app');
  await expect(page.getByRole('heading', { level: 1, name: GREETING })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Checking…')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByLabel('Ask DocBot')).toBeVisible({ timeout: 15_000 });
}

async function expectAxeClean(page: Page) {
  await page.addStyleTag({ content: '*, *::before, *::after { animation-duration: 0s !important; transition: none !important; }' });
  await page.waitForTimeout(50);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.map(v => ({ id: v.id, targets: v.nodes.flatMap(n => n.target) }))).toEqual([]);
}

test.describe('Overview home (4b-1)', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async ({ request }) => {
    const email = process.env.E2E_EMAIL_2 || process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD_2 || process.env.E2E_PASSWORD;
    test.skip(!email || !password, 'CI seed credentials are required for this integration test');
    token = await signInApi(request, email!, password!);
    const created = await request.post('/api/v1/documents', {
      headers: { Authorization: `Bearer ${token}` },
      multipart: { file: { name: `overview-check-${Date.now()}.png`, mimeType: 'image/png', buffer: TINY_PNG } },
    });
    expect(created.status()).toBe(201);
    docId = (await created.json()).id as string;
  });

  test.afterAll(async ({ request }) => {
    if (token && docId) {
      await request.delete(`/api/v1/documents/${docId}`, { headers: { Authorization: `Bearer ${token}` } });
    }
  });

  test('a prompt chip hands its question to /app/ask as the first user message and never puts it in the URL', async ({ page }) => {
    test.setTimeout(60_000);
    await openOverview(page, 'dark');
    const question = 'When is my next bill due?';
    let conversationId: string | null = null;
    try {
      await page.getByRole('button', { name: question, exact: true }).click();
      await expect(page).toHaveURL(/\/app\/ask$/);
      expect(new URL(page.url()).search).toBe('');
      await expect(page.getByText(question, { exact: true }).first()).toBeVisible({ timeout: 30_000 });
      await expect.poll(() => page.evaluate(() => {
        const key = Object.keys(sessionStorage).find(k => k.startsWith('docbot-thread:'));
        return key ? sessionStorage.getItem(key) : null;
      }), { timeout: 30_000 }).not.toBeNull();
      conversationId = await page.evaluate(() => {
        const key = Object.keys(sessionStorage).find(k => k.startsWith('docbot-thread:'));
        return key ? sessionStorage.getItem(key) : null;
      });
    } finally {
      if (conversationId) {
        await page.request.delete(`/api/v1/conversations/${conversationId}`, { headers: { Authorization: `Bearer ${token}` } });
      }
    }
  });

  for (const theme of ['dark', 'light'] as const) {
    test(`axe passes on /app at 1366 and 390 px in ${theme} theme, with no sideways scroll at 390 and 320 px`, async ({ page }) => {
      await page.setViewportSize({ width: 1366, height: 768 });
      await openOverview(page, theme);
      expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(theme === 'dark');
      await expectAxeClean(page);

      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByRole('heading', { level: 1, name: GREETING })).toBeVisible();
      await expectAxeClean(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

      await page.setViewportSize({ width: 320, height: 700 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    });
  }
});
