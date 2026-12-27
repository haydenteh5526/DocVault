// Feature: each document's own Ask AI chat, Recent chats and the full-year rule (features/document-chat.md).
import type { Page } from '@playwright/test';
import { account, api, billLines, deleteDocument, evidence, expect, goInApp, signIn, skipOnboarding, test, textImage, uploadThroughPage, waitProcessed } from './support';

type Chat = { id: string; title: string; document_id: string | null };

const chats = async (page: Page) => (await api<Chat[]>(page, '/api/v1/conversations')).body;
const FITS = [{ name: 'tablet-820', width: 820, height: 1180 }, { name: 'wide-1920', width: 1920, height: 1080 }];

test('two bills with one title keep their own chats, and a bill date needs a full year', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(20_000);
  const proof = evidence(page, 'document-chat');
  const project = test.info().project.name;
  const usual = page.viewportSize()!;
  await skipOnboarding(page);
  const images = [];
  for (const euros of ['45.00', '80.10']) images.push(await textImage(page, billLines().map(line => line.replace('123.47', euros))));
  const leaseImage = await textImage(page, ['Tenancy agreement', 'The tenant pays rent each month.', 'No pets without written consent.']);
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
  const openTab = async (id: string) => {
    await goInApp(page, `/app/documents/${id}`);
    await page.getByRole('button', { name: 'Ask AI' }).click();
  };
  const openAsk = async (id: string) => {
    await openTab(id);
    await expect(page.getByPlaceholder('Ask a question about this document...')).toBeEnabled();
  };
  const ask = async (text: string) => {
    await page.getByPlaceholder('Ask a question about this document...').fill(text);
    await page.getByPlaceholder('Ask a question about this document...').press('Enter');
  };
  const main = page.getByRole('main');
  const facts = page.getByRole('region', { name: 'Bill facts' });
  const writing = page.getByRole('status', { name: 'DocBot is writing' });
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
    // Coming straight back shows the question and the dots again.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openTab(first);
    await expect(main.getByText('When is this bill due?')).toBeVisible();
    await expect(main.locator('[data-writing]')).toBeInViewport();
    await expect(page.getByPlaceholder('Ask a question about this document...')).toBeDisabled();
    // Only the chat scrolls: the dots' hidden text must not make the page taller than the window.
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0);
    await shot('first-bill-is-still-waiting');
    await page.emulateMedia({ reducedMotion: null });
    await openAsk(second);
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
    // Opening a bill's chat again gives the same one.
    const again = await api<Chat>(page, '/api/v1/conversations', { method: 'POST', body: { document_id: first } });
    expect([again.status, again.body.id]).toEqual([200, own.find(chat => chat.document_id === first)!.id]);
    const mismatch = await api<{ detail: { code: string } }>(page, `/api/v1/conversations/${own[0].id}/messages`,
      { method: 'POST', body: { question: 'Hello', document_id: ids.find(id => id !== own[0].document_id) } });
    expect([mismatch.status, mismatch.body.detail.code]).toEqual([409, 'document_mismatch']);

    // A normal chat, and an old shared one: before migration 023 the page sent both bills' questions to one "[Bill] Chat".
    await api(page, `/api/v1/documents/${first}`, { method: 'PATCH', body: { title: 'Bill' } });
    const question = 'How much is this bill?';
    for (const [title, about] of [['[urgent] when is my bill due?', [second]], ['[Bill] Chat', [first, second]]] as const) {
      const { body } = await api<Chat>(page, '/api/v1/conversations', { method: 'POST', body: {} });
      made.push(body.id);
      for (const id of about) await api(page, `/api/v1/conversations/${body.id}/messages`, { method: 'POST', body: { question, document_id: id } });
      await api(page, `/api/v1/conversations/${body.id}`, { method: 'PATCH', body: { title } });
    }
    await goInApp(page, '/app/chats');
    await expect(main.getByRole('listitem')).toHaveCount(2);
    await expect(main.getByRole('link', { name: '[urgent] when is my bill due?' })).toBeVisible();
    await expect(main.getByRole('link', { name: 'Bill chat' })).toBeVisible();
    await shot('recent-chats', true);

    // The old shared chat still holds both answers.
    const openChat = async (name: string) => {
      await goInApp(page, '/app/chats');
      await main.getByRole('link', { name }).click();
      await expect(page.getByText('Loading conversation…')).toHaveCount(0);
    };
    await openChat('Bill chat');
    await expect(facts).toHaveCount(2);
    const firstAmount = facts.first().getByText('Total amount due: EUR 45.00');
    await firstAmount.evaluate(el => el.scrollIntoView({ block: 'start' }));
    await expect(firstAmount).toBeInViewport();
    if (project === 'desktop') await expect(main.getByText('amount due €80.10', { exact: false }).last()).toBeInViewport();
    await shot('old-shared-chat-holds-both-answers');

    // A pinned chat still says so after a reload.
    if (project === 'desktop') {
      const options = page.getByRole('button', { name: 'Conversation options', exact: true });
      await options.click();
      await page.getByText('Pin conversation', { exact: true }).click();
      await page.reload();
      await options.click();
      await expect(page.getByText('Unpin', { exact: true })).toBeVisible();
      await shot('pinned-chat-after-reload');
    }

    // Without smooth scrolling the next shots show the end of each chat, where the question, the dots and the reply are.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // In DocBot too, a reply stays with the chat it was asked in, and so do the dots and the disabled box.
    const box = page.getByPlaceholder('Message DocBot');
    let answer!: () => void;
    const waiting = new Promise<void>(resolve => { answer = resolve; });
    await page.route('**/api/v1/conversations/*/messages', async route => { await waiting; await route.continue(); }, { times: 1 });
    await openChat('[urgent] when is my bill due?');
    await box.fill('Remind me what this chat is about');
    await box.press('Enter');
    await expect(writing).toBeVisible();
    await openChat('Bill chat');
    await expect(facts).toHaveCount(2);
    await expect(writing).toHaveCount(0);
    await expect(box).toBeEnabled();
    await shot('docbot-other-chat-is-not-waiting');
    await openChat('[urgent] when is my bill due?');
    await expect(main.getByText('Remind me what this chat is about')).toBeVisible();
    await expect(writing).toBeVisible();
    await expect(box).toBeDisabled();
    await expect(writing).toBeInViewport();
    await shot('docbot-own-chat-is-still-waiting');
    await openChat('Bill chat');
    const kept = page.waitForResponse(r => r.url().endsWith('/messages') && r.request().method() === 'POST');
    answer();
    expect((await kept).status()).toBe(200);
    await expect(main.getByText('Remind me what this chat is about')).toHaveCount(0);
    await openChat('[urgent] when is my bill due?');
    await expect(main.getByText('Remind me what this chat is about')).toHaveCount(1);
    await expect(main.locator('[data-message]')).toHaveCount(4);
    await expect(writing).toHaveCount(0);
    await expect(main.locator('[data-message]').last()).toBeInViewport();
    await shot('docbot-reply-in-its-own-chat');
    await page.emulateMedia({ reducedMotion: null });

    // A document that is not a bill says how to ask about one.
    const lease = await uploadThroughPage(page, leaseImage, `verify-chat-${project}-lease-${Date.now()}.png`);
    ids.push(lease);
    await waitProcessed(page, lease);
    await api(page, `/api/v1/documents/${lease}`, { method: 'PATCH', body: { title: 'Tenancy lease' } });
    await page.reload();
    await openAsk(lease);
    await ask('Remind me two days before the bill is due');
    await expect(main.getByText('To ask about a bill, open it first.', { exact: false })).toBeVisible({ timeout: 30_000 });
    await expect(main.getByRole('button', { name: 'Open bill' })).toHaveCount(0);
    await shot('not-a-bill-reply');

    // A two-digit year is stopped under its own field, and nothing is saved.
    const openReview = async (id: string) => {
      await goInApp(page, `/app/documents/${id}`);
      await page.getByRole('button', { name: 'Summary' }).click();
      await expect(review).toContainText(id === second ? '€80.10' : '€45.00');
    };
    const review = page.getByRole('region', { name: 'Bill review' });
    const due = review.getByLabel('Due date');
    await openReview(first);
    await openReview(second);
    await review.getByRole('button', { name: 'Review and confirm' }).click();
    await due.fill('0027-01-10');
    await review.getByRole('button', { name: 'Check values' }).click();
    const alert = review.getByRole('alert');
    await expect(alert).toHaveText('Enter a full year, for example 2027.');
    await expect(due).toBeFocused();
    await expect(due).toBeInViewport({ ratio: 1 });
    await expect(alert).toBeInViewport({ ratio: 1 });
    await shot('full-year-needed', true);

    // The open correction does not follow the owner to the other bill.
    await openReview(first);
    await expect(review.getByRole('button', { name: 'Review and confirm' })).toBeVisible();
    await expect(review.getByRole('textbox')).toHaveCount(0);
    await review.scrollIntoViewIfNeeded();
    await shot('no-correction-on-the-other-bill');

    await openReview(second);
    await review.getByRole('button', { name: 'Review and confirm' }).click();
    await due.fill('2027-01-10');
    await review.getByRole('button', { name: 'Check values' }).click();
    await review.getByRole('button', { name: 'Confirm and save' }).click();
    await expect(review).toContainText('Confirmed · revision 1');
    await expect(review).toContainText('10 January 2027');
    await review.scrollIntoViewIfNeeded();
    await shot('full-year-saved');

    // Deleting a bill deletes its chat and no other.
    await deleteDocument(page, lease);
    await deleteDocument(page, first);
    const left = await chats(page);
    expect(left.map(chat => chat.id).sort()).toEqual([own.find(chat => chat.document_id === second)!.id, ...made].sort());
    proof.record('side-effects', { bills: { first, second }, chatsBefore: own, mismatch: mismatch.body, chatsAfterDeletingFirst: left });
  } finally {
    for (const id of made) await api(page, `/api/v1/conversations/${id}`, { method: 'DELETE' });
    for (const id of ids) await deleteDocument(page, id);
  }
});
