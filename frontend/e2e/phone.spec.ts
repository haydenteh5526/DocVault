import AxeBuilder from '@axe-core/playwright';
import { test, expect, devices, type Page, type APIRequestContext } from '@playwright/test';
import { dublinDate } from './dublinDate';

// The phone layout (plan PR 7, Revision 2): the desktop design fitted to every phone, chosen by width only.
// Runs at 390×844 and again as Playwright's Pixel 7 (Android user agent, 412×915).
// Needs a disposable stack and a verified synthetic account (E2E_EMAIL, E2E_PASSWORD).

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const { defaultBrowserType, ...pixel7 } = devices['Pixel 7'];
const phones = [
  { name: '390×844', use: { viewport: { width: 390, height: 844 } } },
  { name: 'Pixel 7', use: pixel7 },
];

let token = '';

async function signInOnce(request: APIRequestContext) {
  if (token) return;
  const signIn = () => request.post('/api/v1/auth/login', { data: { email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD } });
  let response = await signIn();
  // The API allows 10 sign-ins a minute; a full browser run can use them up, so wait it out once.
  if (response.status() === 429) {
    test.info().setTimeout(test.info().timeout + 75_000);
    await new Promise(r => setTimeout(r, (Number(response.headers()['retry-after']) || 61) * 1000));
    response = await signIn();
  }
  expect(response.status(), 'sign-in').toBe(200);
  token = (await response.json()).access_token;
}

/** Enough documents for the Documents list to have rows to open. */
async function ensureDocuments(request: APIRequestContext, count = 10) {
  const headers = { Authorization: `Bearer ${token}` };
  const listed = await (await request.get('/api/v1/documents?limit=50', { headers })).json();
  // A 1×1 PNG: the list only needs rows, not readable pages.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
  // Counts only this spec's own uploads, which no other spec deletes.
  const own = (listed.documents ?? []).filter((doc: { title: string }) => /^phone-\d+/.test(doc.title)).length;
  for (let i = own; i < count; i++) {
    const created = await request.post('/api/v1/documents', { headers, multipart: { file: { name: `phone-${i + 1}.png`, mimeType: 'image/png', buffer: png } } });
    expect(created.status()).toBe(201);
  }
}

/** Opens one of this spec's own documents by its address, so neither a click's delay nor another spec's cleanup can race the test. */
async function openFirstDocument(page: Page) {
  // Chosen through the API, so it is a document that exists now (other specs delete theirs as they finish).
  const headers = { Authorization: `Bearer ${token}` };
  const listed = await (await page.request.get('/api/v1/documents?limit=50', { headers })).json();
  // Only this spec's own uploads: other specs delete theirs as they finish, even while this one runs.
  let id = '';
  for (const doc of listed.documents) if (/^phone-\d+/.test(doc.title) && (await page.request.get(`/api/v1/documents/${doc.id}`, { headers })).ok()) { id = doc.id; break; }
  expect(id, 'an existing document').not.toBe('');
  await page.goto(`/app/documents/${id}`);
  await page.locator('main h1').waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'Delete document' }).waitFor();
}

async function open(page: Page, path: string) {
  await page.addInitScript(value => {
    localStorage.setItem('token', value);
    localStorage.setItem('docvault-onboarding-done', '1');
  }, token);
  await page.goto(path);
}

/** WCAG A/AA, with motion stopped so nothing is caught mid-animation. */
async function expectAxeClean(page: Page) {
  await page.addStyleTag({ content: '*, *::before, *::after { animation-duration: 0s !important; transition: none !important; }' });
  await page.waitForTimeout(50);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.map(v => ({ id: v.id, targets: v.nodes.flatMap(n => n.target) }))).toEqual([]);
}

