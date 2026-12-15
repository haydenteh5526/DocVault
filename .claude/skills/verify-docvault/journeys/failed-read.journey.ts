import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { account, api, deleteDocument, evidence, expect, goInApp, signIn, skipOnboarding, test, waitProcessed } from './support';

// Hold this stack's queue still for the two-tab conflict. A broken PDF can fail in milliseconds.
function verificationWorker() {
  const root = path.resolve(__dirname, '../../../..');
  const run = /^verify-([a-z0-9-]+)-1@example\.com$/.exec(account().email)?.[1];
  if (!run) throw new Error('Expected the disposable verification account');
  const checkout = createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 6);
  const project = `dvverify-${run}-${checkout}`;
  const state = JSON.parse(readFileSync(path.join(root, 'evaluation/visual-proof/.stacks', project + '.json'), 'utf8'));
  expect(state.project).toBe(project);
  expect(process.env.E2E_BASE_URL).toBe(`http://127.0.0.1:${state.ports.web}`);
  const id = execFileSync('docker', ['ps', '--filter', `label=com.docker.compose.project=${project}`,
    '--filter', 'label=com.docker.compose.service=worker', '--format', '{{.ID}}'], { encoding: 'utf8' }).trim();
  expect(id).toMatch(/^[a-f0-9]{12}$/);
  return id;
}

test('a failed read can be retried and a second tab sees the read in progress', async ({ page }) => {
  const worker = verificationWorker();
  const proof = evidence(page, 'failed-read');
  const phone = test.info().project.name === 'phone';
  const name = `verify-failed-${test.info().project.name}-${Date.now()}.pdf`;
  await skipOnboarding(page);
  await signIn(page);
  await goInApp(page, '/app/upload');
  await expect(page.getByRole('heading', { name: 'Upload Documents' })).toBeVisible();
  await page.locator('input[type=file]').first().setInputFiles({
    name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n' + 'x'.repeat(4096)),
  });
  await expect(page.getByText(name)).toBeVisible();
  const uploaded = page.waitForResponse(r => r.url().endsWith('/api/v1/documents') && r.request().method() === 'POST');
  await page.getByRole('main').getByRole('button', { name: 'Upload', exact: true }).click();
  const upload = await uploaded;
  expect(upload.status()).toBe(201);
  const { id } = await upload.json();
  const url = `/api/v1/documents/${id}`;
  async function check(step: string, expected: string) {
    const stored = await api<{ title: string; processing_status: string }>(page, url);
    expect(stored.status).toBe(200);
    const { title, processing_status } = stored.body;
    proof.record(step, { id, title, processing_status });
    expect(processing_status).toBe(expected);
    return title;
  }
  try {
    await waitProcessed(page, id);
    const title = await check('after-upload', 'failed');
    await page.getByRole('button', { name }).click();
    const panel = page.getByRole('region', { name: 'Could not read this file' });
    const retry = panel.getByRole('button', { name: 'Try again' });
    await expect(retry).toBeEnabled();
    await expect(panel).not.toContainText('It failed again');
    const sidebarReading = page.getByText(/^Reading \d+ documents?$/);
    await expect(sidebarReading).toHaveCount(0, { timeout: 10_000 });
    await proof.shot('document-failed');
    const initial = page.viewportSize()!;
    for (const [width, height] of phone ? [[320, 568]] : [[820, 1180], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      await expect(retry).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await proof.shot(`document-failed-${width}x${height}`);
    }
    await page.setViewportSize(initial);

    const other = await page.context().newPage();
    const second = evidence(other, 'failed-read');
    await other.goto('/app');
    const overview = other.getByRole('button', { name: `Try again: ${title}` });
    await expect(overview).toBeVisible();
    await overview.scrollIntoViewIfNeeded();
    await second.shot('overview');
    await check('overview', 'failed');
    await goInApp(other, '/app/documents');
    const row = other.locator('li, tr').filter({ hasText: title });
    const listRetry = row.getByRole('button', { name: 'Try again' });
    await expect(listRetry).toBeVisible();

    // Let the real POST through only after capturing the disabled button.
    const endpoint = `**${url}/reprocess`;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve });
    await page.route(endpoint, async route => { await gate; await route.continue(); }, { times: 1 });
    execFileSync('docker', ['pause', worker]);
    try {
      const response = page.waitForResponse(endpoint);
      await retry.click();
      try {
        await expect(panel.getByRole('button', { name: 'Reading again…' })).toBeDisabled();
        await proof.shot('busy');
        await check('before-retry', 'failed');
      } finally {
        release();
      }
      expect((await response).status()).toBe(200);
      const reading = page.getByRole('status').filter({ hasText: 'Reading the text…' });
      await expect(reading).toBeFocused();
      await proof.shot('reading');
      await check('retry', 'pending');
      const conflict = other.waitForResponse(endpoint);
      await listRetry.click();
      expect((await conflict).status()).toBe(409);
      await expect(other.getByText('This document is already being read.')).toBeVisible();
      await expect(row.getByText('Reading the text')).toBeVisible();
      await second.shot('list-after-conflict');
      await check('conflict', 'pending');
    } finally {
      execFileSync('docker', ['unpause', worker]);
    }
    await other.close();

    await waitProcessed(page, id);
    await expect(panel).toContainText('It failed again', { timeout: 10_000 });
    await expect(retry).toBeFocused();
    await expect(sidebarReading).toHaveCount(0, { timeout: 10_000 });
    await proof.shot('failed-again');
    await check('after-retry', 'failed');
    if (phone) {
      await page.setViewportSize({ width: 320, height: 568 });
      await expect(retry).toBeInViewport({ ratio: 1 });
      await proof.shot('failed-again-320x568');
      const addTag = page.getByRole('button', { name: 'Add tag' });
      await addTag.scrollIntoViewIfNeeded({ timeout: 5000 });
      await expect(addTag).toBeInViewport({ ratio: 1 });
      await proof.shot('details-320x568');
    }
  } finally {
    await deleteDocument(page, id);
  }
});
