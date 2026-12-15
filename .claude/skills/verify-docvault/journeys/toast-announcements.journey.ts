// Feature: toasts and what screen readers hear (features/toast-announcements.md).
import type { Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { account, api, evidence, expect, goInApp, signIn, skipOnboarding, test, textImage, waitProcessed } from './support';

async function choose(page: Page, title: string, choice: string) {
  await page.getByRole('button', { name: `Actions for ${title}`, exact: true }).click();
  await (test.info().project.name === 'phone'
    ? page.getByRole('dialog', { name: title }).getByRole('button', { name: choice, exact: true })
    : page.getByRole('menuitem', { name: choice, exact: true })).click();
}

test('each toast is announced once, by the toast regions or by the page', async ({ page }) => {
  const proof = evidence(page, 'toast-announcements');
  await skipOnboarding(page);
  // Only the test browser refuses the clipboard. The share link itself is real.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('blocked')) } });
  });
  const image = await textImage(page, ['Synthetic note for the toast check', 'Nothing to extract here.']);
  await signIn(page, account(1));

  const id = await page.evaluate(async bytes => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'verify-toast.png');
    const response = await fetch('/api/v1/documents', { method: 'POST', body: form, headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    return (await response.json()).id as string;
  }, [...image]);
  const toasts = page.locator('.toast-stack');
  const polite = page.locator('div.sr-only[role="status"][aria-live="polite"]');
  const assertive = page.locator('div.sr-only[role="alert"][aria-live="assertive"]');
  /** The toasts sit outside <main>, so keep an ARIA snapshot of the whole page beside the screenshot. */
  const shot = async (name: string) => {
    await page.mouse.move(0, 0);
    await proof.shot(name);
    writeFileSync(path.join(proof.dir, `${name}.page.aria.yml`), await page.locator('body').ariaSnapshot());
  };
  try {
    await waitProcessed(page, id);
    const { title } = (await api<{ title: string }>(page, `/api/v1/documents/${id}`)).body;
    await goInApp(page, '/app/documents');
    await expect(polite).toBeEmpty();
    await expect(assertive).toBeEmpty();

    // Success: announced politely.
    await choose(page, title, 'Rename');
    const field = page.locator(`input[id="rename-${id}"]`);
    await expect(field).toBeFocused();
    await field.fill('Toast check note');
    await field.press('Enter');
    await expect(toasts).toContainText('Document renamed');
    await expect(polite).toHaveText('Document renamed');
    await expect(assertive).toBeEmpty();
    await shot('success-renamed');
    await expect(toasts).toBeEmpty({ timeout: 10_000 });
    await expect(polite).toBeEmpty({ timeout: 10_000 });

    // Error on a page that says it itself: the toast regions stay silent.
    await goInApp(page, `/app/documents/${id}`);
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(toasts).toContainText('Could not copy the link.');
    await expect(page.getByRole('status', { name: 'Share link' })).toHaveText('Could not copy the link.');
    await expect(polite).toBeEmpty();
    await expect(assertive).toBeEmpty();
    await shot('error-share-copy');
    await expect(toasts).toBeEmpty({ timeout: 10_000 });

    // Info with an action: announced politely, and Undo keeps the document.
    await goInApp(page, '/app/documents');
    await choose(page, 'Toast check note', 'Delete');
    await expect(toasts).toContainText('Deleting "Toast check note"');
    await expect(polite).toHaveText('Deleting "Toast check note"');
    await expect(assertive).toBeEmpty();
    await shot('delete-with-undo');
    await toasts.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('button', { name: 'Actions for Toast check note', exact: true })).toBeVisible();
    const after = await api<{ title: string }>(page, `/api/v1/documents/${id}`);
    expect(after).toMatchObject({ status: 200, body: { title: 'Toast check note' } });
    proof.record('side-effects', { id, title: after.body.title, getAfterUndo: after.status });
  } finally {
    await api(page, `/api/v1/documents/${id}`, { method: 'DELETE' });
  }
});
