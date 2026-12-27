import AxeBuilder from '@axe-core/playwright';
import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';

const GREETING = /^Good (morning|afternoon|evening)/;
// Keep the OCR fixture inside the live 60-day ledger, including across year boundaries.
const due = new Date(Date.now() + 7 * 86400_000);
const dueDate = due.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const BILL_LINES = [
  'EXAMPLE ENERGY',
  'Electricity bill',
  'Statement issued: 2 November 2026',
  'Billing period: 1 October 2026 to 31 October 2026',
  'Total amount due: EUR 123.47',
  `Payment due date: ${dueDate}`,
];

let token = '';
let docId = '';
let docTitle = '';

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

async function drawBillPng(browser: Browser): Promise<Buffer> {
  const context = await browser.newContext({ viewport: { width: 1200, height: 520 } });
  const fixture = await context.newPage();
  try {
    await fixture.setContent(
      `<main id="ocr-fixture" style="width:1100px;padding:45px;background:#fff;color:#000;font:40px/1.5 Arial,sans-serif">${BILL_LINES.join('<br>')}</main>`,
    );
    return await fixture.locator('#ocr-fixture').screenshot({ animations: 'disabled' });
  } finally {
    await context.close();
  }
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

type OverviewPayload = {
  attention_count: number;
  attention: { kind: string; document_id: string; title: string; source: { line: number; text: string } | null }[];
  suggestions: { label: string; question: string }[];
};

async function fetchOverview(request: APIRequestContext): Promise<OverviewPayload> {
  const response = await request.get('/api/v1/overview', { headers: { Authorization: `Bearer ${token}` } });
  expect(response.status()).toBe(200);
  return (await response.json()) as OverviewPayload;
}

test.describe('Overview home', () => {
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async ({ browser, request }) => {
    test.setTimeout(90_000);
    const email = process.env.E2E_EMAIL_2 || process.env.E2E_EMAIL;
    const password = process.env.E2E_PASSWORD_2 || process.env.E2E_PASSWORD;
    test.skip(!email || !password, 'CI seed credentials are required for this integration test');
    token = await signInApi(request, email!, password!);
    const billPng = await drawBillPng(browser);
    const created = await request.post('/api/v1/documents', {
      headers: { Authorization: `Bearer ${token}` },
      multipart: { file: { name: `overview-bill-${Date.now()}.png`, mimeType: 'image/png', buffer: billPng } },
    });
    expect(created.status()).toBe(201);
    docId = (await created.json()).id as string;
    await expect.poll(async () => {
      const res = await request.get(`/api/v1/documents/${docId}`, { headers: { Authorization: `Bearer ${token}` } });
      return (await res.json()).processing_status as string;
    }, { timeout: 60_000, intervals: [1000, 2000] }).toBe('complete');
    const doc = await (await request.get(`/api/v1/documents/${docId}`, { headers: { Authorization: `Bearer ${token}` } })).json();
    docTitle = (doc.title as string).trim();
  });

  test.afterAll(async ({ request }) => {
    if (token && docId) {
      await request.delete(`/api/v1/documents/${docId}`, { headers: { Authorization: `Bearer ${token}` } });
    }
  });

  for (const theme of ['dark', 'light'] as const) {
    test(`axe passes on /app with approval strips at 1366 and 390 px in ${theme} theme, with no sideways scroll at 390 and 320 px`, async ({ page }) => {
      await page.setViewportSize({ width: 1366, height: 768 });
      await openOverview(page, theme);
      expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(theme === 'dark');
      await expect(page.getByRole('region', { name: 'Needs your yes' }).getByRole('listitem').filter({ hasText: docTitle })).toBeVisible({ timeout: 15_000 });
      await expectAxeClean(page);

      await page.setViewportSize({ width: 390, height: 844 });
      await expect(page.getByRole('heading', { level: 1, name: GREETING })).toBeVisible();
      await expectAxeClean(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

      await page.setViewportSize({ width: 320, height: 700 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    });
  }

  test('the ledger and rail share a row from 1280, stack at 1024 and end above the phone tabs', async ({ page }) => {
    await openOverview(page);
    const ledger = page.getByRole('region', { name: 'Coming up' });
    const activity = page.getByRole('region', { name: 'Recent activity' });
    const index = page.getByRole('region', { name: 'Vault index' });
    await expect(ledger.getByRole('link').filter({ hasText: docTitle })).toContainText('€123.47');
    await expect(activity.getByRole('link').filter({ hasText: docTitle })).toContainText('Due date flagged');
    for (const width of [1366, 1280, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: width < 1024 ? 844 : 768 });
      await expect(index).toHaveCount(width < 1024 ? 0 : 1);
      const left = (await ledger.boundingBox())!;
      const rail = (await activity.boundingBox())!;
      if (width >= 1280) {
        expect(rail.x).toBeGreaterThan(left.x + left.width);
        expect(rail.y).toBeLessThan(left.y);
      } else {
        expect(rail.y).toBeGreaterThan(left.y + left.height);
      }
      const canvas = page.locator('.vault-canvas');
      expect(await canvas.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      if (width < 1024) {
        await canvas.evaluate(el => { el.scrollTop = el.scrollHeight; });
        const bottom = await activity.evaluate(el => el.getBoundingClientRect().bottom);
        const clearance = (await page.locator('.phone-tabbar').boundingBox())!.y - bottom;
        // scrollHeight rounds fractional line boxes to whole CSS pixels.
        expect(Math.abs(clearance - 16)).toBeLessThanOrEqual(0.5);
      }
    }
  });

  test('the last link scrolls clear of a phone toast until it closes', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openOverview(page);
    const canvas = page.locator('.vault-canvas');
    const last = canvas.getByRole('link', { name: 'All documents', exact: true });
    await expect(last).toBeVisible();
    const height = await canvas.evaluate(el => el.scrollHeight);
    await page.getByRole('button', { name: 'Check now' }).click();
    const toast = page.locator('.toast-stack > *').first();
    await expect(toast).toBeVisible();
    await expect.poll(async () => {
      await canvas.evaluate(el => { el.scrollTop = el.scrollHeight; });
      return await toast.evaluate(el => el.getBoundingClientRect().top)
        - await last.evaluate(el => el.getBoundingClientRect().bottom);
    }).toBeGreaterThan(0);
    await toast.getByRole('button', { name: 'Dismiss' }).click();
    await expect.poll(() => canvas.evaluate(el => el.scrollHeight)).toBe(height);
  });

  test('an unconfirmed bill strip opens Bill review with focus, returns via the Overview breadcrumb, and disappears after confirmation', async ({ page, request }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1366, height: 768 });
    await openOverview(page, 'dark');

    const before = await fetchOverview(request);
    const beforeItem = before.attention.find(a => a.document_id === docId && a.kind === 'bill_unconfirmed');
    expect(beforeItem, 'unconfirmed bill attention item').toBeTruthy();
    expect(beforeItem!.source, 'verbatim source line').toBeTruthy();
    const otherBefore = before.attention.filter(a => a.document_id !== docId).map(a => a.document_id).sort();

    await expect(page.locator('main header').getByText(/need(s)? your yes/i)).toBeVisible();
    const needsYes = page.getByRole('region', { name: 'Needs your yes' });
    const strip = needsYes.getByRole('listitem').filter({ hasText: docTitle });
    await expect(strip).toBeVisible();
    await expect(strip).toContainText('€123.47');
    await expect(strip).toContainText(dueDate.match(/^\d+ \w{3}/)![0]);
    await expect(strip).toContainText(`L${beforeItem!.source!.line} ${beforeItem!.source!.text}`);

    // Clicking the strip focuses #bill-review-heading and offers the Overview breadcrumb back to /app.
    await strip.getByRole('link', { name: 'Confirm bill' }).click();
    await expect(page).toHaveURL(new RegExp(`/app/documents/${docId}\\?tab=info#bill-review-heading$`));
    await expect(page.locator('#bill-review-heading')).toBeFocused({ timeout: 15_000 });
    await page.getByRole('main').getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(strip).toBeVisible();

    // Confirming the bill and returning via the Overview breadcrumb removes the strip and drops the pill count by 1.
    await strip.getByRole('link', { name: 'Confirm bill' }).click();
    await expect(page.locator('#bill-review-heading')).toBeFocused({ timeout: 15_000 });
    const review = page.getByRole('region', { name: 'Bill review' });
    await review.getByRole('button', { name: 'Review and confirm' }).click();
    await review.getByRole('button', { name: 'Check values' }).click();
    await review.getByRole('button', { name: 'Confirm and save' }).click();
    await expect(review).toContainText('Confirmed · revision 1');

    await page.getByRole('main').getByRole('button', { name: 'Overview', exact: true }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(needsYes.getByRole('listitem').filter({ hasText: docTitle })).toHaveCount(0, { timeout: 15_000 });

    const after = await fetchOverview(request);
    expect(after.attention.some(a => a.document_id === docId && a.kind === 'bill_unconfirmed')).toBe(false);
    const otherAfter = after.attention.filter(a => a.document_id !== docId).map(a => a.document_id).sort();
    if (JSON.stringify(otherBefore) === JSON.stringify(otherAfter)) {
      expect(after.attention_count).toBe(before.attention_count - 1);
    }
    const expectedPill = after.attention_count === 0
      ? 'All caught up'
      : after.attention_count === 1
        ? '1 needs your yes'
        : `${after.attention_count} need your yes`;
    await expect(page.locator('main header').getByText(expectedPill, { exact: true })).toBeVisible({ timeout: 15_000 });
  });

  // After the bill above is confirmed: DocBot suggests a question only when the documents can answer it.
  test('a suggestion hands its question to /app/ask as the first user message and never puts it in the URL', async ({ page, request }) => {
    test.setTimeout(60_000);
    await openOverview(page, 'dark');
    const [{ label, question }] = (await fetchOverview(request)).suggestions;
    expect(question).toMatch(/^When is .+ due\?$/);
    let conversationId: string | null = null;
    try {
      await page.getByRole('button', { name: label, exact: true }).click();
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
});
