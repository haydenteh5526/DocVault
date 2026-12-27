// Feature: the quick search box, the Search page and DocBot's suggestions (features/search.md).
import { account, api, billLines, deleteDocument, evidence, expect, goInApp, signIn, skipOnboarding, test, textImage, waitProcessed } from './support';
import type { Page } from '@playwright/test';

type Suggestions = { suggestions: { label: string; question: string }[] };
const BILL = 'Synthetic electricity bill for the flat in Athlone';

async function create(page: Page, lines: string[], name: string, changes: Record<string, unknown>): Promise<string> {
  const image = await textImage(page, lines);
  const id = await page.evaluate(async ({ bytes, name }) => {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), name);
    const response = await fetch('/api/v1/documents', { method: 'POST', body: form, headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } });
    return (await response.json()).id as string;
  }, { bytes: [...image], name });
  await waitProcessed(page, id);
  expect((await api(page, `/api/v1/documents/${id}`, { method: 'PATCH', body: changes })).status).toBe(200);
  return id;
}

/** Leave the page and come back, so it asks the server again. */
async function openOverview(page: Page) {
  await goInApp(page, '/app/documents');
  await expect(page.getByRole('heading', { name: 'Documents', exact: true })).toBeVisible();
  await goInApp(page, '/app');
  await expect(page.getByRole('region', { name: 'Recent activity' }).getByRole('link').first()).toBeVisible();
}

test('A planted file is shown as text, Enter opens it, nonsense finds nothing, and suggestions follow the documents', async ({ page }) => {
  const proof = evidence(page, 'search');
  const small = page.viewportSize()!.width < 1024;
  const stamp = `${test.info().project.name}-${Date.now()}`;
  const ids: string[] = [];
  let conversationId: string | null = null;
  await skipOnboarding(page);
  await signIn(page, account(1));
  try {
    // The page prints HTML as text, with a harmless marker that would set window.planted if it ever ran.
    ids.push(await create(page, ['Fernhill kettle notes', '&lt;svg/onload=window.planted=1&gt; kettle', 'Descale it every month'],
      `verify-search-${stamp}.png`, { title: 'Kettle notes', document_type: 'Manual' }));
    const stored = await api<{ raw_text: string }>(page, `/api/v1/documents/${ids[0]}`);
    expect(stored.body.raw_text, 'the text read from the file still holds the HTML').toMatch(/<svg\/onload=/);
    const answer = await api<{ results: { chunk_text: string }[] }>(page, '/api/v1/search?q=kettle');
    expect(answer.body.results[0].chunk_text, 'the server passes it on').toContain('<svg/onload=');
    proof.record('planted-document', { raw_text: stored.body.raw_text, results: answer.body.results });

    await openOverview(page);
    await expect(page.getByRole('group', { name: 'Suggestions' })).toHaveCount(0);
    await proof.shot('overview-no-suggestions');

    if (small) await page.getByRole('button', { name: 'Search commands' }).click();
    else await page.keyboard.press('Control+k');
    const box = page.getByRole('dialog', { name: 'Command palette' });
    await box.getByRole('combobox').fill('kettle');
    const option = box.getByRole('option', { name: /Kettle notes/ });
    await expect(option).toHaveAttribute('aria-selected', 'true');
    await expect(option).toContainText('<svg/onload=');
    await expect(option.locator('b').first()).toHaveText('kettle');
    expect(await option.locator('p svg').count()).toBe(0);
    expect(await page.evaluate(() => 'planted' in window)).toBe(false);
    await page.waitForTimeout(400); // the phone sheet's entrance
    await proof.shot('quick-search-planted-html-as-text');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/app/documents/${ids[0]}$`));
    await expect(page.getByRole('heading', { name: 'Kettle notes' }).first()).toBeVisible();
    await proof.shot('enter-opened-the-document');

    await goInApp(page, '/app/search');
    const field = page.getByRole('textbox', { name: 'Search documents' });
    await field.fill('xyzzy plugh');
    await expect(page.getByRole('heading', { name: 'No results found' })).toBeVisible();
    await proof.shot('search-page-no-results');
    await field.fill('kettle');
    await expect(page.getByRole('link', { name: 'Kettle notes' })).toBeVisible();
    await expect(page.getByRole('main')).toContainText('<svg/onload=');
    expect(await page.evaluate(() => 'planted' in window)).toBe(false);
    await proof.shot('search-page-match');

    // A confirmed bill due in 20 days, and an insurance document.
    const due = new Date(Date.now() + 20 * 86_400_000);
    ids.push(await create(page, billLines(due.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })),
      `verify-search-bill-${stamp}.png`, { title: BILL, document_type: 'Bill' }));
    ids.push(await create(page, ['Home insurance policy', 'Contents cover: EUR 20000'],
      `verify-search-policy-${stamp}.png`, { title: 'Home insurance', document_type: 'Insurance' }));
    const reviewed = (await api<{ bill_review: unknown }>(page, `/api/v1/documents/${ids[1]}`)).body.bill_review;
    const confirmed = await api(page, `/api/v1/documents/${ids[1]}/bill-revisions`, { method: 'POST', body: {
      amount_due: '123.47', due_date: due.toISOString().slice(0, 10), billing_period_start: '2026-10-01', billing_period_end: '2026-10-31', reviewed, base_revision: 0,
    } });
    expect(confirmed.status).toBe(201);

    const { suggestions } = (await api<Suggestions>(page, '/api/v1/overview')).body;
    proof.record('suggestions', suggestions);
    expect(suggestions.map(s => s.question)).toEqual([`When is ${BILL} due?`, `Remind me 3 days before ${BILL} is due`, 'What does my insurance cover?']);
    await openOverview(page);
    const offered = page.getByRole('group', { name: 'Suggestions' }).getByRole('button');
    await expect(offered).toHaveText(suggestions.map(s => s.label));
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 'no sideways scroll').toBeLessThanOrEqual(0);
    await proof.shot('overview-suggestions');

    if (small) {
      // The empty DocBot page offers them on phones and tablets, and a tap only fills the box.
      await goInApp(page, '/app/ask');
      await expect(page.getByPlaceholder('Message DocBot')).toBeVisible();
      await expect(offered).toHaveText(suggestions.map(s => s.label));
      await proof.shot('docbot-suggestions');
      await offered.first().click();
      await expect(page.getByPlaceholder('Message DocBot')).toHaveValue(suggestions[0].question);
      await proof.shot('docbot-suggestion-fills-the-box');
      await openOverview(page);
    }

    await offered.nth(1).click();
    await expect(page).toHaveURL(/\/app\/ask$/);
    const card = page.getByRole('region', { name: 'Reminder proposal' });
    await expect(card).toContainText(BILL, { timeout: 30_000 });
    await expect(card.getByRole('button', { name: /approve/i })).toBeVisible();
    conversationId = await page.evaluate(() => sessionStorage.getItem(Object.keys(sessionStorage).find(k => k.startsWith('docbot-thread:')) ?? ''));
    await proof.shot('suggested-reminder-reaches-its-bill');
    const after = (await api<Suggestions>(page, '/api/v1/overview')).body.suggestions;
    proof.record('suggestions-with-a-reminder-waiting', after);
    expect(after.map(s => s.question)).toEqual([`When is ${BILL} due?`, 'What does my insurance cover?']);
  } finally {
    if (conversationId) await api(page, `/api/v1/conversations/${conversationId}`, { method: 'DELETE' });
    for (const id of ids) await deleteDocument(page, id);
  }
});
