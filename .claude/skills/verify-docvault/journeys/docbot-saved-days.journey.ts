// Feature: DocBot uses the days saved in Settings when a reminder request gives none (features/docbot-ask.md).
import { dublinDate } from '../../../../frontend/e2e/dublinDate';
import { type Page } from '@playwright/test';
import { account, api, billLines, deleteDocument, evidence, expect, goInApp, signIn, skipOnboarding, test, textImage, waitProcessed } from './support';

type Doc = { title: string; bill_review: unknown; reminder_proposals: { reminder: unknown; details: { days_before_due: number; remind_on: string } }[] };

/** Precondition only: a confirmed bill, uploaded and confirmed through the API. */
async function confirmedBill(page: Page, name: string, due: { iso: string; text: string }, keep: string[]) {
  const image = await textImage(page, billLines(due.text));
  const id = await page.evaluate(async ({ bytes, name }) => {
    const form = new FormData();
    form.append('file', new File([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))], `${name}.png`, { type: 'image/png' }));
    const response = await fetch('/api/v1/documents', { method: 'POST', body: form, headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    if (response.status !== 201) throw new Error(`upload ${response.status}: ${await response.text()}`);
    return (await response.json()).id as string;
  }, { bytes: image.toString('base64'), name });
  keep.push(id);
  await waitProcessed(page, id);
  const { body } = await api<Doc>(page, `/api/v1/documents/${id}`);
  const confirmed = await api(page, `/api/v1/documents/${id}/bill-revisions`, { method: 'POST', body: {
    document_id: id, amount_due: '123.47', due_date: due.iso, billing_period_start: '2026-10-01', billing_period_end: '2026-10-31', base_revision: 0, reviewed: body.bill_review,
  } });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(201);
  return { id, title: body.title };
}

async function ask(page: Page, title: string) {
  await page.getByPlaceholder('Message DocBot').fill(`Remind me about the ${title}`);
  await page.getByRole('button', { name: 'Send message' }).click();
}

/** The dates one test uses, worked out once, so a run that crosses midnight in Ireland still compares the same ones. */
const dates = () => ({ due: dublinDate(20), remindOn: dublinDate(18), tomorrow: dublinDate(1), today: dublinDate(0), yesterday: dublinDate(-1) });

const usedText = 'Used your setting: remind 2 days before the due date.';
const cappedText = (today: string) => `Your setting is 2 days before, but the bill is due sooner, so the reminder is for ${today}.`;
const overdueText = (title: string, due: string) => `${title} was due on ${due}, so the date for a reminder before it has already passed.`;

const steps = (page: Page) => page.locator('details[data-steps]').last();
/** The chat scrolls smoothly to a new reply, so wait until its steps stop moving before a shot. */
async function settled(page: Page) {
  let last: number | undefined;
  await expect.poll(async () => {
    const y = (await steps(page).boundingBox())?.y;
    const still = y !== undefined && y === last;
    last = y;
    return still;
  }, { intervals: [300] }).toBe(true);
}

const question = (title: string, due: string) => `How many days before ${title} is due should I remind you? It's due on ${due}.`;

/** Ask in a document's own Ask AI chat. */
async function askInPanel(page: Page, id: string, text = 'Remind me about this bill') {
  await goInApp(page, `/app/documents/${id}`);
  await page.getByRole('button', { name: 'Ask AI' }).click();
  const box = page.getByPlaceholder('Ask a question about this document...');
  await expect(box).toBeEnabled();
  await box.fill(text);
  await box.press('Enter');
}

async function cleanUp(page: Page, ids: string[]) {
  // Both accounts are disposable and each test starts with no chat, so every chat here is this test's.
  const { body } = await api<{ id: string }[]>(page, '/api/v1/conversations');
  for (const chat of body) await api(page, `/api/v1/conversations/${chat.id}`, { method: 'DELETE' });
  for (const id of ids) await deleteDocument(page, id);
}

