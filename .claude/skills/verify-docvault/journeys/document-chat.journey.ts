// Feature: each document's own Ask AI chat, Recent chats and the full-year rule (features/document-chat.md).
import type { Page } from '@playwright/test';
import { account, api, billLines, deleteDocument, evidence, expect, goInApp, signIn, skipOnboarding, test, textImage, uploadThroughPage, waitProcessed } from './support';

type Chat = { id: string; title: string; document_id: string | null };

const chats = async (page: Page) => (await api<Chat[]>(page, '/api/v1/conversations')).body;
const FITS = [{ name: 'tablet-820', width: 820, height: 1180 }, { name: 'wide-1920', width: 1920, height: 1080 }];

test('two bills with one title keep their own chats, and a bill date needs a full year', async ({ page }) => {
  test.setTimeout(240_000);
  const proof = evidence(page, 'document-chat');
  const project = test.info().project.name;
  const usual = page.viewportSize()!;
  await skipOnboarding(page);
  const images = [];
  for (const euros of ['45.00', '80.10']) images.push(await textImage(page, billLines().map(line => line.replace('123.47', euros))));
  await signIn(page, account(2));

  /** One shot at this project's size and, on desktop, one at each of the other sizes the screen has to fit. */
  const shot = async (name: string, everySize = false) => {
    await proof.shot(name);
    if (!everySize || project !== 'desktop') return;
    for (const size of FITS) {
      await page.setViewportSize(size);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      await proof.shot(`${name}-${size.name}`);
    }
    await page.setViewportSize(usual);
  };
  const openAsk = async (id: string) => {
    await goInApp(page, `/app/documents/${id}`);
    await page.getByRole('button', { name: 'Ask AI' }).click();
    await expect(page.getByPlaceholder('Ask a question about this document...')).toBeEnabled();
  };
  const ask = async (text: string) => {
    await page.getByPlaceholder('Ask a question about this document...').fill(text);
    await page.getByPlaceholder('Ask a question about this document...').press('Enter');
  };
  const main = page.getByRole('main');
  const facts = page.getByRole('region', { name: 'Bill facts' });
  const ids: string[] = [];
  const made: string[] = [];
  try {
    for (const [n, image] of images.entries()) {
      const id = await uploadThroughPage(page, image, `verify-chat-${project}-${n}-${Date.now()}.png`);
      ids.push(id);
      await waitProcessed(page, id);
      // The precondition: both bills are called "Bill".
      expect((await api(page, `/api/v1/documents/${id}`, { method: 'PATCH', body: { title: 'Bill' } })).status).toBe(200);
    }
    const [first, second] = ids;
    await page.reload();

    // Each bill's page answers from its own bill.
    await openAsk(first);
    await ask('How much is this bill?');
    await expect(facts).toContainText('€45.00', { timeout: 30_000 });
    await shot('first-bill-own-answer', true);
    await openAsk(second);
    await expect(main).not.toContainText('€45.00');
    await ask('How much is this bill?');
    await expect(facts).toContainText('€80.10', { timeout: 30_000 });
    await expect(main).not.toContainText('€45.00');
    await shot('second-bill-own-answer');

    // A reply held back until the owner is on the other bill never appears there.
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/v1/conversations/*/messages', async route => { await held; await route.continue(); }, { times: 1 });
    await openAsk(first);
    await expect(facts).toHaveCount(1);
    await ask('When is this bill due?');
    await openAsk(second);
    await expect(facts).toContainText('€80.10');
    const late = page.waitForResponse(r => r.url().endsWith('/messages') && r.request().method() === 'POST');
    release();
    expect((await late).status()).toBe(200);
    await expect(facts).toHaveCount(1);
    await expect(main).not.toContainText('When is this bill due?');
    await expect(main).not.toContainText('€45.00');
    await shot('late-reply-stays-off-the-other-bill');

    // Renaming a bill keeps its chat, with the late reply in it.
    await api(page, `/api/v1/documents/${first}`, { method: 'PATCH', body: { title: 'Renamed bill' } });
    await page.reload();
    await openAsk(first);
    await expect(facts).toHaveCount(2);
    await expect(main).not.toContainText('€80.10');
    await shot('renamed-bill-keeps-its-chat');
    const own = (await chats(page)).filter(chat => chat.document_id);
    expect(own.map(chat => chat.document_id).sort()).toEqual([...ids].sort());
    const mismatch = await api<{ detail: { code: string } }>(page, `/api/v1/conversations/${own[0].id}/messages`,
      { method: 'POST', body: { question: 'Hello', document_id: ids.find(id => id !== own[0].document_id) } });
    expect([mismatch.status, mismatch.body.detail.code]).toEqual([409, 'document_mismatch']);

    // Recent chats lists chats without a document, whatever their titles: a normal one and an old shared one.
    for (const title of ['[urgent] when is my bill due?', '[Bill] Chat']) {
      const { body } = await api<Chat>(page, '/api/v1/conversations', { method: 'POST', body: {} });
      made.push(body.id);
      await api(page, `/api/v1/conversations/${body.id}/messages`, { method: 'POST', body: { question: 'How much is my bill?' } });
      await api(page, `/api/v1/conversations/${body.id}`, { method: 'PATCH', body: { title } });
    }
    await goInApp(page, '/app/chats');
    await expect(main.getByRole('listitem')).toHaveCount(2);
    await expect(main.getByRole('link', { name: '[urgent] when is my bill due?' })).toBeVisible();
    await expect(main.getByRole('link', { name: '[Bill] Chat' })).toBeVisible();
    await shot('recent-chats', true);

    // A pinned chat still says so after a reload.
    if (project === 'desktop') {
      await main.getByRole('link', { name: '[Bill] Chat' }).click();
      await page.getByRole('button', { name: 'Conversation options', exact: true }).click();
      await page.getByText('Pin conversation', { exact: true }).click();
      await page.reload();
      await page.getByRole('button', { name: 'Conversation options', exact: true }).click();
      await expect(page.getByText('Unpin', { exact: true })).toBeVisible();
      await shot('pinned-chat-after-reload');
    }

    // A two-digit year is stopped before the check screen, and nothing is saved.
    await goInApp(page, `/app/documents/${second}`);
    await page.getByRole('button', { name: 'Summary' }).click();
    const review = page.getByRole('region', { name: 'Bill review' });
    await review.getByRole('button', { name: 'Review and confirm' }).click();
    await review.getByLabel('Due date').fill('0027-01-10');
    await review.getByRole('button', { name: 'Check values' }).click();
    await expect(review.getByRole('alert')).toHaveText('Enter a full year, for example 2027.');
    await review.getByRole('alert').scrollIntoViewIfNeeded();
    await shot('full-year-needed', true);
    await review.getByLabel('Due date').fill('2027-01-10');
    await review.getByRole('button', { name: 'Check values' }).click();
    await review.getByRole('button', { name: 'Confirm and save' }).click();
    await expect(review).toContainText('Confirmed · revision 1');
    await expect(review).toContainText('10 January 2027');
    await review.scrollIntoViewIfNeeded();
    await shot('full-year-saved');

    // Deleting a bill deletes its chat and no other.
    await deleteDocument(page, first);
    const left = await chats(page);
    expect(left.map(chat => chat.id).sort()).toEqual([own.find(chat => chat.document_id === second)!.id, ...made].sort());
    proof.record('side-effects', { bills: { first, second }, chatsBefore: own, mismatch: mismatch.body, chatsAfterDeletingFirst: left });
  } finally {
    for (const id of made) await api(page, `/api/v1/conversations/${id}`, { method: 'DELETE' });
    for (const id of ids) await deleteDocument(page, id);
  }
});
