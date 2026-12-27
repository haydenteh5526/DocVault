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

/** Switch theme and load a page afresh in it. */
async function openIn(page: Page, theme: 'dark' | 'light', url: string) {
  await page.evaluate(value => localStorage.setItem('theme', value), theme);
  await page.goto(url);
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
    await goInApp(page, '/app/ask');
    await expect(page.getByPlaceholder('Message DocBot')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Suggestions' })).toHaveCount(0);
    await proof.shot('docbot-no-suggestions');
    await openOverview(page);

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
      document_id: ids[1], amount_due: '123.47', due_date: due.toISOString().slice(0, 10), billing_period_start: '2026-10-01', billing_period_end: '2026-10-31', reviewed, base_revision: 0,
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
      for (const button of await offered.all()) {
        const box = (await button.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      }
      await proof.shot('docbot-suggestions');
      await offered.first().click();
      await expect(page.getByPlaceholder('Message DocBot')).toHaveValue(suggestions[0].question);
      await proof.shot('docbot-suggestion-fills-the-box');
      await openIn(page, 'light', '/app/ask');
      await expect(offered).toHaveText(suggestions.map(s => s.label));
      await proof.shot('light-docbot-suggestions');
      await openIn(page, 'dark', '/app');
      await openOverview(page);
    }

    await offered.nth(1).click();
    await expect(page).toHaveURL(/\/app\/ask$/);
    const card = page.getByRole('region', { name: 'Reminder proposal' });
    await expect(card).toContainText(BILL, { timeout: 30_000 });
    await expect(card.getByRole('button', { name: /approve/i })).toBeVisible();
    conversationId = await page.evaluate(() => sessionStorage.getItem(Object.keys(sessionStorage).find(k => k.startsWith('docbot-thread:')) ?? ''));
    await proof.shot('suggested-reminder-reaches-its-bill');
    if (small) {
      await card.getByRole('button').last().scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await expect(card.getByRole('button', { name: /approve/i })).toBeInViewport({ ratio: 1 });
      await proof.shot('suggested-reminder-buttons');
    }
    await openIn(page, 'light', '/app/ask');
    await card.getByRole('button').last().scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await expect(card.getByRole('button', { name: /approve/i })).toBeInViewport({ ratio: 1 });
    await proof.shot('light-suggested-reminder-buttons');
    const after = (await api<Suggestions>(page, '/api/v1/overview')).body.suggestions;
    proof.record('suggestions-with-a-reminder-waiting', after);
    expect(after.map(s => s.question)).toEqual([`When is ${BILL} due?`, 'What does my insurance cover?']);
  } finally {
    if (conversationId) await api(page, `/api/v1/conversations/${conversationId}`, { method: 'DELETE' });
    for (const id of ids) await deleteDocument(page, id);
  }
});

test('The quick search box says what it is doing and marks the selected row, in both themes', async ({ page }) => {
  const proof = evidence(page, 'search-states');
  const small = page.viewportSize()!.width < 1024;
  const ids: string[] = [];
  // The search itself is real. Only the network is made slow or cut, to hold those two states still.
  let network: 'normal' | 'slow' | 'cut' = 'normal';
  await page.route('**/api/v1/search?**', async route => {
    if (network === 'cut') return route.abort();
    if (network === 'slow') await new Promise(resolve => setTimeout(resolve, 2_500));
    return route.continue().catch(() => {});
  });
  await skipOnboarding(page);
  await signIn(page, account(1));
  try {
    for (const name of ['Kettle manual', 'Kettle receipt', 'Kettle warranty']) {
      ids.push(await create(page, [name, 'Fernhill kettle, model K2'], `verify-states-${ids.length}-${Date.now()}.png`, { title: name, document_type: 'Manual' }));
    }
    for (const theme of ['dark', 'light'] as const) {
      network = 'normal';
      await openIn(page, theme, '/app');
      await expect(page.getByRole('region', { name: 'Recent activity' }).getByRole('link').first()).toBeVisible();
      if (small) await page.getByRole('button', { name: 'Search commands' }).click();
      else await page.keyboard.press('Control+k');
      const box = page.getByRole('dialog', { name: 'Command palette' });
      const field = box.getByRole('combobox');
      const status = box.getByRole('status');
      await page.waitForTimeout(400); // the phone sheet's entrance

      await field.fill('s');
      await expect(status).toHaveText('Type at least two characters to search your documents');
      expect(await box.getByRole('option').count()).toBeGreaterThan(0);
      await page.waitForTimeout(200);
      await proof.shot(`${theme}-one-character-beside-commands`);

      await field.fill('kettle');
      await expect(box.getByRole('option', { name: /Kettle/ })).toHaveCount(3);
      await page.keyboard.press('ArrowDown');
      await expect(box.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true');
      await page.waitForTimeout(200);
      await proof.shot(`${theme}-second-of-several-selected`);

      // "search" also matches the "Search documents" page, so the page row and the status show together.
      network = 'slow';
      await field.fill('search');
      await expect(status).toHaveText('Searching…');
      await expect(box.getByRole('option', { name: /Kettle/ })).toHaveCount(0);
      await page.waitForTimeout(400);
      await proof.shot(`${theme}-searching`);
      await expect(status).toHaveText('No documents found', { timeout: 10_000 });
      await proof.shot(`${theme}-no-documents-beside-a-page`);

      network = 'normal';
      await field.fill('xyzzy');
      await expect(status).toHaveText('No documents found');
      await proof.shot(`${theme}-no-documents`);

      network = 'cut';
      await field.fill('search d');
      await expect(status).toHaveText('Search failed');
      await proof.shot(`${theme}-search-failed`);

      await goInApp(page, '/app/search');
      if (await box.count()) await page.keyboard.press('Escape');
      await expect(box).toHaveCount(0);
      await page.getByRole('textbox', { name: 'Search documents' }).fill('kettle');
      await expect(page.getByRole('heading', { name: 'Search failed' })).toBeVisible();
      await proof.shot(`${theme}-search-page-failed`);
      network = 'normal';
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(page.getByRole('link', { name: 'Kettle manual' })).toBeVisible();
    }
  } finally {
    for (const id of ids) await deleteDocument(page, id);
  }
});