test('DocBot asks how many days when no setting is saved', async ({ page }) => {
  const proof = evidence(page, 'docbot-saved-days-not-saved');
  await skipOnboarding(page);
  await signIn(page, account(1)); // no journey saves household settings on account 1
  const ids: string[] = [];
  try {
    expect((await api<{ saved: boolean }>(page, '/api/v1/household/preferences')).body.saved).toBe(false);
    const { due } = dates();
    const bill = await confirmedBill(page, 'city-electric-bill', due, ids);
    await goInApp(page, '/app/ask');
    await ask(page, bill.title);
    await expect(page.getByText(question(bill.title, due.text), { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(steps(page).getByRole('listitem').last()).toHaveText('Asked how many days before the due date.');
    await settled(page);
    await proof.shot('asks');
    await askInPanel(page, bill.id);
    await expect(page.getByText(question(bill.title, due.text), { exact: true })).toBeVisible({ timeout: 30_000 });
    await settled(page);
    await proof.shot('asks-in-panel');
    expect((await api<Doc>(page, `/api/v1/documents/${bill.id}`)).body.reminder_proposals).toHaveLength(0);
  } finally {
    await cleanUp(page, ids);
  }
});

test('DocBot uses the saved setting, caps it for a bill due sooner, and stops for an overdue bill', async ({ page }) => {
  const proof = evidence(page, 'docbot-saved-days');
  await skipOnboarding(page);
  await signIn(page, account(2));
  const { due, remindOn, tomorrow, today, yesterday } = dates();
  const ids: string[] = [];
  try {
    const later = await confirmedBill(page, 'city-electric-bill', due, ids);
    const soon = await confirmedBill(page, 'river-gas-bill', tomorrow, ids);
    const overdue = await confirmedBill(page, 'hill-water-bill', yesterday, ids);

    await goInApp(page, '/app/settings?tab=household');
    await page.getByLabel('Remind me before a bill is due').fill('2');
    const saved = page.waitForResponse(r => r.url().endsWith('/household/preferences') && r.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    expect((await saved).status()).toBe(200);
    await proof.shot('setting-saved');

    await goInApp(page, '/app/ask');
    const cards = page.getByRole('region', { name: 'Reminder proposal' });
    await ask(page, later.title);
    await expect(cards).toHaveCount(1, { timeout: 30_000 });
    await expect(cards.last().getByRole('button', { name: 'Approve and save' })).toBeEnabled();
    await expect(steps(page).getByRole('listitem').nth(2)).toHaveText(usedText);
    await settled(page);
    await proof.shot('setting-used');
    await steps(page).scrollIntoViewIfNeeded();
    await proof.shot('setting-used-steps');
    if (test.info().project.name === 'desktop') {
      for (const [width, height] of [[820, 1180], [1920, 1080], [1366, 768]]) {
        await page.setViewportSize({ width, height });
        await steps(page).scrollIntoViewIfNeeded();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
        if (width !== 1366) await proof.shot(`setting-used-${width}x${height}`);
      }
    }

    await ask(page, soon.title);
    await expect(cards).toHaveCount(2, { timeout: 30_000 });
    await expect(cards.last().getByRole('button', { name: 'Approve and save' })).toBeEnabled();
    await expect(steps(page).getByRole('listitem').nth(2))
      .toHaveText(cappedText(today.text));
    await settled(page);
    await proof.shot('capped');
    await steps(page).scrollIntoViewIfNeeded();
    await proof.shot('capped-steps');

    await ask(page, overdue.title);
    await expect(page.getByText(overdueText(overdue.title, yesterday.text), { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(steps(page).getByRole('listitem').last()).toHaveText('Stopped: this bill is overdue.');
    await expect(page.getByText(question(overdue.title, yesterday.text), { exact: true })).toHaveCount(0);
    await settled(page);
    await proof.shot('overdue');

    await page.getByRole('button', { name: 'Open bill', exact: true }).last().click();
    await expect(page).toHaveURL(new RegExp(`/app/documents/${overdue.id}`));

    const stored = [];
    for (const bill of [later, soon, overdue]) {
      const { body } = await api<Doc>(page, `/api/v1/documents/${bill.id}`);
      stored.push({ title: bill.title, proposals: body.reminder_proposals.map(p => ({ days: p.details.days_before_due, remind_on: p.details.remind_on, saved: p.reminder !== null })) });
    }
    proof.record('side-effects', stored);
    expect(stored.map(s => s.proposals)).toEqual([
      [{ days: 2, remind_on: remindOn.iso, saved: false }], [{ days: 1, remind_on: today.iso, saved: false }], [],
    ]);
  } finally {
    await cleanUp(page, ids);
  }
});

test("the document's Ask AI panel gives the same replies and steps", async ({ page }) => {
  const proof = evidence(page, 'docbot-saved-days-panel');
  await skipOnboarding(page);
  await signIn(page, account(2));
  const { due, tomorrow, today, yesterday } = dates();
  const ids: string[] = [];
  const card = page.getByRole('region', { name: 'Reminder proposal' });
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  try {
    const later = await confirmedBill(page, 'city-electric-bill', due, ids);
    const soon = await confirmedBill(page, 'river-gas-bill', tomorrow, ids);
    const overdue = await confirmedBill(page, 'hill-water-bill', yesterday, ids);
    const saved = await api(page, '/api/v1/household/preferences', { method: 'PUT', body: { reminder_days_before_due: 2, default_split_rule: 'equal', routines_enabled: true } });
    expect(saved.status).toBe(200);

    await askInPanel(page, later.id);
    await expect(card.getByRole('button', { name: 'Approve and save' })).toBeEnabled({ timeout: 30_000 });
    await expect(steps(page).getByRole('listitem').nth(2)).toHaveText(usedText);
    await settled(page);
    await proof.shot('setting-used');
    const sizes = test.info().project.name === 'desktop' ? [[820, 1180], [1920, 1080], [1366, 768]] : [[390, 844]];
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await steps(page).getByRole('listitem').last().scrollIntoViewIfNeeded();
      await fits();
      await proof.shot(`setting-used-steps-${width}x${height}`);
    }

    await askInPanel(page, soon.id);
    await expect(card.getByRole('button', { name: 'Approve and save' })).toBeEnabled({ timeout: 30_000 });
    await expect(steps(page).getByRole('listitem').nth(2)).toHaveText(cappedText(today.text));
    await settled(page);
    await proof.shot('capped');
    await steps(page).getByRole('listitem').last().scrollIntoViewIfNeeded();
    await fits();
    await proof.shot('capped-steps');

    await askInPanel(page, overdue.id);
    await expect(page.getByText(overdueText(overdue.title, yesterday.text), { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(steps(page).getByRole('listitem').last()).toHaveText('Stopped: this bill is overdue.');
    await settled(page);
    await fits();
    await proof.shot('overdue');

    // The chat never moves to another bill, and says so.
    await askInPanel(page, later.id, `Remind me about the ${soon.title} 2 days before`);
    await expect(page.getByText(`This chat is only about ${later.title}. To set a reminder for another bill, open it first.`, { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(steps(page).getByRole('listitem').last()).toHaveText('Stopped: you named another bill.');
    await settled(page);
    await fits();
    await proof.shot('another-bill');
  } finally {
    await cleanUp(page, ids);
  }
});