/** Controls in the page whose finger target, counting a link's or checkbox label's invisible area, is under 44 px. */
async function smallTargets(page: Page) {
  return page.evaluate(() => {
    const hit = (el: Element, pseudo: string) => {
      const style = getComputedStyle(el, pseudo);
      return style.position === 'absolute' && style.content !== 'none' ? { w: parseFloat(style.width), h: parseFloat(style.height) } : { w: 0, h: 0 };
    };
    return [...document.querySelectorAll('main :is(a[href], button, select, input:not([type="hidden"]), textarea, [role="button"])')]
      .filter(el => (el as HTMLElement).offsetParent !== null && getComputedStyle(el).visibility !== 'hidden')
      .map(el => {
        const box = el.getBoundingClientRect();
        let extra = el.matches('a[href]') ? hit(el, '::after') : { w: 0, h: 0 };
        if (el.matches('input[type="checkbox"], input[type="radio"]')) extra = el.closest('label') ? hit(el.closest('label')!, '::before') : extra;
        return { name: el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 30) || el.tagName, w: Math.max(box.width, extra.w), h: Math.max(box.height, extra.h) };
      })
      .filter(({ w, h }) => w < 43.5 || h < 43.5)
      .map(({ name, w, h }) => `${name} ${Math.round(w)}×${Math.round(h)}`);
  });
}

/** How far the menu marker's pill sits from the centre of the selected tab, in px. */
async function markerOffset(page: Page) {
  return page.evaluate(() => {
    const pill = document.querySelector('.phone-tab-marker > span')!.getBoundingClientRect();
    const tab = document.querySelector('nav .phone-tab[aria-current]')!.getBoundingClientRect();
    return Math.abs((pill.left + pill.width / 2) - (tab.left + tab.width / 2));
  });
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  await signInOnce(request);
  await ensureDocuments(request);
});

