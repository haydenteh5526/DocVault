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
    amount_due: '123.47', due_date: due.iso, billing_period_start: '2026-10-01', billing_period_end: '2026-10-31', base_revision: 0, reviewed: body.bill_review,
  } });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(201);
  return { id, title: body.title };
}

async function ask(page: Page, title: string) {
  await page.getByPlaceholder('Message DocBot').fill(`Remind me about the ${title}`);
  await page.getByRole('button', { name: 'Send message' }).click();
}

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

const QUESTION = 'How many days before the due date should the reminder be?';

async function cleanUp(page: Page, ids: string[]) {
  const conversation = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find(k => k.startsWith('docbot-thread:'));
    return key ? sessionStorage.getItem(key) : null;
  });
  if (conversation) await api(page, `/api/v1/conversations/${conversation}`, { method: 'DELETE' });
  for (const id of ids) await deleteDocument(page, id);
}

test('DocBot asks how many days when no setting is saved', async ({ page }) => {
  const proof = evidence(page, 'docbot-saved-days-not-saved');
  await skipOnboarding(page);
  await signIn(page, account(1)); // no journey saves household settings on account 1
  const ids: string[] = [];
  try {
    expect((await api<{ saved: boolean }>(page, '/api/v1/household/preferences')).body.saved).toBe(false);
    const bill = await confirmedBill(page, 'city-electric-bill', dublinDate(20), ids);
    await goInApp(page, '/app/ask');
    await ask(page, bill.title);
    await expect(page.getByText(QUESTION, { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(steps(page).getByRole('listitem').last()).toHaveText('Asked how many days before the due date.');
    await settled(page);
    await proof.shot('asks');
    expect((await api<Doc>(page, `/api/v1/documents/${bill.id}`)).body.reminder_proposals).toHaveLength(0);
  } finally {
    await cleanUp(page, ids);
  }
});

test('DocBot uses the saved setting, caps it for a bill due sooner, and stops for an overdue bill', async ({ page }) => {
  const proof = evidence(page, 'docbot-saved-days');
  await skipOnboarding(page);
  await signIn(page, account(2));
  const ids: string[] = [];
  try {
    const later = await confirmedBill(page, 'city-electric-bill', dublinDate(20), ids);
    const soon = await confirmedBill(page, 'river-gas-bill', dublinDate(1), ids);
    const overdue = await confirmedBill(page, 'hill-water-bill', dublinDate(-1), ids);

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
    await expect(steps(page).getByRole('listitem').nth(2)).toHaveText('Used your setting: remind 2 days before the due date.');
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
      .toHaveText('Your setting is 2 days before, but the bill is due sooner, so the reminder is for today.');
    await settled(page);
    await proof.shot('capped');
    await steps(page).scrollIntoViewIfNeeded();
    await proof.shot('capped-steps');

    await ask(page, overdue.title);
    const passed = `${overdue.title} was due on ${dublinDate(-1).text}, so the date for a reminder before it has already passed.`;
    await expect(page.getByText(passed, { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(steps(page).getByRole('listitem').last()).toHaveText('Stopped: this bill is overdue.');
    await expect(page.getByText(QUESTION, { exact: true })).toHaveCount(0);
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
      [{ days: 2, remind_on: dublinDate(18).iso, saved: false }], [{ days: 1, remind_on: dublinDate(0).iso, saved: false }], [],
    ]);
  } finally {
    await cleanUp(page, ids);
  }
});
