import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { account, api, deleteDocument, evidence, expect, goInApp, signIn, skipOnboarding, test, textImage, uploadThroughPage, waitProcessed } from './support';

// Only control services from this checkout's disposable run.
function verificationContainer(service: 'worker' | 'storage') {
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

test('a failed read can be retried and a second tab sees the read in progress', async ({ page }) => {
  const worker = verificationContainer('worker');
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
    const home = await page.context().newPage();
    await home.goto('/app');
    const overview = home.getByRole('button', { name: `Try again: ${title}` });
    await expect(overview).toBeVisible();
    await overview.scrollIntoViewIfNeeded();
    const homeProof = evidence(home, 'failed-read');
    await homeProof.shot('overview');
    await check('overview', 'failed');
    await other.goto('/app/documents');
    const row = other.locator('li, tr').filter({ hasText: title });
    const listRetry = row.getByRole('button', { name: 'Try again' });
    await expect(listRetry).toBeVisible();
    await expect(other.getByRole('link', { name: '1 needs your yes' })).toBeVisible();
    if (!phone) {
      for (const [width, height] of [[820, 1180], [1920, 1080]]) {
        await home.setViewportSize({ width, height });
        await other.setViewportSize({ width, height });
        await overview.scrollIntoViewIfNeeded();
        await listRetry.scrollIntoViewIfNeeded();
        await homeProof.shot(`overview-${width}x${height}`);
        await second.shot(`list-${width}x${height}`);
      }
      await home.setViewportSize(initial);
      await other.setViewportSize(initial);
    }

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
      await expect(other.locator('.toast-stack').getByText('This document is already being read.')).toBeVisible();
      await expect(row.getByText('Reading the text')).toBeVisible();
      await expect(other.getByText('1 needs your yes', { exact: true })).toHaveCount(0);
      await expect(other.getByRole('button', { name: 'DocBot, Reading 1 document' })).toBeVisible();
      await expect(other.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
      await second.shot('list-after-conflict');
      await check('conflict', 'pending');
      const overviewConflict = home.waitForResponse(endpoint);
      await overview.click();
      expect((await overviewConflict).status()).toBe(409);
      await expect(home.locator('.toast-stack')).toContainText('This document is already being read.');
      await expect(overview).toHaveCount(0);
      await homeProof.shot('overview-after-conflict');
    } finally {
      execFileSync('docker', ['unpause', worker]);
    }
    await other.close();
    await home.close();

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

test('a successful retry announces completion and focuses the document title', async ({ page }) => {
  const worker = verificationContainer('worker');
  const storage = verificationContainer('storage');
  const proof = evidence(page, 'failed-read');
  await skipOnboarding(page);
  await signIn(page);
  const image = await textImage(page, ['Community garden', 'Spring planting schedule', 'Saturday morning at ten']);
  let id: string | undefined;
  try {
    // Let upload finish, then make the original temporarily unavailable for the first read.
    execFileSync('docker', ['pause', worker]);
    try {
      id = await uploadThroughPage(page, image, 'Garden schedule.png');
      execFileSync('docker', ['stop', storage]);
    } finally {
      execFileSync('docker', ['unpause', worker]);
    }
    const url = `/api/v1/documents/${id}`;
    try {
      await waitProcessed(page, id);
      const first = await api<{ processing_status: string }>(page, url);
      expect(first.body.processing_status).toBe('failed');
      proof.record('unavailable', { id, status: first.body.processing_status });
    } finally {
      execFileSync('docker', ['start', storage]);
    }
    await expect.poll(() => execFileSync('docker', ['inspect', '-f', '{{.State.Health.Status}}', storage],
      { encoding: 'utf8' }).trim(), { timeout: 30_000 }).toBe('healthy');
    const retry = page.getByRole('button', { name: 'Try again', exact: true });
    await expect(retry).toBeEnabled();
    await proof.shot('before-success');
    const endpoint = `**${url}/reprocess`;
    const other = await page.context().newPage();
    const second = evidence(other, 'failed-read');
    await other.goto(page.url());
    const otherRetry = other.getByRole('button', { name: 'Try again', exact: true });
    const retryStatus = other.getByRole('main').locator('p.sr-only[role="status"]');
    await expect(otherRetry).toBeEnabled();
    if (test.info().project.name === 'desktop') {
      // Disconnect only the test browser. No response is fabricated and the server stays up.
      await other.context().setOffline(true);
      try {
        const failed = other.waitForEvent('requestfailed', req => req.url().endsWith(`${url}/reprocess`));
        await otherRetry.click();
        const error = (await failed).failure()?.errorText;
        expect(error).toContain('ERR_INTERNET_DISCONNECTED');
        const message = 'Could not start reading this file again. Try again.';
        await expect(other.locator('.toast-stack').getByText(message, { exact: true })).toBeVisible();
        await expect(retryStatus).toHaveText(message);
        await expect(otherRetry).toBeEnabled();
        await expect(otherRetry).toBeFocused();
        await second.shot('document-retry-error');
        second.record('network-error', { id, error });
      } finally {
        await other.context().setOffline(false);
      }
      await other.getByRole('button', { name: 'Dismiss', exact: true }).click();
    }

    // Keep the queued read pending while a second tab retries and starts a question.
    const input = other.getByPlaceholder('Ask a question about this document...');
    execFileSync('docker', ['pause', worker]);
    try {
      const response = page.waitForResponse(endpoint);
      await retry.click();
      expect((await response).status()).toBe(200);
      await expect(page.getByRole('status').filter({ hasText: 'Reading the text…' })).toBeFocused();
      const conflict = other.waitForResponse(endpoint);
      await otherRetry.click();
      expect((await conflict).status()).toBe(409);
      const message = 'This document is already being read.';
      await expect(other.locator('.toast-stack').getByText(message, { exact: true })).toBeVisible();
      await expect(other.getByRole('status').filter({ hasText: 'Reading the text…' })).toBeFocused();
      await expect(retryStatus).toHaveText(message);
      await second.shot('document-after-conflict');
      await other.getByRole('button', { name: 'Dismiss', exact: true }).click();
      await other.getByRole('button', { name: 'Ask AI' }).click();
      await input.fill('When does planting start');
      await expect(input).toBeFocused();
      await second.shot('typing-during-retry');
    } finally {
      execFileSync('docker', ['unpause', worker]);
    }
    await waitProcessed(page, id);
    const { body } = await api<{ processing_status: string; title: string; raw_text: string }>(page, url);
    expect(body.processing_status).toBe('complete');
    expect(body.raw_text).toMatch(/spring planting schedule/i);
    const title = page.getByRole('heading', { level: 1, name: body.title, exact: true });
    await expect(title).toBeFocused({ timeout: 10_000 });
    await expect(page.getByText(`Finished reading ${body.title}.`, { exact: true })).toHaveAttribute('role', 'status');
    await expect(page.getByText(/^Reading \d+ documents?$/)).toHaveCount(0, { timeout: 10_000 });
    await proof.shot('retry-complete');
    proof.record('completed', { id, title: body.title, status: body.processing_status, text: body.raw_text });
    await expect(other.getByText(`Finished reading ${body.title}.`, { exact: true })).toHaveAttribute('role', 'status', { timeout: 10_000 });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('When does planting start');
    await other.keyboard.type('?');
    await expect(input).toHaveValue('When does planting start?');
    await second.shot('typing-after-retry');
    await other.close();
  } finally {
    await deleteDocument(page, id);
  }
});