for (const phone of phones) {
  test.describe(`phone layout, ${phone.name}`, () => {
    test.use(phone.use);

    test('the tab bar sits at the bottom with no sideways scroll at 320, 360 and 390 px', async ({ page }) => {
      await open(page, '/app/documents');
      const tabBar = page.getByRole('navigation', { name: 'Main navigation' });
      const tabs = tabBar.getByRole('button');
      await expect(tabs).toHaveCount(4);
      await expect(tabBar.getByRole('button', { name: 'Documents', exact: true })).toHaveAttribute('aria-current', 'page');
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 800 });
        const box = (await tabBar.boundingBox())!;
        expect(Math.round(box.y + box.height), `tab bar bottom at ${width}`).toBe(800);
        expect(box.width).toBe(width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), `scroll width at ${width}`).toBeLessThanOrEqual(width);
        if (width === 320) {
          for (const tab of await tabs.all()) {
            const tabBox = (await tab.boundingBox())!;
            expect(tabBox.width, 'tab width at 320').toBeGreaterThanOrEqual(44);
            const clipped = await tab.evaluate(el => [...el.querySelectorAll('.phone-tab-off')].some(node => node.scrollWidth > node.clientWidth + 1));
            expect(clipped, 'tab label clipped at 320').toBe(false);
          }
        }
      }
    });

    test('every control in the bars and the account sheet is at least 44×44 px', async ({ page }) => {
      await open(page, '/app/documents');
      await expect(page.getByRole('heading', { level: 1, name: 'Documents' })).toBeVisible();
      await page.getByRole('button', { name: /^Account/ }).click();
      const sheet = page.getByRole('dialog', { name: 'Account' });
      await expect(sheet).toBeVisible();
      await page.waitForTimeout(400);
      const small = await page.evaluate(() => [...document.querySelectorAll('header.phone-navbar :is(button, a[href]), nav.phone-tabbar button, [role="dialog"] button')]
        .map(el => ({ name: el.getAttribute('aria-label') || el.textContent, box: el.getBoundingClientRect() }))
        .filter(({ box }) => box.width < 44 || box.height < 44)
        .map(({ name, box }) => `${name} ${Math.round(box.width)}×${Math.round(box.height)}`));
      expect(small).toEqual([]);
    });

    test('the account sheet opens and Log out is reachable', async ({ page }) => {
      await open(page, '/app/documents');
      await page.getByRole('button', { name: /^Account/ }).click();
      const sheet = page.getByRole('dialog', { name: 'Account' });
      await expect(sheet.getByRole('button', { name: 'Log out' })).toBeInViewport();
      await expect(sheet.getByRole('button', { name: 'Log out' })).toBeEnabled();
      for (const name of ['Profile', 'Search', 'Warranties', 'Settings', 'Theme']) await expect(sheet.getByRole('button', { name })).toBeVisible();
    });

    test("the browser's back closes an open sheet before it leaves the page", async ({ page }) => {
      await open(page, '/app/upload');
      await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Documents', exact: true }).click();
      await expect(page).toHaveURL(/\/app\/documents$/);
      await page.getByRole('button', { name: /^Account/ }).click();
      await expect(page.getByRole('dialog', { name: 'Account' })).toBeVisible();
      await page.goBack();
      await expect(page.getByRole('dialog', { name: 'Account' })).toBeHidden();
      await expect(page).toHaveURL(/\/app\/documents$/);
      await page.goBack();
      await expect(page).toHaveURL(/\/app\/upload$/);
    });

    test('one visible title per screen: the top bar shows it, and the one h1 is read out but not shown', async ({ page }) => {
      await open(page, '/app');
      const overviewBar = page.locator('header.phone-navbar');
      await expect(overviewBar.locator('.phone-navbar-title')).toContainText('Overview');
      expect((await overviewBar.boundingBox())!.height).toBeLessThanOrEqual(49);
      await expect(page.locator('h1')).toHaveCount(1);
      const greetingHeading = page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ });
      await expect(greetingHeading).toBeVisible();
      expect((await greetingHeading.boundingBox())!.width).toBeGreaterThan(1);
      const overviewRepeats = page.locator('main').getByText('Overview', { exact: true });
      for (const el of await overviewRepeats.all()) expect(await el.evaluate(e => e.getBoundingClientRect().width > 1 && e.closest('.sr-only, [class*="sr-only"]') === null), '/app: visible "Overview" in the page').toBe(false);
      for (const [path, title, h1] of [['/app/documents', 'Documents', 'Documents'], ['/app/upload', 'Upload', 'Upload Documents'], ['/app/ask', 'DocBot', 'DocBot']]) {
        await open(page, path);
        const bar = page.locator('header.phone-navbar');
        await expect(bar.locator('.phone-navbar-title')).toContainText(title);
        expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(49);
        await expect(page.locator('h1')).toHaveCount(1);
        await expect(page.getByRole('heading', { level: 1, name: h1 })).toHaveCSS('width', '1px');
        const repeats = page.locator('main').getByText(title, { exact: true });
        for (const el of await repeats.all()) expect(await el.evaluate(e => e.getBoundingClientRect().width > 1 && e.closest('.sr-only, [class*="sr-only"]') === null), `${path}: visible "${title}" in the page`).toBe(false);
      }
      await expect(page.locator('body')).toHaveCSS('font-family', /Geist/);
    });

    test("DocBot's top bar has exactly More, the bell and account, and its status stays readable at 320 px", async ({ page }) => {
      await open(page, '/app/ask');
      const bar = page.locator('header.phone-navbar');
      await expect(bar.locator('.phone-navbar-title .text-xs')).toHaveText(/\S/);
      await expect(bar.getByRole('button', { name: 'More' })).toBeVisible();
      const names = await bar.locator('.phone-navbar-trailing').locator('button, a[href]').evaluateAll(els => els.map(el => el.getAttribute('aria-label')?.replace(/[,·].*/, '').trim()));
      expect(names).toEqual(['More', 'Notifications', 'Account']);
      await expect(page.getByRole('button', { name: 'Conversation options' })).toHaveCount(0);
      await page.setViewportSize({ width: 320, height: 700 });
      const status = bar.locator('.phone-navbar-title .text-xs');
      // Not cut down to an ellipsis alone: the status line keeps real room beside the buttons.
      expect((await status.boundingBox())!.width).toBeGreaterThan(120);
      await page.goto('/app/documents');
      await expect(page.locator('header.phone-navbar').getByRole('button', { name: 'Search commands' })).toBeVisible();
    });

    test("DocBot's More sheet lists Activity and Recent chats, and Recent chats opens the list", async ({ page }) => {
      await open(page, '/app/ask');
      await page.locator('header.phone-navbar').getByRole('button', { name: 'More' }).click();
      const sheet = page.getByRole('dialog', { name: 'More' });
      await expect(sheet.getByRole('button', { name: 'Activity' })).toBeVisible();
      await sheet.getByRole('button', { name: 'Recent chats' }).click();
      await expect(page).toHaveURL(/\/app\/chats$/);
      await page.goBack();
      await expect(page).toHaveURL(/\/app(\/ask)?$/);
    });

    test("Back after deleting a conversation from DocBot's More sheet never lands on the deleted conversation", async ({ page }) => {
      const headers = { Authorization: `Bearer ${token}` };
      const created = await (await page.request.post('/api/v1/conversations', { headers, data: { title: 'Phone delete check' } })).json();
      expect((await page.request.post(`/api/v1/conversations/${created.id}/messages`, { headers, data: { question: 'Hello DocBot' } })).ok()).toBe(true);
      // The app's own question, not the browser's (plan PR 7, Revision 5).
      // Dismissed and recorded, so a browser dialog fails the test at the end rather than hanging it (review L5).
      const dialogs: string[] = [];
      page.on('dialog', dialog => { dialogs.push(dialog.message()); void dialog.dismiss(); });
      await open(page, '/app/documents');
      await page.goto(`/app/ask/${created.id}`);
      await page.getByText('Hello DocBot').first().waitFor();
      await page.locator('header.phone-navbar').getByRole('button', { name: 'More' }).click();
      await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Delete' }).click();
      await page.getByRole('dialog', { name: "Delete this conversation? This can't be undone." }).getByRole('button', { name: 'Delete' }).click();
      await expect(page).toHaveURL(/\/app\/ask$/);
      await expect(page.getByText('Ask anything about your documents')).toBeVisible();
      await page.goBack();
      await expect(page).not.toHaveURL(new RegExp(created.id));
      await expect(page.getByText('Could not load this conversation')).toHaveCount(0);
      expect(dialogs).toEqual([]);
    });

    test("a 'fit' sheet is as tall as its content, and an overfull one stops at the medium height and scrolls", async ({ page }) => {
      await open(page, '/app/ask');
      await page.locator('header.phone-navbar').getByRole('button', { name: 'More' }).click();
      const more = page.getByRole('dialog', { name: 'More' });
      await expect(more).toBeVisible();
      await page.waitForTimeout(400);
      const viewport = page.viewportSize()!;
      const medium = Math.max(viewport.height / 2, Math.min(480, viewport.height - 10));
      expect((await more.boundingBox())!.height - 40).toBeLessThan(medium - 100);
      await page.keyboard.press('Escape');
      await page.setViewportSize({ width: 844, height: 390 });
      await page.goto('/app/documents');
      await page.getByRole('button', { name: /^Account/ }).click();
      const account = page.getByRole('dialog', { name: 'Account' });
      await expect(account).toBeVisible();
      await page.waitForTimeout(400);
      expect(Math.round((await account.boundingBox())!.height - 40)).toBeLessThanOrEqual(390 - 10);
      expect(await account.locator('.phone-sheet-body').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    });

    test('a downward flick on the grabber dismisses the sheet', async ({ page }) => {
      await open(page, '/app/documents');
      await page.getByRole('button', { name: /^Account/ }).click();
      const sheet = page.getByRole('dialog', { name: 'Account' });
      await expect(sheet).toBeVisible();
      await page.waitForTimeout(400);
      const grabber = (await sheet.locator('.phone-grabber-zone').boundingBox())!;
      const x = grabber.x + grabber.width / 2;
      const y = grabber.y + grabber.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y + 60, { steps: 2 });
      await page.mouse.up();
      await expect(sheet).toBeHidden();
      await expect(page).toHaveURL(/\/app\/documents$/);
    });

    test('nothing moves under reduced motion', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await open(page, '/app/documents');
      await page.getByRole('button', { name: /^Account/ }).click();
      const sheet = page.getByRole('dialog', { name: 'Account' });
      await expect(sheet).toHaveAttribute('data-motion', 'none');
      await expect(sheet).toHaveCSS('animation-name', 'none');
      await expect(page.locator('.phone-tab-marker')).toHaveCSS('transition-duration', /^0s/);
    });

    test('axe finds no WCAG A/AA violations on the phone screens and the open sheet', async ({ page }) => {
      await open(page, '/app');
      await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeVisible();
      await expectAxeClean(page);
      await page.goto('/app/documents');
      await page.locator('a[href^="/app/documents/"]').first().waitFor();
      await expectAxeClean(page);
      await page.getByRole('button', { name: /^Account/ }).click();
      await expect(page.getByRole('dialog', { name: 'Account' })).toBeVisible();
      await expectAxeClean(page);
      await page.goto('/app/ask');
      await page.getByPlaceholder('Message DocBot').waitFor();
      await expectAxeClean(page);
      await openFirstDocument(page);
      await expectAxeClean(page);
    });

    test('every control in the page content is at least 44×44 px to a finger', async ({ page }) => {
      for (const path of ['/app', '/app/documents', '/app/ask', '/app/upload']) {
        await open(page, path);
        await page.locator('main h1').first().waitFor();
        await page.waitForTimeout(300);
        expect(await smallTargets(page), path).toEqual([]);
      }
      await openFirstDocument(page);
      expect(await smallTargets(page), 'document page').toEqual([]);
    });

    test('a waiting reminder card and its steps fit 320 px: no small targets and no sideways scroll', async ({ page }) => {
      test.setTimeout(90_000);
      const headers = { Authorization: `Bearer ${token}` };
      const due = dublinDate(20);
      const drawing = await page.context().newPage();
      await drawing.setContent(`<main style="width:1100px;padding:45px;background:#fff;color:#000;font:40px/1.5 Arial,sans-serif">Electricity bill<br>Total amount due: EUR 123.47<br>Billing period: 1 October 2026 to 31 October 2026<br>Payment due date: ${due.text}</main>`);
      const buffer = await drawing.locator('main').screenshot();
      await drawing.close();
      const uploaded = await page.request.post('/api/v1/documents', { headers, multipart: { file: { name: `waiting-card-${Date.now()}.png`, mimeType: 'image/png', buffer } } });
      const { id } = await uploaded.json();
      const { id: chat } = await (await page.request.post('/api/v1/conversations', { headers, data: { title: 'Phone card check' } })).json();
      try {
        const read = async () => (await page.request.get(`/api/v1/documents/${id}`, { headers })).json();
        await expect.poll(async () => (await read()).processing_status, { timeout: 60_000 }).toBe('complete');
        const confirmed = await page.request.post(`/api/v1/documents/${id}/bill-revisions`, { headers, data: {
          document_id: id, amount_due: '123.47', due_date: due.iso, billing_period_start: '2026-10-01', billing_period_end: '2026-10-31', reviewed: (await read()).bill_review, base_revision: 0,
        } });
        expect(confirmed.ok(), 'confirm').toBe(true);
        expect((await page.request.post(`/api/v1/conversations/${chat}/messages`, { headers, data: { question: 'Remind me two days before it is due', document_id: id } })).ok()).toBe(true);
        await page.setViewportSize({ width: 320, height: 700 });
        await open(page, `/app/ask/${chat}`);
        const card = page.getByRole('region', { name: 'Reminder proposal' });
        await expect(card.getByRole('button', { name: 'Approve and save' })).toBeVisible();
        const steps = page.locator('details', { hasText: 'How DocBot did this · 3 steps' });
        await expect(steps.getByRole('listitem')).toHaveCount(3);
        // The chat reopens at its end, and the open steps still leave the decision on screen.
        await expect(card.getByRole('button', { name: 'Approve and save' })).toBeInViewport();
        expect(await steps.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
        expect(await smallTargets(page)).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
        expect(await card.evaluate(el => [el, ...el.querySelectorAll('*')].filter(node => node.scrollWidth > node.clientWidth + 1 && node.clientWidth > 0).length), 'clipped or scrolling parts').toBe(0);
        expect((await card.boundingBox())!.x + (await card.boundingBox())!.width).toBeLessThanOrEqual(320);
      } finally {
        await page.request.delete(`/api/v1/conversations/${chat}`, { headers });
        await page.request.delete(`/api/v1/documents/${id}`, { headers });
      }
    });

    test('the menu marker sits centred on its tab, upright and in landscape', async ({ page }) => {
      const upright = page.viewportSize()!;
      for (const path of ['/app/upload', '/app/ask']) {
        await page.setViewportSize(upright);
        await open(page, path);
        await page.waitForTimeout(400);
        expect(await markerOffset(page), `${path} upright`).toBeLessThan(1);
        await page.setViewportSize({ width: 844, height: 390 });
        await page.waitForTimeout(400);
        expect(await markerOffset(page), `${path} landscape`).toBeLessThan(1);
      }
    });

    test("the document page's back button returns to Documents", async ({ page }) => {
      await open(page, '/app/documents');
      const first = page.locator('a[href^="/app/documents/"]').first();
      await first.click();
      await expect(page).toHaveURL(/\/app\/documents\/[^/]+$/);
      const back = page.locator('header.phone-navbar').getByRole('button', { name: 'Back to Documents' });
      await expect(back).toBeVisible();
      await back.click();
      await expect(page).toHaveURL(/\/app\/documents$/);
    });

    test('a document opened from the Overview goes back to the Overview while keeping Documents selected (S4)', async ({ page }) => {
      test.setTimeout(90_000);
      const headers = { Authorization: `Bearer ${token}` };
      const fixture = await page.context().newPage();
      let image: Buffer;
      try {
        await fixture.setViewportSize({ width: 1200, height: 500 });
        await fixture.setContent(`
          <main id="ocr-fixture" style="width:1100px;height:360px;padding:45px;background:#fff;color:#000;font:40px/1.5 Arial,sans-serif">
            Electricity bill<br>
            Total amount due: EUR 123.47<br>
            Billing period: 1 October 2026 to 31 October 2026<br>
            Payment due date: 23 November 2026
          </main>
        `);
        image = await fixture.locator('#ocr-fixture').screenshot({ animations: 'disabled' });
      } finally {
        await fixture.close();
      }
      const created = await page.request.post('/api/v1/documents', {
        headers,
        multipart: { file: { name: `phone-overview-${Date.now()}.png`, mimeType: 'image/png', buffer: image } },
      });
      expect(created.status()).toBe(201);
      const id = (await created.json()).id as string;
      try {
        await expect.poll(async () => (await (await page.request.get(`/api/v1/documents/${id}`, { headers })).json()).processing_status,
          { timeout: 60_000, intervals: [1000, 2000] }).toBe('complete');
        const title = ((await (await page.request.get(`/api/v1/documents/${id}`, { headers })).json()).title as string).trim();

        await open(page, '/app');
        const needsYes = page.getByRole('region', { name: 'Needs your yes' });
        const strip = needsYes.getByRole('listitem').filter({ hasText: title });
        await expect(strip).toBeVisible({ timeout: 30_000 });
        await strip.getByRole('link', { name: 'Confirm bill' }).click();

        await expect(page).toHaveURL(new RegExp(`/app/documents/${id}\\?tab=info#bill-review-heading$`));
        const back = page.locator('header.phone-navbar').getByRole('button', { name: 'Back to Overview' });
        await expect(back).toBeVisible();
        const nav = page.getByRole('navigation', { name: 'Main navigation' });
        await expect(nav.getByRole('button', { name: 'Documents', exact: true })).toHaveAttribute('aria-current', 'page');
        await back.click();
        await expect(page).toHaveURL(/\/app$/);
      } finally {
        await page.request.delete(`/api/v1/documents/${id}`, { headers });
      }
    });

    test("a row's actions open as a sheet, and Cancel closes it", async ({ page }) => {
      await open(page, '/app/documents');
      await page.getByRole('button', { name: /^Actions for phone-/ }).first().click();
      const sheet = page.getByRole('dialog', { name: /^phone-/ });
      for (const name of ['Open', 'Preview', 'Rename', 'Delete', 'Cancel']) await expect(sheet.getByRole('button', { name, exact: true })).toBeVisible();
      await sheet.getByRole('button', { name: 'Cancel' }).click();
      await expect(sheet).toBeHidden();
      await expect(page).toHaveURL(/\/app\/documents$/);
    });

    test("Open from a row's sheet lands on the document, and Back returns to Documents", async ({ page }) => {
      await open(page, '/app/documents');
      await page.getByRole('button', { name: /^Actions for phone-/ }).first().click();
      await page.getByRole('dialog', { name: /^phone-/ }).getByRole('button', { name: 'Open', exact: true }).click();
      await expect(page).toHaveURL(/\/app\/documents\/[^/]+$/);
      // The sheet gave back its history entry before the page changed, so one Back is enough.
      await page.goBack();
      await expect(page).toHaveURL(/\/app\/documents$/);
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });

    test('quick preview, notifications, the command palette and Settings open as sheets', async ({ page }) => {
      await open(page, '/app/documents');
      await page.getByRole('button', { name: /^Actions for phone-/ }).first().click();
      await page.getByRole('dialog', { name: /^phone-/ }).getByRole('button', { name: 'Preview', exact: true }).click();
      const preview = page.getByRole('dialog', { name: /^Preview of phone-/ });
      await expect(preview).toBeVisible();
      // Its own close button is the 44 px target, as the sheet's would be (design review round 2).
      const close = await preview.getByRole('button', { name: 'Close preview' }).boundingBox();
      expect(Math.min(close!.width, close!.height)).toBeGreaterThanOrEqual(44);
      await page.goBack();
      await expect(preview).toBeHidden();
      await expect(page).toHaveURL(/\/app\/documents$/);
      const bar = page.locator('header.phone-navbar');
      await bar.getByRole('button', { name: /^Notifications/ }).click();
      await expect(page.getByRole('dialog', { name: 'Notifications' })).toBeVisible();
      await page.waitForTimeout(600);
      // The sheet opened from the top bar still covers the bottom menu.
      expect(await page.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight - 20)?.closest('nav.phone-tabbar') === null)).toBe(true);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: 'Notifications' })).toBeHidden();
      await bar.getByRole('button', { name: 'Search commands' }).click();
      await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeHidden();
      await bar.getByRole('button', { name: /^Account/ }).click();
      await page.getByRole('dialog', { name: 'Account' }).getByRole('button', { name: 'Settings' }).click();
      await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
      await expect(page.getByRole('dialog', { name: 'Account' })).toBeHidden();
      await page.goBack();
      await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
      await expect(page).toHaveURL(/\/app\/documents$/);
    });

    test('Warranties, Search, Recent chats and Profile each have a back button and one title', async ({ page }) => {
      const screens: [string, string, RegExp][] = [
        ['/app/warranties', 'Warranties', /\/app$/],
        ['/app/search', 'Search', /\/app$/],
        ['/app/chats', 'Recent chats', /\/app\/ask$/],
        ['/app/profile', 'Profile', /\/app$/],
      ];
      for (const [path, title, parent] of screens) {
        // Opened directly, so Back has nothing in-app to return to and goes to the screen's parent.
        await open(page, path);
        const bar = page.locator('header.phone-navbar');
        await expect(bar.locator('.phone-navbar-title')).toContainText(title);
        await expect(page.locator('h1')).toHaveCount(1);
        await expect(page.locator('h1')).toHaveCSS('width', '1px');
        await bar.getByRole('button', { name: /^Back/ }).click();
        await expect(page, `${path} goes back to its parent`).toHaveURL(parent);
      }
    });

    test('Settings is a three-tab row over one column, with nothing wider than the phone (Revision 7)', async ({ page }) => {
      await open(page, '/app/documents');
      await page.locator('header.phone-navbar').getByRole('button', { name: /^Account/ }).click();
      await page.getByRole('dialog', { name: 'Account' }).getByRole('button', { name: 'Settings', exact: true }).click();
      const sheet = page.getByRole('dialog', { name: 'Settings' });
      const tabs = sheet.getByRole('tablist', { name: 'Settings sections' }).getByRole('tab');
      await expect(tabs).toHaveText(['General', 'Household', 'Account']);
      // The sheet shows its title, as Notifications does; the repeated section heading is read out only (design review round 2).
      await expect(sheet.getByText('Settings', { exact: true })).toBeVisible();
      await expect(sheet.getByRole('heading', { name: 'General' })).toHaveCSS('width', '1px');
      await page.waitForTimeout(500);
      const overflow = await sheet.evaluate(el => [...el.querySelectorAll('*')].filter(child => child.getBoundingClientRect().right > window.innerWidth + 1).map(child => child.outerHTML.slice(0, 80)));
      expect(overflow).toEqual([]);
      await tabs.nth(1).click();
      await expect(sheet.getByRole('heading', { name: 'Household' })).toBeAttached();
      await tabs.nth(2).click();
      await expect(sheet.getByRole('tabpanel', { name: 'Account' })).toBeVisible();
    });

    test("Profile's avatar keeps its 80 px circle (Revision 7)", async ({ page }) => {
      await open(page, '/app/profile');
      const avatar = page.locator('.profile-avatar');
      await expect(avatar).toBeVisible();
      const box = (await avatar.boundingBox())!;
      expect(Math.round(box.width)).toBe(80);
      expect(Math.round(box.height)).toBe(80);
    });

    test("on DocBot a toast sits 12 px above the composer, which is higher than the bottom menu (Revision 7)", async ({ page }) => {
      const headers = { Authorization: `Bearer ${token}` };
      const created = await (await page.request.post('/api/v1/conversations', { headers, data: { title: 'Phone toast check' } })).json();
      // A conversation with a message, so the More sheet offers Pin.
      expect((await page.request.post(`/api/v1/conversations/${created.id}/messages`, { headers, data: { question: 'Hello DocBot' } })).ok()).toBe(true);
      await open(page, '/app/documents');
      await page.goto(`/app/ask/${created.id}`);
      await page.getByText('Hello DocBot').first().waitFor();
      // A pin that cannot reach the server raises the toast.
      await page.route(/\/api\/v1\/conversations\/[^/]+$/, route => route.request().method() === 'PATCH' ? route.abort() : route.continue());
      await page.locator('header.phone-navbar').getByRole('button', { name: 'More' }).click();
      await page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Pin conversation' }).click();
      await expect(page.locator('.toast-stack > *').first()).toContainText('Could not update the conversation.');
      await page.waitForTimeout(500);
      const gap = await page.evaluate(() => document.querySelector('.docbot-composer-bar')!.getBoundingClientRect().top - document.querySelector('.toast-stack > *')!.getBoundingClientRect().bottom);
      expect(gap).toBeGreaterThanOrEqual(11);
      expect(gap).toBeLessThan(13.5);
      await page.request.delete(`/api/v1/conversations/${created.id}`, { headers });
    });

    test('a toast sits 12 px above the bottom menu and spans the phone width', async ({ page }) => {
      await open(page, '/app/documents');
      await page.getByRole('button', { name: /^Actions for phone-/ }).first().click();
      await page.getByRole('dialog', { name: /^phone-/ }).getByRole('button', { name: 'Rename', exact: true }).click();
      const field = page.locator('main input[id^="rename-"]');
      await expect(field).toBeFocused();
      await field.fill('');
      await field.press('Enter');
      const toast = page.locator('.toast-stack > *').first();
      await expect(toast).toContainText('Title cannot be blank.');
      await page.waitForTimeout(500);
      const gap = await page.evaluate(() => document.querySelector('nav.phone-tabbar')!.getBoundingClientRect().top - document.querySelector('.toast-stack > *')!.getBoundingClientRect().bottom);
      expect(Math.abs(gap - 12)).toBeLessThan(1.5);
      const box = (await toast.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(15);
      expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width - 15);
    });
  });
}
