// Shared steps for verify-docvault journeys. The selectors and steps are the ones frontend/e2e uses
// (app.spec.ts, docbot.spec.ts, phone.spec.ts); the sign-in submit is that suite's own helper.
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { submitSignIn } from '../../../../frontend/e2e/signInSubmit';

export { expect, test };

export type Account = { email: string; password: string };

export function account(which: 1 | 2 = 1): Account {
  const email = which === 1 ? process.env.E2E_EMAIL : process.env.E2E_EMAIL_2;
  const password = which === 1 ? process.env.E2E_PASSWORD : process.env.E2E_PASSWORD_2;
  if (!email || !password) throw new Error('E2E accounts missing: run journeys through scripts/drive.mjs');
  return { email, password };
}

/** Skip the first-run tour and first-upload hints, as the e2e suite does. */
export async function skipOnboarding(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('docvault-onboarding-done', '1');
    localStorage.setItem('docvault-first-upload', '1');
  });
}

/** Sign in through the login form (the real user path) and wait for the Overview home. */
export async function signIn(page: Page, who: Account = account(1)) {
  await page.goto('/login');
  await page.getByPlaceholder('name@example.com').fill(who.email);
  await page.getByRole('button', { name: /Continue with Email/i }).click();
  await page.getByPlaceholder('Password').fill(who.password);
  const response = await submitSignIn(page);
  expect(response.status(), 'sign-in').toBe(200);
  await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible({ timeout: 15_000 });
}

/** Navigate inside the single-page app without reloading it. */
export async function goInApp(page: Page, url: string) {
  await page.evaluate(to => {
    history.pushState({}, '', to);
    dispatchEvent(new PopStateEvent('popstate'));
  }, url);
}

/** Render lines of text as a high-contrast PNG in a separate page, so Tesseract reads it reliably. */
export async function textImage(page: Page, lines: string[]): Promise<Buffer> {
  const fixture = await page.context().newPage();
  try {
    await fixture.setViewportSize({ width: 1200, height: 120 + lines.length * 60 });
    await fixture.setContent(`<main id="ocr-fixture" style="width:1100px;padding:45px;background:#fff;color:#000;font:40px/1.5 Arial,sans-serif">${lines.join('<br>')}</main>`);
    return await fixture.locator('#ocr-fixture').screenshot({ animations: 'disabled' });
  } finally {
    await fixture.close();
  }
}

/** The bill the e2e suite uses: €123.47, October 2026, due 23 November 2026 unless another due date is given. */
export const billLines = (due = '23 November 2026') => [
  'Electricity bill', 'Total amount due: EUR 123.47', 'Billing period: 1 October 2026 to 31 October 2026', `Payment due date: ${due}`,
];

/** Upload through the Upload page and open the finished document. Returns its id. */
export async function uploadThroughPage(page: Page, image: Buffer, fileName: string, shot?: (name: string) => Promise<void>): Promise<string> {
  await goInApp(page, '/app/upload');
  await expect(page.getByRole('heading', { name: 'Upload Documents' })).toBeVisible();
  await page.locator('input[type="file"]').first().setInputFiles({ name: fileName, mimeType: 'image/png', buffer: image });
  await expect(page.getByText(fileName)).toBeVisible();
  if (shot) await shot('upload-file-chosen');
  const uploaded = page.waitForResponse(r => r.url().endsWith('/api/v1/documents') && r.request().method() === 'POST');
  await page.getByRole('main').getByRole('button', { name: 'Upload', exact: true }).click();
  const response = await uploaded;
  expect(response.status(), 'upload').toBe(201);
  const id = (await response.json()).id as string;
  await expect(page.getByRole('heading', { name: 'Upload Complete!' })).toBeVisible({ timeout: 60_000 });
  if (shot) await shot('upload-complete');
  await page.getByRole('button', { name: fileName }).click();
  await expect(page).toHaveURL(new RegExp(`/app/documents/${id}$`));
  return id;
}

/** Read-only second view of stored state, through the API with the signed-in page's own token. */
export async function api<T = unknown>(page: Page, url: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; body: T }> {
  return page.evaluate(async ({ url, init }) => {
    const response = await fetch(url, {
      method: init.method ?? 'GET',
      headers: { Authorization: `Bearer ${localStorage.getItem('token')}`, 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const text = await response.text();
    let body: unknown = text;
    try { body = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, body };
  }, { url, init }) as Promise<{ status: number; body: T }>;
}

/** Wait until the worker has finished reading a document. */
export async function waitProcessed(page: Page, id: string) {
  await expect.poll(async () => (await api<{ processing_status: string }>(page, `/api/v1/documents/${id}`)).body.processing_status,
    { timeout: 90_000, intervals: [1000, 2000] }).toMatch(/^(complete|failed)$/);
}

/** Fixture cleanup: remove what the journey created. Evidence files are never touched. */
export async function deleteDocument(page: Page, id: string | undefined) {
  if (id) await api(page, `/api/v1/documents/${id}`, { method: 'DELETE' });
}

/**
 * Evidence for one journey: `shot(name)` saves a full-page screenshot and an ARIA snapshot of <main>,
 * `record(name, data)` saves JSON (API reads, side effects). Files go to
 * $VERIFY_EVIDENCE_DIR/<feature>/<project>/, which drive.mjs puts under evaluation/visual-proof/<branch>/.
 */
export function evidence(page: Page, feature: string) {
  const dir = path.join(process.env.VERIFY_EVIDENCE_DIR!, feature, test.info().project.name);
  mkdirSync(dir, { recursive: true });
  let n = 0;
  const prefix = (name: string) => `${String(++n).padStart(2, '0')}-${name}`;
  return {
    dir,
    async shot(name: string) {
      const base = prefix(name);
      await page.screenshot({ path: path.join(dir, `${base}.png`), fullPage: true, animations: 'disabled' });
      const main = page.getByRole('main').first();
      const aria = (await main.count()) ? await main.ariaSnapshot() : await page.locator('body').ariaSnapshot();
      writeFileSync(path.join(dir, `${base}.aria.yml`), aria);
    },
    record(name: string, data: unknown) {
      writeFileSync(path.join(dir, `${prefix(name)}.json`), JSON.stringify(data, null, 2));
    },
  };
}
