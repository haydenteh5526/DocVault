// Shared steps for verify-docvault journeys. The selectors and steps are the ones frontend/e2e uses
// (app.spec.ts, docbot.spec.ts, phone.spec.ts); the sign-in submit is that suite's own helper.
import { expect, test as base, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { submitSignIn } from '../../../../frontend/e2e/signInSubmit';

/** Every journey saves what the browser complained about, in browser-log/, whether it passed or not. */
export const test = base.extend<{ browserLog: void }>({
  browserLog: [async ({ context }, use, info) => {
    const log: { at: string; kind: string; page: string; text: string }[] = [];
    const add = (kind: string, page: string | undefined, text: string) => log.push({ at: new Date().toISOString(), kind, page: page ?? '', text });
    context.on('weberror', e => add('page error', e.page()?.url(), e.error().stack ?? String(e.error())));
    context.on('console', m => { if (m.type() === 'error') add('console', m.page()?.url(), m.text()); });
    context.on('requestfailed', r => add('request failed', undefined, `${r.method()} ${r.url().split('?')[0]} ${r.failure()?.errorText}`));
    context.on('response', r => { if (r.status() >= 500) add('server error', undefined, `${r.status()} ${r.request().method()} ${r.url().split('?')[0]}`); });
    await use();
    const dir = path.join(process.env.VERIFY_EVIDENCE_DIR!, 'browser-log');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${info.project.name}-${info.title.replace(/\W+/g, '-').slice(0, 80)}.json`), JSON.stringify(log, null, 2));
  }, { auto: true }],
});
export { expect };

export type Account = { email: string; password: string };

export function account(which: 1 | 2 = 1): Account {
  const email = which === 1 ? process.env.E2E_EMAIL : process.env.E2E_EMAIL_2;
  const password = which === 1 ? process.env.E2E_PASSWORD : process.env.E2E_PASSWORD_2;
  if (!email || !password) throw new Error('E2E accounts missing: run journeys through scripts/drive.mjs');
  return { email, password };
}

/** A service of this checkout's own disposable run, never another stack's. */
export function verificationContainer(service: 'worker' | 'storage') {
  const root = path.resolve(__dirname, '../../../..');
  const run = /^verify-([a-z0-9-]+)-1@example\.com$/.exec(account().email)?.[1];
  if (!run) throw new Error('Expected the disposable verification account');
  const checkout = createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 6);
  const project = `dvverify-${run}-${checkout}`;
  const state = JSON.parse(readFileSync(path.join(root, 'evaluation/visual-proof/.stacks', project + '.json'), 'utf8'));
  expect(state.project).toBe(project);
  expect(process.env.E2E_BASE_URL).toBe(`http://127.0.0.1:${state.ports.web}`);
  const id = execFileSync('docker', ['ps', '--filter', `label=com.docker.compose.project=${project}`,
    '--filter', `label=com.docker.compose.service=${service}`, '--format', '{{.ID}}'], { encoding: 'utf8' }).trim();
  expect(id).toMatch(/^[a-f0-9]{12}$/);
  return id;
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
