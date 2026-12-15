// Feature: the documents list and its row actions (features/documents-list.md).
import type { Page } from '@playwright/test';
import { account, api, evidence, expect, goInApp, signIn, skipOnboarding, test, textImage, waitProcessed } from './support';

/** Open a row's actions: a dropdown menu on desktop, an action sheet on a phone. Returns a locator factory for its choices. */
async function openActions(page: Page, title: string) {
  await page.getByRole('button', { name: `Actions for ${title}`, exact: true }).click();
  const phone = test.info().project.name === 'phone';
  return (choice: string) => phone
    ? page.getByRole('dialog', { name: title }).getByRole('button', { name: choice, exact: true })
    : page.getByRole('menuitem', { name: choice, exact: true });
}

test('a row can be opened, renamed and deleted from its actions, and the API agrees', async ({ page }) => {
  const proof = evidence(page, 'documents-list');
  await skipOnboarding(page);
  const image = await textImage(page, ['Synthetic note for the documents list', 'Nothing to extract here.']);
  await signIn(page, account(1));

  // Arrange through the API: the journey proves the list, not the upload.
  const stamp = `${test.info().project.name}-${Date.now()}`;
  const created = await page.evaluate(async ({ bytes, name }) => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), name);
    const response = await fetch('/api/v1/documents', { method: 'POST', body: form, headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    return { status: response.status, body: await response.json() };
  }, { bytes: [...image], name: `verify-list-${stamp}.png` });
  expect(created.status).toBe(201);
  const id = created.body.id as string;
  let deleted = false;
  try {
    await waitProcessed(page, id);
    const title = (await api<{ title: string }>(page, `/api/v1/documents/${id}`)).body.title;

    await goInApp(page, '/app/documents');
    await expect(page.getByRole('heading', { name: 'Documents', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: `Actions for ${title}`, exact: true })).toBeVisible({ timeout: 30_000 });
    await proof.shot('list-populated');

    // Open.
    let choose = await openActions(page, title);
    for (const name of ['Open', 'Preview', 'Rename', 'Delete']) await expect(choose(name)).toBeVisible();
    await proof.shot('row-actions-open');
    await choose('Open').click();
    await expect(page).toHaveURL(new RegExp(`/app/documents/${id}$`));
    await expect(page.getByRole('button', { name: 'Delete document' })).toBeVisible();
    await proof.shot('opened-document');

    // Rename.
    await goInApp(page, '/app/documents');
    choose = await openActions(page, title);
    await choose('Rename').click();
    const field = page.locator(`input[id="rename-${id}"]`);
    await expect(field).toBeFocused();
    const renamed = `Verify renamed ${stamp}`;
    await field.fill(renamed);
    await field.press('Enter');
    await expect(page.getByRole('button', { name: `Actions for ${renamed}`, exact: true })).toBeVisible();
    await proof.shot('row-renamed');
    await expect.poll(async () => (await api<{ title: string }>(page, `/api/v1/documents/${id}`)).body.title).toBe(renamed);

    // Delete: the row goes at once, with Undo; the server delete follows about 5 s later.
    choose = await openActions(page, renamed);
    const serverDelete = page.waitForResponse(r => r.url().endsWith(`/api/v1/documents/${id}`) && r.request().method() === 'DELETE', { timeout: 15_000 });
    await choose('Delete').click();
    await expect(page.locator('.toast-stack').getByText(`Deleting "${renamed}"`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await proof.shot('row-deleted-undo-toast');
    expect((await serverDelete).status()).toBeLessThan(300);
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
    deleted = true;
    const after = await api(page, `/api/v1/documents/${id}`);
    expect(after.status).toBe(404);
    proof.record('side-effects', { id, renamedTo: renamed, getAfterDelete: after.status });
  } finally {
    if (!deleted) await api(page, `/api/v1/documents/${id}`, { method: 'DELETE' });
  }
});
