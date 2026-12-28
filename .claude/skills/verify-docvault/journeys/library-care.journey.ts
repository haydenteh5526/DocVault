import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chromium, type Locator, type Page } from '@playwright/test';
import { account, api, billLines, deleteDocument, evidence, expect, goInApp, signIn, skipOnboarding, test, textImage, verificationContainer, waitProcessed } from './support';

type Doc = { id: string; title: string; is_favourite: boolean; processing_status: string; raw_text: string | null; bill_review: unknown };
const phone = () => test.info().project.name === 'phone';
const unique = (name: string) => `${name} ${test.info().project.name} ${Date.now()}`;
const toast = (page: Page, text: string) => page.locator('.toast-stack').getByText(text, { exact: true });

/** The state at its own size, then at the sizes the journeys don't run at: tablet and wide, or the smallest phone. Nothing may be cut off sideways. */
async function fits(page: Page, shot: (name: string) => Promise<void>, name: string, shown: Locator) {
  const own = page.viewportSize()!;
  await shown.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(own.width);
  await shot(name);
  for (const [width, height] of phone() ? [[320, 700]] : [[820, 1180], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await expect(shown).toBeVisible();
    await shown.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await shot(`${name}-${width}x${height}`);
  }
  await page.setViewportSize(own);
}

/** No message lies over the control that caused it, and a phone shows at most two that offer no Undo. */
async function clearOf(page: Page, control: Locator) {
  await page.waitForTimeout(500);
  const used = (await control.boundingBox())!;
  const messages = page.locator('.toast-stack > [data-toast]');
  let plain = 0;
  for (const message of await messages.all()) {
    if (!await message.getByRole('button', { name: 'Undo', exact: true }).count()) plain += 1;
    const box = (await message.boundingBox())!;
    const apart = box.y >= used.y + used.height || box.y + box.height <= used.y || box.x >= used.x + used.width || box.x + box.width <= used.x;
    if (phone()) expect(apart, 'the message covers the control').toBe(true);
  }
  if (phone()) expect(plain).toBeLessThanOrEqual(2);
}

/** Store a file through the API, for journeys that are not about uploading. */
async function store(page: Page, name: string, mimeType: string, buffer: Buffer): Promise<string> {
  const token = await page.evaluate(() => localStorage.getItem('token'));
  const response = await page.request.post('/api/v1/documents', {
    headers: { Authorization: `Bearer ${token}` }, multipart: { file: { name, mimeType, buffer } },
  });
  expect(response.status()).toBe(201);
  return (await response.json()).id;
}

const row = (page: Page, title: string) => page.locator('li, tr').filter({ hasText: title });
async function choose(page: Page, title: string, action: string) {
  await page.getByRole('button', { name: 'Actions for ' + title }).click();
  await (phone() ? page.getByRole('dialog').getByRole('button', { name: action, exact: true }) : page.getByRole('menuitem', { name: action, exact: true })).click();
}
// A dialog on desktop and a sheet on a phone or tablet.
const question = (page: Page) => page.locator('[role=dialog], [role=alertdialog]').filter({ hasText: 'Delete the folder' });

test.beforeEach(async ({ page }) => {
  await skipOnboarding(page);
  await signIn(page);
});

test('each file that cannot be uploaded says why', async ({ page }) => {
  const proof = evidence(page, 'library-care');
  const good = await textImage(page, ['Community garden']);
  const queue = page.getByRole('region', { name: 'Upload queue' });
  const item = (name: string) => queue.getByRole('listitem').filter({ hasText: name });
  const sent: string[] = [];
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/documents')) sent.push(request.url()); });
  let id: string | undefined;
  try {
    await goInApp(page, '/app/upload');
    // The empty Overview has a file field of its own, so wait for this page.
    await expect(page.getByRole('heading', { name: 'Upload Documents' })).toBeVisible();
    await page.locator('input[type=file]').first().setInputFiles([
      { name: 'garden.png', mimeType: 'image/png', buffer: good },
      { name: 'large.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(20 * 1024 * 1024 + 1, '%PDF-1.4 ') },
      { name: 'moving.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') },
      { name: 'empty.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) },
      { name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('plain text') },
    ]);
    await expect(item('large.pdf')).toContainText('Too large. The limit is 20 MB.');
    await expect(item('moving.gif')).toContainText('Not supported. Use PDF, JPEG, PNG or WebP.');
    await expect(item('empty.pdf')).toContainText('This file is empty.');
    await fits(page, proof.shot, 'upload-refused-files', item('large.pdf'));

    // Off the network, so the failure is one that trying again can fix.
    await page.context().setOffline(true);
    await queue.getByRole('button', { name: 'Upload All (2)' }).click();
    await expect(queue.getByText('Could not upload. Try again.')).toHaveCount(2);
    await expect(queue.getByRole('button', { name: 'Try again' })).toHaveCount(2);
    await proof.shot('upload-no-connection');
    await page.context().setOffline(false);
    const refused = page.waitForResponse(r => r.url().endsWith('/documents') && r.status() === 400);
    await item('fake.png').getByRole('button', { name: 'Try again' }).click();
    proof.record('server-refusal', { status: (await refused).status(), body: await (await refused).json() });
    await expect(item('fake.png')).toContainText('Not supported. Use PDF, JPEG, PNG or WebP.');
    // This one reaches the server and is stored, but its answer is lost on the way back.
    let lost = '';
    await page.route('**/api/v1/documents', async route => {
      const answer = await route.fetch();
      lost = (await answer.json()).id;
      await route.abort('connectionreset');
    }, { times: 1 });
    await item('garden.png').getByRole('button', { name: 'Try again' }).click();
    await expect(item('garden.png')).toContainText('Could not upload. Try again.');
    const again = page.waitForResponse(r => r.url().endsWith('/documents') && r.request().method() === 'POST');
    await item('garden.png').getByRole('button', { name: 'Try again' }).click();
    expect((await again).status()).toBe(200);
    id = (await (await again).json()).id;
    expect(id).toBe(lost);
    const all = (await api<{ documents: Doc[] }>(page, '/api/v1/documents?limit=1000')).body.documents;
    expect(all.filter(doc => doc.id === id)).toHaveLength(1);
    expect(all).toHaveLength(1);
    proof.record('stored-once', { first: lost, again: id, documents: all.length });
    await expect(item('garden.png')).toContainText('Uploaded');
    await expect(queue.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await proof.shot('upload-server-refused');
    // Two sent offline, two sent again and one of them once more. The three refused files never were.
    expect(sent).toHaveLength(5);
    for (const name of ['large.pdf', 'moving.gif', 'empty.pdf', 'fake.png']) await queue.getByRole('button', { name: 'Remove ' + name }).click();
    await expect(page.getByRole('heading', { name: 'Upload Complete!' })).toBeVisible();
  } finally {
    await page.context().setOffline(false);
    await deleteDocument(page, id);
  }
});

test('a file with no text says so everywhere, and can still be opened', async ({ page }) => {
  const proof = evidence(page, 'library-care');
  const paper = await page.context().newPage();
  await paper.setContent('<main></main>');
  const pdf = await paper.pdf();
  await paper.close();
  const title = unique('Blank page');
  const image = unique('Blank photo');
  const ids: string[] = [];
  try {
    ids.push(await store(page, title + '.pdf', 'application/pdf', pdf), await store(page, image + '.png', 'image/png', await textImage(page, [''])));
    for (const id of ids) await waitProcessed(page, id);
    const stored = (await api<Doc>(page, `/api/v1/documents/${ids[0]}`)).body;
    proof.record('blank-stored', { status: stored.processing_status, raw_text: stored.raw_text });
    expect([stored.processing_status, stored.raw_text]).toEqual(['complete', null]);

    await goInApp(page, '/app/documents');
    for (const name of [title, image]) {
      await expect(row(page, name).getByText('No text found')).toBeVisible({ timeout: 15_000 });
      await expect(row(page, name).getByRole('button', { name: 'Try again' })).toHaveCount(0);
    }
    await proof.shot('no-text-list');
    await page.getByRole('button', { name: 'Filter by status' }).click();
    const option = page.getByRole('menuitemcheckbox', { name: /No text found/ });
    await expect(option).toContainText('2');
    await fits(page, proof.shot, 'no-text-filter', option);
    await option.click();
    await page.keyboard.press('Escape');
    await expect(row(page, title)).toBeVisible();
    await page.getByRole('button', { name: 'Actions for ' + title }).click();
    const last = phone() ? page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }) : page.getByRole('menuitem', { name: 'Delete', exact: true });
    await expect(last).toBeVisible();
    await expect(page.getByText('Read details again')).toHaveCount(0);
    await proof.shot('no-text-actions');
    await page.keyboard.press('Escape');
    await goInApp(page, '/app');
    const chip = page.getByRole('link', { name: new RegExp(title) });
    await expect(chip).toContainText('No text found');
    await fits(page, proof.shot, 'no-text-overview', chip);
    const own = page.viewportSize()!;
    // The bell is a panel on desktop and a sheet below it, so it is opened afresh at each size.
    for (const [width, height] of phone() ? [[own.width, own.height], [320, 700]] : [[own.width, own.height], [820, 1180], [1920, 1080]]) {
      // The page first: an open bell that turns into a sheet changes the history, which can cancel a page load.
      await page.goto('/app');
      await page.setViewportSize({ width, height });
      await expect(chip).toBeVisible();
      await page.getByRole('button', { name: 'Notifications' }).first().click();
      await expect(page.getByRole('listitem').filter({ hasText: title }).filter({ hasText: 'No text found' }).last()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await proof.shot('no-text-bell' + (width === own.width ? '' : `-${width}x${height}`));
    }
    await page.setViewportSize(own);
    await page.goto(`/app/documents/${ids[0]}`);
    const message = page.getByText('No text was found in this file.', { exact: false });
    await expect(message).toHaveText("No text was found in this file. You can view and download it, but search and DocBot can't use it. If it is a scan, try a clearer one.");
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    await fits(page, proof.shot, 'no-text-document', message);
  } finally {
    for (const id of ids) await deleteDocument(page, id);
  }
});

test('the original downloads under its title, and asks for a new link when its own is old', async ({ page }) => {
  const proof = evidence(page, 'library-care');
  const image = await textImage(page, ['Community garden', 'Planting schedule']);
  const id = await store(page, 'garden.dat', 'image/png', image);
  try {
    await waitProcessed(page, id);
    const title = 'AC/DC "live": 50% off \u{1F525} été';
    await api(page, `/api/v1/documents/${id}`, { method: 'PATCH', body: { title } });
    await goInApp(page, `/app/documents/${id}`);
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    const reads: string[] = [];
    page.on('request', request => { if (request.url().endsWith(`/api/v1/documents/${id}`)) reads.push(request.method()); });
    async function download() {
      const started = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download' }).click();
      const file = await started;
      expect(readFileSync(await file.path()).equals(image)).toBe(true);
      return file.suggestedFilename();
    }
    const first = await download();
    expect(first).toBe('AC-DC -live-- 50% off \u{1F525} été.png');
    expect(page.context().pages()).toHaveLength(1);
    expect(reads).toEqual([]);
    await page.getByRole('button', { name: 'Preview' }).click();
    const original = page.getByRole('img', { name: title });
    await expect.poll(() => original.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    const shown = await original.getAttribute('src');
    await proof.shot('original-preview');

    // Eleven minutes later by this page's clock.
    await page.clock.setSystemTime(Date.now() + 11 * 60_000);
    await expect(original).toHaveAttribute('src', shown!);
    await page.context().setOffline(true);
    await page.getByRole('button', { name: 'Download' }).click();
    await expect(toast(page, 'Could not open the original. Try again.')).toBeVisible();
    await clearOf(page, page.getByRole('button', { name: 'Download' }));
    await page.getByRole('button', { name: 'Summary' }).click();
    await page.getByRole('button', { name: 'Preview' }).click();
    const problem = page.getByRole('main').getByText('Could not open the original. Try again.', { exact: true });
    await expect(problem).toBeVisible();
    await expect(toast(page, 'Could not open the original. Try again.')).toHaveCount(0);
    await fits(page, proof.shot, 'original-failed', problem);
    await page.context().setOffline(false);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(original).toBeVisible();
    await expect(toast(page, 'Could not open the original. Try again.')).toHaveCount(0);
    expect(reads.length, 'a new link was asked for').toBeGreaterThan(0);
    const before = reads.length;
    const second = await download();
    const asked = reads.length;
    expect(reads.length).toBe(before);
    proof.record('downloads', { first, second, new_links_asked_for: asked });

    // The library's quick preview, once the list has been open as long.
    await goInApp(page, '/app/documents');
    await expect(row(page, title)).toBeVisible();
    await page.clock.setSystemTime(Date.now() + 22 * 60_000);
    await page.context().setOffline(true);
    await choose(page, title, 'Preview');
    const quick = page.getByRole('dialog', { name: 'Preview of ' + title });
    await expect(quick.getByText('Could not open the original. Try again.')).toBeVisible();
    await proof.shot('quick-preview-failed');
    await page.context().setOffline(false);
    await quick.getByRole('button', { name: 'Try again' }).click();
    await expect(quick.getByRole('img', { name: title })).toBeVisible();
    await proof.shot('quick-preview');
  } finally {
    await page.context().setOffline(false);
    await deleteDocument(page, id);
  }
});

test('a star and a name are the same in the list and on the page', async ({ page }) => {
  const proof = evidence(page, 'library-care');
  const title = unique('Kettle receipt');
  const id = await store(page, title + '.png', 'image/png', await textImage(page, ['Kettle receipt', 'Paid in full']));
  const stored = async () => (await api<Doc>(page, `/api/v1/documents/${id}`)).body;
  try {
    await waitProcessed(page, id);
    const name = (await stored()).title;
    await goInApp(page, `/app/documents/${id}`);
    const add = page.getByRole('button', { name: 'Add to favourites' });
    const remove = page.getByRole('button', { name: 'Remove from favourites' });
    // Two quick presses, then a third: starred is what shows and what is saved.
    await add.click();
    await remove.click();
    await add.click();
    await expect(toast(page, 'Added to favourites').first()).toBeVisible();
    await expect.poll(async () => (await stored()).is_favourite).toBe(true);
    await page.waitForTimeout(1000);
    expect((await stored()).is_favourite).toBe(true);
    await expect(remove).toBeVisible();
    await goInApp(page, '/app/documents');
    await expect(row(page, name).getByText('Starred')).toBeAttached();
    await proof.shot('star-in-list');
    const renamed = unique('Kettle, renamed');
    await choose(page, name, 'Rename');
    await page.getByLabel('Document title').fill(renamed);
    await page.getByLabel('Document title').press('Enter');
    await row(page, renamed).getByRole('link', { name: renamed }).click();
    await expect(page.getByRole('heading', { level: 1, name: renamed })).toBeVisible();
    await expect(remove).toBeVisible();
    await page.context().setOffline(true);
    await remove.click();
    await expect(toast(page, 'Could not update favourites. Try again.')).toBeVisible();
    await expect(page.locator('.toast-stack')).not.toContainText('to favourites');
    await expect(remove).toBeVisible();
    await clearOf(page, remove);
    await proof.shot('star-not-saved');
    await page.getByRole('button', { name: 'Add tag' }).click();
    const tag = page.getByPlaceholder('Tag name…');
    await tag.fill('Kitchen');
    await tag.press('Enter');
    await expect(toast(page, 'Could not add the tag. Try again.')).toBeVisible();
    await expect(tag).toHaveValue('Kitchen');
    await clearOf(page, tag);
    await proof.shot('tag-not-added');
    await page.context().setOffline(false);
    await tag.press('Enter');
    const taken = page.getByRole('button', { name: 'Remove Kitchen' });
    await expect(taken).toBeVisible();
    await page.context().setOffline(true);
    await taken.click();
    await expect(toast(page, 'Could not remove the tag. Try again.')).toBeVisible();
    await expect(taken).toBeVisible();
    await clearOf(page, taken);
    await proof.shot('tag-not-removed');
    await page.context().setOffline(false);
    proof.record('star-and-name', await stored().then(({ title, is_favourite }) => ({ title, is_favourite })));
    expect(await stored()).toMatchObject({ title: renamed, is_favourite: true });
  } finally {
    await page.context().setOffline(false);
    await deleteDocument(page, id);
  }
});

for (const [how, leave] of [
  ['reloaded', (page: Page) => page.reload()],
  ['closed', async (page: Page) => { await page.close({ runBeforeUnload: false }); }],
  ['left with a link and Back', async (page: Page) => { await page.goto('about:blank'); await page.goBack(); }],
  ['reloaded with an expired sign-in', (page: Page) => page.reload()],
] as const) {
  test(`deletes waiting for Undo are kept when the page is ${how}`, async ({ page: first, context }) => {
    let page = first;
    const proof = evidence(page, 'library-care');
    const picture = await textImage(page, ['Paid in full']);
    const names = ['Undone', 'First', 'Second'].map(unique);
    const ids: string[] = [];
    for (const name of names) ids.push(await store(page, name + '.png', 'image/png', picture));
    for (const id of ids) await waitProcessed(page, id);
    const status = async (id: string) => (await api(page, `/api/v1/documents/${id}`)).status;
    try {
      for (const [i, id] of ids.entries()) await api(page, `/api/v1/documents/${id}`, { method: 'PATCH', body: { title: names[i] } });
      await goInApp(page, '/app/documents');
      for (const name of names) await expect(row(page, name)).toBeVisible();
      if (how.includes('expired')) await page.evaluate(() => {
        // The same account in a token that has ended. The server refuses it, so only a renewed one can delete.
        const [head, body, sign] = localStorage.getItem('token')!.split('.');
        const claims = { ...JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/'))), exp: Math.floor(Date.now() / 1000) - 60 };
        localStorage.setItem('token', [head, btoa(JSON.stringify(claims)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'), sign].join('.'));
      });
      const sent: string[] = [];
      context.on('request', request => { if (/bulk\/delete$/.test(request.url()) || request.method() === 'DELETE') sent.push(request.method() + ' ' + new URL(request.url()).pathname); });
      await choose(page, names[0], 'Delete');
      await page.getByRole('button', { name: 'Undo', exact: true }).click();
      await expect(row(page, names[0])).toBeVisible();
      await choose(page, names[1], 'Delete');
      await choose(page, names[2], 'Delete');
      await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(2);
      if (how === 'reloaded') await proof.shot('deletes-waiting');
      await leave(page);
      if (page.isClosed()) { page = await context.newPage(); await page.goto('/app/documents'); }
      await expect.poll(() => status(ids[1])).toBe(404);
      expect(await status(ids[2])).toBe(404);
      expect(await status(ids[0])).toBe(200);
      await page.waitForTimeout(5500);
      expect(await status(ids[0])).toBe(200);
      await expect(row(page, names[0])).toBeVisible();
      await expect(row(page, names[1])).toHaveCount(0);
      if (how === 'reloaded') await proof.shot('deletes-kept-after-reload');
      proof.record(`deletes-${how.replace(/\W+/g, '-')}`, { sent, undone: await status(ids[0]), deleted: [await status(ids[1]), await status(ids[2])] });
      expect(sent.length).toBeLessThanOrEqual(1);
    } finally {
      for (const id of ids) await deleteDocument(page, id);
    }
  });
}

test('a folder is deleted only after a question, and two cannot share a name', async ({ page }) => {
  const proof = evidence(page, 'library-care');
  const folder = unique('Energy');
  const id = await store(page, 'in-a-folder.png', 'image/png', await textImage(page, ['Paid in full']));
  const folders = async () => (await api<{ id: string; name: string }[]>(page, '/api/v1/categories')).body;
  const open = async () => { if (!await page.getByRole('button', { name: 'New Folder' }).isVisible()) await page.getByText('Folders', { exact: true }).click(); };
  try {
    await waitProcessed(page, id);
    const made = (await api<{ id: string }>(page, '/api/v1/categories', { method: 'POST', body: { name: folder } })).body;
    await api(page, `/api/v1/documents/${id}`, { method: 'PATCH', body: { category_id: made.id } });
    await page.goto('/app/documents');
    await open();
    await page.getByRole('button', { name: 'New Folder' }).click();
    await page.getByLabel('Folder name').fill(` ${folder.toUpperCase()} `);
    await page.getByRole('button', { name: 'Create' }).click();
    await expect(toast(page, 'You already have a folder with that name.')).toBeVisible();
    await proof.shot('folder-name-taken');
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await open();
    await page.getByRole('button', { name: 'Delete folder ' + folder }).click();
    await expect(question(page)).toContainText(`Delete the folder ${folder}? Its 1 document stays in your library.`);
    await fits(page, proof.shot, 'folder-question', question(page));
    await question(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(question(page)).toHaveCount(0);
    expect((await folders()).map(f => f.name)).toContain(folder);
    await page.context().setOffline(true);
    await open();
    await page.getByRole('button', { name: 'Rename folder ' + folder }).click();
    await page.getByLabel('Folder name').press('Enter');
    await expect(toast(page, 'Could not rename folder. Try again.')).toBeVisible();
    await proof.shot('folder-not-renamed');
    await page.context().setOffline(false);
    await page.getByLabel('Folder name').press('Enter');
    await expect(page.getByLabel('Folder name')).toHaveCount(0);
    await expect(toast(page, 'Could not rename folder. Try again.')).toHaveCount(0);
    await page.context().setOffline(true);
    await open();
    await page.getByRole('button', { name: 'Delete folder ' + folder }).click();
    await question(page).getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(toast(page, 'Could not delete the folder. Try again.')).toBeVisible();
    await proof.shot('folder-not-deleted');
    await page.context().setOffline(false);
    await open();
    await page.getByRole('button', { name: 'Delete folder ' + folder }).click();
    await question(page).getByRole('button', { name: 'Delete', exact: true }).click();
    await expect.poll(async () => (await folders()).map(f => f.name)).not.toContain(folder);
    expect((await api(page, `/api/v1/documents/${id}`)).status).toBe(200);
    proof.record('folder-deleted', { folders: await folders(), document: 200 });
  } finally {
    await page.context().setOffline(false);
    for (const f of await folders()) if (f.name === folder) await api(page, '/api/v1/categories/' + f.id, { method: 'DELETE' });
    await deleteDocument(page, id);
  }
});

test('a correction is refused for any bill but the one it was made on', async ({ page }) => {
  const proof = evidence(page, 'library-care');
  // The labels are there and the values are not, so both reviews are the same.
  const unread = await textImage(page, ['Electricity bill', 'Total amount due: see overleaf', 'Payment due date: see overleaf']);
  const ids = [await store(page, unique('unread-a') + '.png', 'image/png', unread), await store(page, unique('unread-b') + '.png', 'image/png', unread)];
  const saved = async (id: string) => (await api<{ confirmed_bill: { amount_due: string } | null }>(page, `/api/v1/documents/${id}`)).body.confirmed_bill?.amount_due ?? null;
  try {
    for (const id of ids) await waitProcessed(page, id);
    const reviews = await Promise.all(ids.map(async id => (await api<Doc>(page, `/api/v1/documents/${id}`)).body.bill_review));
    expect(reviews[0]).not.toBeNull();
    expect(reviews[1]).toEqual(reviews[0]);
    await goInApp(page, `/app/documents/${ids[1]}`);
    const review = page.getByRole('region', { name: 'Bill review' });
    await expect(review).toBeVisible();
    async function confirm() {
      if (await review.getByRole('button', { name: 'Review and confirm' }).isVisible()) {
        await review.getByRole('button', { name: 'Review and confirm' }).click();
        await review.getByLabel('Amount due (€)').fill('45.00');
        await review.getByLabel('Due date').fill('2027-01-10');
        await review.getByLabel('Billing period start').fill('2026-12-01');
        await review.getByLabel('Billing period end').fill('2026-12-31');
        await review.getByRole('button', { name: 'Check values' }).click();
      }
      const answer = page.waitForResponse(r => r.url().endsWith('/bill-revisions'));
      await review.getByRole('button', { name: 'Confirm and save' }).click();
      return (await answer).status();
    }
    // Only the request is changed, to what another page would send. The server's answers are its own.
    const change = (edit: (body: Record<string, unknown>) => void) => page.route('**/bill-revisions', async route => {
      const body = route.request().postDataJSON();
      edit(body);
      await route.continue({ postData: JSON.stringify(body) });
    }, { times: 1 });
    await change(body => { delete body.document_id; });
    expect(await confirm()).toBe(422);
    await expect(review.getByRole('alert')).toHaveText('Reload the page, then confirm again.');
    await review.getByRole('alert').scrollIntoViewIfNeeded();
    await proof.shot('confirm-from-an-old-page');
    await change(body => { body.document_id = ids[0]; });
    expect(await confirm()).toBe(409);
    await expect(review.getByRole('alert')).toHaveText('This correction was made on another bill. Nothing was saved.');
    await review.getByRole('alert').scrollIntoViewIfNeeded();
    await proof.shot('confirm-for-another-bill');
    expect([await saved(ids[0]), await saved(ids[1])]).toEqual([null, null]);
    expect(await confirm()).toBe(201);
    expect([await saved(ids[0]), await saved(ids[1])]).toEqual([null, '45.00']);
    proof.record('saved-amounts', { other: await saved(ids[0]), confirmed: await saved(ids[1]) });
  } finally {
    for (const id of ids) await deleteDocument(page, id);
  }
});

test('the longest names without a space fit everywhere they show', async ({ page }) => {
  const proof = evidence(page, 'library-care');
  const id = await store(page, 'long.png', 'image/png', await textImage(page, ['Paid in full']));
  const tail = String(Date.now());
  const title = 'T'.repeat(255 - tail.length) + tail;
  const folder = 'F'.repeat(100 - tail.length) + tail;
  const tagName = 'G'.repeat(50 - tail.length) + tail;
  let folderId = '';
  let chat = '';
  try {
    await waitProcessed(page, id);
    folderId = (await api<{ id: string }>(page, '/api/v1/categories', { method: 'POST', body: { name: folder } })).body.id;
    await api(page, `/api/v1/documents/${id}`, { method: 'PATCH', body: { title, category_id: folderId } });
    await page.goto('/app/documents');
    await expect(row(page, title)).toBeVisible();
    await fits(page, proof.shot, 'longest-title-in-list', page.getByRole('button', { name: 'Actions for ' + title }));
    await page.getByText('Folders', { exact: true }).click();
    const own = page.viewportSize()!;
    for (const [width, height] of phone() ? [[320, 700], [390, 844]] : [[820, 1180], [1920, 1080], [1366, 768]]) {
      await page.setViewportSize({ width, height });
      // Without scrolling: a long name used to push it out of the menu.
      await expect(page.getByRole('button', { name: 'New Folder' }), `New Folder at ${width} px`).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole('button', { name: folder, exact: true })).toHaveAttribute('title', folder);
    }
    await page.setViewportSize(own);
    await page.getByRole('button', { name: 'Delete folder ' + folder }).click();
    await expect(question(page)).toBeVisible();
    await fits(page, proof.shot, 'longest-folder-question', question(page).getByRole('button', { name: 'Cancel' }));
    for (const box of [question(page), question(page).getByText('Delete the folder')]) {
      expect(await box.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'the question is not cut off').toBe(true);
    }
    await question(page).getByRole('button', { name: 'Cancel' }).click();
    await page.goto(`/app/documents/${id}`);
    await page.getByRole('button', { name: 'Add tag' }).click();
    // One character too many: the field takes only fifty.
    await page.getByPlaceholder('Tag name…').pressSequentially(tagName + 'X');
    await page.getByPlaceholder('Tag name…').press('Enter');
    const tag = page.getByRole('button', { name: 'Remove ' + tagName, exact: true });
    await expect(tag).toBeVisible();
    await fits(page, proof.shot, 'longest-title-and-tag', tag);
    chat = (await api<{ id: string }>(page, '/api/v1/conversations', { method: 'POST', body: { title: 'Rent' } })).body.id;
    await page.goto('/app/chats');
    const rename = async () => {
      await page.getByRole('button', { name: /^Conversation options for/ }).first().click();
      await page.getByRole('menuitem', { name: 'Rename' }).click();
      return page.getByRole('textbox', { name: 'Conversation title' });
    };
    let field = await rename();
    await proof.shot('chat-rename');
    await field.fill('');
    await field.pressSequentially('C'.repeat(256));
    await expect(field).toHaveValue('C'.repeat(255));
    await proof.shot('chat-title-limit');
    await page.context().setOffline(true);
    await field.press('Enter');
    await expect(toast(page, 'Could not update the conversation.')).toBeVisible();
    await expect(field).toHaveValue('C'.repeat(255));
    await clearOf(page, field);
    await proof.shot('chat-not-renamed');
    await page.context().setOffline(false);
    await field.press('Enter');
    const renamed = page.getByRole('link', { name: 'C'.repeat(255) });
    await expect(renamed).toBeVisible();
    await expect(toast(page, 'Could not update the conversation.')).toHaveCount(0);
    await fits(page, proof.shot, 'longest-chat-title', renamed);
    expect((await api<{ title: string }>(page, '/api/v1/conversations/' + chat)).body.title).toBe('C'.repeat(255));
    field = await rename();
    await field.press('Escape');
  } finally {
    await page.context().setOffline(false);
    if (chat) await api(page, '/api/v1/conversations/' + chat, { method: 'DELETE' });
    if (folderId) await api(page, '/api/v1/categories/' + folderId, { method: 'DELETE' });
    await deleteDocument(page, id);
    for (const tag of (await api<{ id: string }[]>(page, '/api/v1/tags')).body) await api(page, '/api/v1/tags/' + tag.id, { method: 'DELETE' });
  }
});

test('a page the browser kept carries on after the owner comes back', async ({ page: signedIn, baseURL }) => {
  const name = unique('Kept page');
  const id = await store(signedIn, name + '.png', 'image/png', await textImage(signedIn, ['Paid in full']));
  await waitProcessed(signedIn, id);
  const title = (await api<Doc>(signedIn, `/api/v1/documents/${id}`)).body.title;
  // Playwright turns the back-forward cache off, and its small headless shell never has one. This is its full Chromium,
  // still headless, with the cache on.
  const browser = await chromium.launch({ headless: true, channel: 'chromium', ignoreDefaultArgs: ['--disable-back-forward-cache'] });
  try {
    const context = await browser.newContext({ baseURL, viewport: signedIn.viewportSize()!, storageState: await signedIn.context().storageState() });
    const page = await context.newPage();
    const proof = evidence(page, 'library-care');
    await page.goto('/app/documents');
    await page.evaluate(() => {
      const kept: unknown[] = [];
      Object.assign(window, { kept });
      for (const type of ['pagehide', 'pageshow']) addEventListener(type, e => kept.push([type, (e as PageTransitionEvent).persisted]));
    });
    await choose(page, title, 'Delete');
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
    await page.goto(process.env.E2E_MAILPIT_URL!);
    await page.goBack();
    const kept = await page.evaluate(() => (window as unknown as { kept?: unknown[] }).kept ?? null);
    proof.record('back-forward-cache', { kept });
    expect(kept, 'the browser kept the page').toEqual([['pagehide', true], ['pageshow', true]]);
    await expect.poll(async () => (await api(page, `/api/v1/documents/${id}`)).status).toBe(404);
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
    await page.waitForTimeout(5500);
    await expect(row(page, title)).toHaveCount(0);
    await expect(page.getByText('Failed to delete document')).toHaveCount(0);
    await proof.shot('kept-page-after-back');
  } finally {
    await browser.close();
    await deleteDocument(signedIn, id);
  }
});

test('documents whose files cannot be removed stay, and can be deleted again', async ({ page }) => {
  const proof = evidence(page, 'library-care');
  const picture = await textImage(page, ['Paid in full']);
  const names = ['One', 'Two', 'Three'];
  const ids: string[] = [];
  for (const name of names) ids.push(await store(page, name.toLowerCase() + '.png', 'image/png', picture));
  const storage = verificationContainer('storage');
  try {
    for (const id of ids) await waitProcessed(page, id);
    await page.goto('/app/documents');
    // By keyboard: on a phone an invisible 44 px area covers the box, and Playwright won't click through it.
    for (const name of names) await page.getByRole('checkbox', { name: 'Select ' + name, exact: true }).press('Space');
    await expect(page.getByText('3 selected')).toBeVisible();
    const remove = async () => {
      await page.getByRole('button', { name: 'Delete selected' }).click();
      await page.locator('[role=dialog], [role=alertdialog]').getByRole('button', { name: 'Delete', exact: true }).click();
    };
    execFileSync('docker', ['stop', '-t', '2', storage]);
    try {
      const started = Date.now();
      await remove();
      // One wait for storage, not one for each document.
      await expect(toast(page, "Some documents couldn't be deleted. Try again.")).toBeVisible({ timeout: 16_000 });
      proof.record('storage-down', { documents: names.length, seconds_until_the_message: (Date.now() - started) / 1000 });
      await expect(page.getByText('3 selected')).toBeVisible();
      await proof.shot('some-not-deleted');
      for (const id of ids) expect((await api(page, `/api/v1/documents/${id}`)).status).toBe(200);
    } finally {
      execFileSync('docker', ['start', storage]);
    }
    await expect.poll(() => execFileSync('docker', ['inspect', '-f', '{{.State.Health.Status}}', storage], { encoding: 'utf8' }).trim(), { timeout: 40_000 }).toBe('healthy');
    await remove();
    await expect(toast(page, '3 documents deleted')).toBeVisible({ timeout: 20_000 });
    for (const id of ids) expect((await api(page, `/api/v1/documents/${id}`)).status).toBe(404);
  } finally {
    for (const id of ids) await deleteDocument(page, id);
  }
});

test('a batch and a download end with the session they started in', async ({ page, context }) => {
  const proof = evidence(page, 'library-care');
  const picture = await textImage(page, ['Paid in full']);
  const mine = await store(page, 'before.png', 'image/png', picture);
  await waitProcessed(page, mine);
  const token = await page.evaluate(() => localStorage.getItem('token')!);
  const titles = async (bearer: string) => (await (await page.request.get('/api/v1/documents?limit=1000', { headers: { Authorization: `Bearer ${bearer}` } })).json()).documents as Doc[];
  const before = new Set((await titles(token)).map(doc => doc.id));
  // The document page waits for a new link, in a tab of its own.
  const downloads: string[] = [];
  const reading = await context.newPage();
  reading.on('download', file => downloads.push(file.suggestedFilename()));
  let answerLink!: () => void;
  const linkHeld = new Promise<void>(resolve => { answerLink = resolve; });
  let answerUpload!: () => void;
  const uploadHeld = new Promise<void>(resolve => { answerUpload = resolve; });
  const sent: string[] = [];
  try {
    await reading.goto(`/app/documents/${mine}`);
    await expect(reading.getByRole('button', { name: 'Download' })).toBeVisible();
    await reading.clock.setSystemTime(Date.now() + 11 * 60_000);
    await reading.route(`**/api/v1/documents/${mine}`, async route => { await linkHeld; await route.continue(); });
    await reading.getByRole('button', { name: 'Download' }).click();

    await goInApp(page, '/app/upload');
    await expect(page.getByRole('heading', { name: 'Upload Documents' })).toBeVisible();
    await page.locator('input[type=file]').first().setInputFiles(['one', 'two', 'three'].map(name => ({ name: `batch-${name}.png`, mimeType: 'image/png', buffer: picture })));
    await page.route('**/api/v1/documents', async route => {
      sent.push(route.request().headers().authorization);
      await uploadHeld;
      await route.continue();
    });
    await page.getByRole('main').getByRole('button', { name: 'Upload All (3)' }).click();
    await expect(page.getByText('Uploading')).toBeVisible();
    await page.getByRole('button', { name: 'Remove batch-two.png' }).click();
    await proof.shot('batch-with-one-removed');

    // The next person signs in, in another tab of the same browser.
    const other = await context.newPage();
    await other.goto('/app');
    await other.getByRole('button', { name: /^Account/ }).first().click();
    await other.getByRole('button', { name: 'Log out' }).click();
    await expect(other).toHaveURL(/\/(login)?$/);
    await signIn(other, account(2));
    answerUpload();
    answerLink();
    await page.waitForTimeout(3000);
    expect(sent, 'only the file already on its way was sent, by its own owner').toEqual([`Bearer ${token}`]);
    expect(downloads).toEqual([]);
    const theirs = await other.evaluate(() => localStorage.getItem('token')!);
    expect((await titles(theirs)).map(doc => doc.title)).toEqual([]);
    for (const tab of [page, reading, other]) await expect(tab.getByText(/batch-|before/i)).toHaveCount(0);
    await proof.shot('next-account-sees-nothing');
    const added = (await titles(token)).filter(doc => !before.has(doc.id));
    proof.record('session-end', { sent: sent.length, downloads, next_account: (await titles(theirs)).length, first_account_added: added.length });
    expect(added.length).toBeLessThanOrEqual(1);
  } finally {
    answerUpload();
    answerLink();
    for (const doc of await titles(token)) if (!before.has(doc.id) || doc.id === mine) {
      await page.request.delete(`/api/v1/documents/${doc.id}`, { headers: { Authorization: `Bearer ${token}` } });
    }
  }
});

test('messages keep their place, and leave a control at the bottom of a phone clear', async ({ page }) => {
  const proof = evidence(page, 'library-care');
  const picture = await textImage(page, ['Paid in full']);
  const names = ['Undo me', 'Star me'];
  const ids: string[] = [];
  ids.push(await store(page, names[0] + '.png', 'image/png', picture));
  // A bill, because its panels push the tags far enough down to scroll them to the bottom.
  ids.push(await store(page, names[1] + '.png', 'image/png', await textImage(page, billLines())));
  const place = () => page.locator('.toast-stack').evaluate((stack: HTMLElement) => stack.dataset.place);
  try {
    for (const [i, id] of ids.entries()) {
      await waitProcessed(page, id);
      await api(page, `/api/v1/documents/${id}`, { method: 'PATCH', body: { title: names[i] } });
    }
    await page.goto('/app/documents');
    await choose(page, names[0], 'Delete');
    const undo = page.locator('.toast-stack > [data-toast]').filter({ hasText: 'Undo me' });
    await expect(undo).toBeVisible();
    await page.waitForTimeout(500); // its entrance
    const button = undo.getByRole('button', { name: 'Undo', exact: true });
    const where = await button.boundingBox();
    await page.context().setOffline(true);
    await choose(page, names[1], 'Star');
    await expect(toast(page, 'Could not update favourites. Try again.')).toBeVisible();
    await page.waitForTimeout(500);
    expect(await button.boundingBox(), 'a second message does not move Undo').toEqual(where);
    await proof.shot('undo-keeps-its-place');
    await page.context().setOffline(false);
    await button.click();
    await expect(row(page, names[0])).toBeVisible();

    if (!phone()) return;
    const own = page.viewportSize()!;
    for (const [width, height] of [[own.width, own.height], [320, 700]]) {
      await page.setViewportSize({ width, height });
      await page.goto(`/app/documents/${ids[1]}`);
      await page.getByRole('button', { name: 'Add tag' }).click();
      const field = page.getByPlaceholder('Tag name…');
      await field.fill('Kitchen');
      // Scroll the page's own pane until the field is just above the menu.
      await field.evaluate(el => {
        let pane = el.parentElement!;
        while (!/auto|scroll/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement!;
        pane.scrollTop += el.getBoundingClientRect().bottom - pane.getBoundingClientRect().bottom + 12;
      });
      await page.context().setOffline(true);
      await field.press('Enter');
      await expect(toast(page, 'Could not add the tag. Try again.')).toBeVisible();
      await page.waitForTimeout(500);
      const at = await field.boundingBox();
      expect(await place(), `the field is at ${JSON.stringify(at)}`).toBe('top');
      await clearOf(page, field);
      await page.getByRole('button', { name: 'Share' }).click({ trial: true }).then(() => 'free', () => 'covered').then(share => proof.record(`one-message-share-${width}`, { share }));
      await page.getByRole('button', { name: 'Share' }).dispatchEvent('click');
      await expect(page.locator('.toast-stack > [data-toast]')).toHaveCount(2);
      await page.waitForTimeout(500);
      const boxes = async (name: string | RegExp) => (await page.getByRole('main').getByRole('button', { name }).first().boundingBox())!;
      const messages = await page.locator('.toast-stack > [data-toast]').evaluateAll(all => all.map(el => { const r = el.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; }));
      const controls: Record<string, number[]> = {};
      for (const name of ['Add to favourites', 'Download', 'Share', 'Delete document']) { const b = await boxes(name); controls[name] = [Math.round(b.y), Math.round(b.y + b.height)]; }
      proof.record(`messages-at-the-top-${width}`, { messages, controls, field: await field.boundingBox() });
      await proof.shot('messages-at-the-top' + (width === own.width ? '' : `-${width}x${height}`));
      await page.context().setOffline(false);
    }
    // The Overview makes room at its end for a message at the bottom. With one at the top there is nothing to make room for.
    await page.setViewportSize({ width: 390, height: 420 });
    await page.goto('/app');
    const check = page.getByRole('button', { name: 'Check now' });
    await expect(check).toBeVisible();
    await page.waitForTimeout(500);
    const canvas = page.locator('.vault-canvas');
    const length = await canvas.evaluate(el => el.scrollHeight);
    // Bring the button to just above the menu.
    await check.evaluate(el => { const pane = el.closest('.vault-canvas')!; pane.scrollTop += el.getBoundingClientRect().bottom - pane.getBoundingClientRect().bottom + 8; });
    await check.dispatchEvent('pointerdown');
    await check.dispatchEvent('click');
    await expect(page.locator('.toast-stack > [data-toast]')).toHaveCount(1);
    await page.waitForTimeout(500);
    const seen = { place: await place(), before: length, with_the_message: await canvas.evaluate(el => el.scrollHeight), button: await check.boundingBox() };
    proof.record('overview-with-a-message-at-the-top', seen);
    expect(seen.place).toBe('top');
    expect(seen.with_the_message).toBe(length);
    await proof.shot('overview-message-at-the-top');
  } finally {
    await page.context().setOffline(false);
    for (const id of ids) await deleteDocument(page, id);
  }
});
